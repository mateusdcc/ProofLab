use lsp_server::{Connection, Message, Notification, Response};
use serde_json::{Value, json};

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let (connection, threads) = Connection::stdio();
    connection.initialize(json!({
        "textDocumentSync": 1,
        "completionProvider": {"triggerCharacters": [" ", "["]}
    }))?;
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
                        "Unfold",
                        "Introduce",
                        "Witness",
                        "Split",
                        "algebraically",
                        "reflexivity",
                        "assumption",
                    ]
                    .iter()
                    .map(|label| json!({"label":label,"kind":14}))
                    .collect();
                    Response::new_ok(request.id, items)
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
