# ProofScript kernel

This Rust crate parses ProofScript, resolves references, lowers proof steps to Lean 4, and checks them with Lean. It includes a JSON command-line checker and a stdio language server. Neither depends on the desktop editor.

```sh
cargo build --bins
cargo run --bin prooflab-lsp
```

The JSON checker reads one request from stdin. Provide the TOML deck in `deck`, the selected entry ID in `active`, and the current ProofScript text in `proof`. Optional `proofs` maps earlier entry IDs to drafts. Set `use_model` to enable local Ollama translation for that check. The response contains the verification status, source-linked diagnostics, generated Lean, and goal snapshots.

The checker requires Lean 4. It finds the Elan installation or uses the executable selected by `PROOFLAB_LEAN`. Ollama is optional. Set `PROOFLAB_MODEL` to override the default Kimina model.

Use `prooflab-check --inline` for the next-line endpoint. Send the same request with `proof` containing the lines before the caret and `indent` giving the spaces already on the current line. Optionally send the later lines in `following` so the edit can be checked against the rest of the proof. The response is a Lean-checked ProofScript line or JSON null.

The language server supports `textDocument/inlineCompletion`. Pass the deck TOML and selected theorem ID in `initializationOptions.deck` and `initializationOptions.active` for goal-aware suggestions.
