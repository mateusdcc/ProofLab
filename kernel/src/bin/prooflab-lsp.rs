use lsp_server::{Connection, Message, Notification, Response};
use prooflab_kernel::{ArgumentRequest, CheckRequest, InlineRequest};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
};

#[derive(Deserialize)]
struct Workspace {
    deck: String,
    active: String,
}

#[derive(Deserialize)]
struct UnicodeSymbol {
    symbol: String,
    label: String,
    aliases: Vec<String>,
}

static UNICODE_SYMBOLS: LazyLock<Vec<UnicodeSymbol>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../unicode-input.json"))
        .expect("valid Unicode abbreviations")
});

fn cursor_prefix(params: &Value, source: &str) -> Option<(u64, String)> {
    let line = params["position"]["line"].as_u64()?;
    let character = params["position"]["character"].as_u64()? as usize;
    let row = source.split('\n').nth(line as usize)?;
    let prefix =
        String::from_utf16(&row.encode_utf16().take(character).collect::<Vec<_>>()).ok()?;
    Some((line, prefix))
}

fn unicode_items(params: &Value, source: &str) -> Option<Vec<Value>> {
    let (line, before) = cursor_prefix(params, source)?;
    if before.trim_start().starts_with("--") {
        return None;
    }
    let (prefix, abbreviation) = before.rsplit_once('\\')?;
    if !abbreviation
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return None;
    }
    let typed = abbreviation.to_ascii_lowercase();
    let from = prefix.encode_utf16().count();
    let position = &params["position"];
    Some(
        UNICODE_SYMBOLS
            .iter()
            .flat_map(|symbol| {
                symbol
                    .aliases
                    .iter()
                    .filter(|alias| alias.starts_with(&typed))
                    .map(|alias| {
                        json!({
                            "label": format!("\\{alias}"),
                            "kind": 12,
                            "detail": format!("{} · {}", symbol.symbol, symbol.label),
                            "sortText": format!("{}{}", u8::from(alias != &typed), alias),
                            "textEdit": {
                                "newText": symbol.symbol,
                                "range": {"start":{"line":line,"character":from},"end":position},
                            },
                        })
                    })
            })
            .collect(),
    )
}

fn argument_items(params: &Value, source: &str, workspace: &Workspace) -> Option<Vec<Value>> {
    let (line, before) = cursor_prefix(params, source)?;
    let position = &params["position"];
    let result = serde_json::to_value(prooflab_kernel::argument_completion(&ArgumentRequest {
        deck: workspace.deck.clone(),
        active: workspace.active.clone(),
        before,
        proof: source
            .split('\n')
            .take(line as usize)
            .collect::<Vec<_>>()
            .join("\n"),
        proofs: HashMap::new(),
        case_names: None,
        goal_shape: None,
        lookup: false,
        context: None,
        targets: Vec::new(),
    })?)
    .ok()?;
    Some(result["items"].as_array()?.iter().map(|item| json!({
        "label": item["label"], "detail": item["detail"], "kind": 6,
        "textEdit": {
            "newText": item["insert"],
            "range": { "start": { "line": line, "character": result["from"] }, "end": position },
        }
    })).collect())
}

fn lean_hover(params: &Value, source: &str, workspace: &Workspace) -> Option<Value> {
    let row = source
        .lines()
        .nth(params["position"]["line"].as_u64()? as usize)?;
    let character = params["position"]["character"].as_u64()? as usize;
    let step = row.trim_start();
    let operand = step.get(9..)?;
    if !step.get(..9)?.eq_ignore_ascii_case("use lean ") {
        return None;
    }
    let operand = operand.trim_start();
    let start = row[..row.len() - operand.len()].encode_utf16().count();
    let end = operand
        .find(|ch: char| !(ch.is_ascii_alphanumeric() || "_.'".contains(ch)))
        .unwrap_or(operand.len());
    let name = operand[..end].trim_end_matches('.');
    if character < start || character >= start + name.len() {
        return None;
    }
    let completion =
        serde_json::to_value(prooflab_kernel::argument_completion(&ArgumentRequest {
            deck: workspace.deck.clone(),
            active: workspace.active.clone(),
            before: format!("Use Lean {name}"),
            proof: String::new(),
            context: None,
            targets: Vec::new(),
            proofs: HashMap::new(),
            case_names: None,
            goal_shape: None,
            lookup: true,
        })?)
        .ok()?;
    let doc = &completion["items"].as_array()?.first()?["declaration"];
    let summary = doc["summary"].as_str().unwrap_or("");
    let signature = doc["signature"].as_str()?;
    Some(
        json!({"contents": {"kind":"markdown","value":format!("```lean\n{name} : {signature}\n```\n\n{summary}")}}),
    )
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
    if typed.starts_with("--") || typed.ends_with('.') || typed.ends_with(':') {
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
            live_goals: false,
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

fn keyword_items() -> Vec<Value> {
    [
        "From",
        "To show",
        "Therefore",
        "By",
        "Use",
        "Use Lean",
        "Exact",
        "Apply",
        "Rewrite",
        "Chain",
        "Change goal to",
        "Induct on",
        "Cases on",
        "Case",
        "Unfold",
        "Introduce",
        "Define",
        "Extensionally",
        "Witness",
        "Split",
        "Take",
        "Left",
        "Right",
        "algebraically",
        "reflexivity",
        "assumption",
        "symmetry",
        "truth",
        "excluded middle",
    ]
    .iter()
    .map(|label| json!({"label":label,"kind":14}))
    .collect()
}

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let (connection, threads) = Connection::stdio();
    let params = connection.initialize(json!({
        "textDocumentSync": 1,
        "completionProvider": {"triggerCharacters": [" ", "[", "(", ",", ".", "\\"]},
        "hoverProvider": true,
        "inlineCompletionProvider": true,
    }))?;
    let workspace = serde_json::from_value::<Workspace>(params["initializationOptions"].clone())
        .ok()
        .map(Arc::new);
    let mut documents = HashMap::<String, String>::new();
    for message in &connection.receiver {
        match message {
            Message::Request(request) => {
                if connection.handle_shutdown(&request)? {
                    break;
                }
                let source = request.params["textDocument"]["uri"]
                    .as_str()
                    .and_then(|uri| documents.get(uri));
                let method = request.method.as_str();
                if matches!(
                    method,
                    "textDocument/completion"
                        | "textDocument/inlineCompletion"
                        | "textDocument/hover"
                ) {
                    let source = source.cloned();
                    let workspace = workspace.clone();
                    let sender = connection.sender.clone();
                    std::thread::spawn(move || {
                        let context = source.as_deref().zip(workspace.as_deref());
                        let result = match request.method.as_str() {
                            "textDocument/completion" => json!(
                                source
                                    .as_deref()
                                    .and_then(|source| unicode_items(&request.params, source))
                                    .or_else(|| context.and_then(|(source, workspace)| {
                                        argument_items(&request.params, source, workspace)
                                    }))
                                    .unwrap_or_else(keyword_items)
                            ),
                            "textDocument/inlineCompletion" => context
                                .and_then(|(source, workspace)| {
                                    next_line(&request.params, source, workspace)
                                })
                                .unwrap_or(Value::Null),
                            _ => context
                                .and_then(|(source, workspace)| {
                                    lean_hover(&request.params, source, workspace)
                                })
                                .unwrap_or(Value::Null),
                        };
                        let _ =
                            sender.send(Message::Response(Response::new_ok(request.id, result)));
                    });
                    continue;
                }
                let response = Response::new_err(request.id, -32601, "Method not found".into());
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
