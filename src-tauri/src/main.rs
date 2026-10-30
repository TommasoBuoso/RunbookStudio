#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

mod area_selection;
mod overlay;
mod recording;
mod recording_recovery;
mod projects;

static SAMPLE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn sample_catalog(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("pubblicazioni")
        .join("catalogo"))
}

#[tauri::command]
async fn publish_sample(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SAMPLE_LOCK.lock().map_err(|e| e.to_string())?;
        let source = app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("fixtures");
        let catalog = sample_catalog(&app)?;
        std::fs::create_dir_all(catalog.parent().ok_or("Cartella padre mancante")?)
            .map_err(|e| e.to_string())?;
        runbook_publisher::recover_catalog(&catalog)?;
        for fixture in ["sample", "linked-sample"] {
            runbook_publisher::publish_to_catalog(&source.join(fixture), &catalog)
                .map_err(|error| format!("{error}. Catalogo locale: {}", catalog.display()))?;
        }
        Ok(catalog.join("index.html").display().to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn cleanup_sample(app: tauri::AppHandle, confirmed: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SAMPLE_LOCK.lock().map_err(|e| e.to_string())?;
        let catalog = sample_catalog(&app)?;
        for guide in ["offline-sample", "cartella-completa"] {
            runbook_publisher::cleanup_previous(&catalog, guide, confirmed)?;
        }
        Ok(())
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
    overlay::remember_foreground_application();
    #[cfg(windows)]
    require_webview2();
    if let Err(error) = tauri::Builder::default()
        .manage(projects::Projects::default())
        .manage(recording::Recording::default())
        .manage(area_selection::AreaSelection::default())
        .setup(|_| {
            if let Err(error) = overlay::install_focus_tracking() {
                eprintln!("{error}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "area-selection" {
                    api.prevent_close();
                    let state = window.state::<area_selection::AreaSelection>();
                    area_selection::cancel_on_close(window.app_handle(), &state);
                } else {
                    let state = window.state::<recording::Recording>();
                    if window.label() == "recording-toolbar" || recording::protect_close(&state)
                        || (window.label() == "main" && projects::protect_close(&window.state::<projects::Projects>())) {
                        // Finalizzare con «Termina e salva», non distruggere i controlli durante la cattura.
                        api.prevent_close();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            projects::set_project_dirty,
            projects::choose_archive,
            projects::list_projects,
            projects::create_project,
            projects::open_project,
            projects::save_project,
            projects::resume_projects,
            projects::project_recovery,
            projects::preserve_local_project,
            projects::resolve_project_recovery,
            projects::leave_recovered_project,
            projects::preview_project,
            projects::project_image_source,
            projects::import_project_image,
            projects::create_project_annotation_layer,
            projects::import_project_video,
            projects::trim_project_video,
            projects::project_video_source,
            projects::project_video_info,
            projects::capture_project_image,
            projects::publication_readiness,
            projects::guide_options,
            projects::project_publication_status,
            projects::confirm_and_publish,
            projects::retry_publication,
            projects::withdraw_project,
            projects::cleanup_project_publications,
            publish_sample,
            cleanup_sample,
            area_selection::select_recording_area,
            area_selection::finish_area_selection,
            recording_recovery::recording_recovery,
            recording_recovery::delete_recording_recovery,
            recording_recovery::retry_project_recording,
            recording::list_monitors,
            recording::identify_monitors,
            recording::start_recording,
            recording::recording_status,
            recording::pause_recording,
            recording::resume_recording,
            recording::stop_recording,
            recording::trim_recording,
            overlay::set_annotation_input,
            overlay::annotation_action,
            overlay::annotation_overlay_ready,
        ])
        .run(tauri::generate_context!())
    {
        eprintln!("RunbookStudio non avviato: {error}");
        std::process::exit(1);
    }
}
