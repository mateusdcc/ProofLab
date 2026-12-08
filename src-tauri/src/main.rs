#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use prooflab_kernel::{ArgumentCompletion, ArgumentRequest, CheckRequest, CheckResult, InlineRequest};
mod book_files;
mod book_runtime;
mod settings;

#[tauri::command]
async fn check_proof(request: CheckRequest) -> Result<CheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || prooflab_kernel::check(&request))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn inline_completion(request: InlineRequest) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || prooflab_kernel::inline_completion(request))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn complete_arguments(request: ArgumentRequest) -> Result<Option<ArgumentCompletion>, String> {
    tauri::async_runtime::spawn_blocking(move || prooflab_kernel::argument_completion(&request))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn read_deck(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::Path::new(&path);
        if path.extension().and_then(|ext| ext.to_str()) != Some("toml") {
            return Err("Choose a .toml exercise deck.".to_string());
        }
        let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
        use std::io::Read;
        let mut text = String::new();
        file.take(1_048_577)
            .read_to_string(&mut text)
            .map_err(|error| error.to_string())?;
        if text.len() > 1_048_576 {
            return Err("Exercise decks must be 1 MB or smaller.".to_string());
        }
        Ok(text)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            check_proof,
            inline_completion,
            complete_arguments,
            read_deck,
            book_files::read_book_file,
            book_runtime::mathlib_runtime_status,
            book_runtime::install_mathlib_runtime,
            settings::read_display_settings,
            settings::write_display_settings
        ])
        .run(tauri::generate_context!())
        .expect("could not start ProofLab");
}
