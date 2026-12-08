#[tauri::command]
pub(crate) fn mathlib_runtime_status() -> bool {
    prooflab_kernel::mathlib_runtime_ready()
}

#[tauri::command]
pub(crate) async fn install_mathlib_runtime() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(prooflab_kernel::install_mathlib_runtime)
        .await
        .map_err(|error| error.to_string())?
}
