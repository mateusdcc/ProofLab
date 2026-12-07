use lsp_server::{Connection, Message, Notification, Response};
use prooflab_kernel::{CheckRequest, InlineRequest};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};

#[derive(Deserialize)]
struct Workspace {
    deck: String,
    active: String,
}

fn next_line(params: &Value, source: &str, workspace: &Workspace) -> Option<Value> {
    let position = &params["position"];
    let row = usize::try_from(position["line"].as_u64()?).ok()?;
    let mut lines = source.split('\n');
    let earlier: Vec<&str> = lines.by_ref().take(row).collect();
    let current = lines.next()?.trim_end_matches('\r');
    if current.encode_utf16().count() as u64 != position["character"].as_u64()? {
        return None;
    }
    let typed = current.trim_start_matches(' ');
    if typed.starts_with("--") || typed.ends_with('.') {
        return None;
    }
    let indent = current.len() - typed.len();
    let next = prooflab_kernel::inline_completion(InlineRequest {
        context: CheckRequest {
            deck: workspace.deck.clone(),
            active: workspace.active.clone(),
            proof: earlier.join("\n"),
            proofs: HashMap::new(),
            use_model: false,
            trace_steps: false,
        },
        indent,
        following: lines.collect::<Vec<_>>().join("\n"),
    })?;
    if next.strip_prefix(typed)?.is_empty() {
        return None;
    }
    let start = json!({"line":row,"character":indent});
    Some(json!([{"insertText":next,"range":{"start":start,"end":position}}]))
}

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let (connection, threads) = Connection::stdio();
    let params = connection.initialize(json!({
        "textDocumentSync": 1,
        "completionProvider": {"triggerCharacters": [" ", "["]},
        "inlineCompletionProvider": true,
    }))?;
    let workspace = serde_json::from_value::<Workspace>(params["initializationOptions"].clone())
        .ok()
        .map(Arc::new);
    let mut documents = HashMap::new();
    for message in &connection.receiver {
        match message {
            Message::Request(request) => {
                if connection.handle_shutdown(&request)? {
                    break;
                }
                let response = if request.method == "textDocument/completion" {
                    let items: Vec<_> = [
                        "From",
                        "To show",
                        "Therefore",
                        "By",
                        "Use",
                        "Exact",
                        "Apply",
                        "Rewrite",
                        "Chain",
                        "Change goal to",
                        "Induct on",
                        "Case zero:",
                        "Case successor as",
                        "Unfold",
                        "Introduce",
                        "Witness",
                        "Split",
                        "Take",
                        "Left",
                        "Right",
                        "algebraically",
                        "reflexivity",
                        "assumption",
                        "symmetry",
                    ]
                    .iter()
                    .map(|label| json!({"label":label,"kind":14}))
                    .collect();
                    Response::new_ok(request.id, items)
                } else if request.method == "textDocument/inlineCompletion" {
                    let source: Option<&String> = request.params["textDocument"]["uri"]
                        .as_str()
                        .and_then(|uri| documents.get(uri));
                    if let (Some(source), Some(workspace)) = (source.cloned(), workspace.clone()) {
                        let sender = connection.sender.clone();
                        std::thread::spawn(move || {
                            let result = next_line(&request.params, &source, &workspace);
                            let _ = sender
                                .send(Message::Response(Response::new_ok(request.id, result)));
                        });
                        continue;
                    }
                    Response::new_ok(request.id, Value::Null)
                } else {
                    Response::new_err(request.id, -32601, "Method not found".into())
                };
                connection.sender.send(Message::Response(response))?;
            }
            Message::Notification(notification) => {
                let document = &notification.params["textDocument"];
                let Some(uri) = document["uri"].as_str() else {
                    continue;
                };
                let source = match notification.method.as_str() {
                    "textDocument/didOpen" => document["text"].as_str(),
                    "textDocument/didChange" => {
                        notification.params["contentChanges"][0]["text"].as_str()
                    }
                    "textDocument/didClose" => Some(""),
                    _ => None,
                };
                if let Some(source) = source {
                    if notification.method == "textDocument/didClose" {
                        documents.remove(uri);
                    } else {
                        documents.insert(uri.to_string(), source.to_string());
                    }
                    let diagnostics: Vec<Value> = prooflab_kernel::lint(source).iter().map(|diagnostic| {
                        let line = diagnostic.line - 1;
                        let end = source.lines().nth(line).map_or(0, |line| line.encode_utf16().count());
                        json!({
                            "range":{"start":{"line":line,"character":0},"end":{"line":line,"character":end}},
                            "severity":1, "source":diagnostic.source, "message":diagnostic.message
                        })
                    }).collect();
                    connection
                        .sender
                        .send(Message::Notification(Notification::new(
                            "textDocument/publishDiagnostics".into(),
                            json!({"uri":uri,"diagnostics":diagnostics}),
                        )))?;
                }
            }
            Message::Response(_) => {}
        }
    }
    drop(connection);
    threads.join()?;
    Ok(())
}
