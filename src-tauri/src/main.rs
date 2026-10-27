#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

#[tauri::command]
async fn publish_sample(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("fixtures");
        let base = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("pubblicazioni");
        std::fs::create_dir_all(&base).map_err(|e| e.to_string())?;
        let publication = tempfile::Builder::new()
            .prefix("campione-")
            .tempdir_in(base)
            .map_err(|e| e.to_string())?
            .keep();
        let catalog = publication.join("catalogo");
        for fixture in ["sample", "linked-sample"] {
            runbook_publisher::publish_to_catalog(&source.join(fixture), &catalog)
                .map_err(|error| format!("{error}. Cartella riservata: {}", publication.display()))?;
        }
        Ok(catalog.join("index.html").display().to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(windows)]
fn require_webview2() {
    if !matches!(tauri::webview_version(), Ok(version) if !version.trim().is_empty()) {
        let message: Vec<u16> = "WebView2 Runtime non disponibile. RunbookStudio richiede Microsoft Edge WebView2 Runtime esistente su Windows 11 x64. Contattare il responsabile IT per abilitarlo. Nessuna installazione automatica è stata eseguita.\0".encode_utf16().collect();
        let title: Vec<u16> = "RunbookStudio — prerequisito mancante\0"
            .encode_utf16()
            .collect();
        // Native dialog works even when no webview can be created.
        unsafe {
            windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
                std::ptr::null_mut(),
                message.as_ptr(),
                title.as_ptr(),
                windows_sys::Win32::UI::WindowsAndMessaging::MB_OK
                    | windows_sys::Win32::UI::WindowsAndMessaging::MB_ICONERROR,
            );
        }
        std::process::exit(1);
    }
}

fn main() {
    #[cfg(windows)]
    require_webview2();
    if let Err(error) = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![publish_sample])
        .run(tauri::generate_context!())
    {
        eprintln!("RunbookStudio non avviato: {error}");
        std::process::exit(1);
    }
}
