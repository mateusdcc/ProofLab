use serde_json::Value;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

const SETTINGS_FILE: &str = "settings.json";
const DISPLAY_KEY: &str = "display";

#[tauri::command]
pub(crate) fn read_display_settings(app: AppHandle) -> Result<Option<Value>, String> {
    let store = app
        .store(SETTINGS_FILE)
        .map_err(|error| error.to_string())?;
    Ok(store.get(DISPLAY_KEY))
}

#[tauri::command]
pub(crate) fn write_display_settings(app: AppHandle, settings: Value) -> Result<(), String> {
    let store = app
        .store(SETTINGS_FILE)
        .map_err(|error| error.to_string())?;
    store.set(DISPLAY_KEY, settings);
    store.save().map_err(|error| error.to_string())
}
