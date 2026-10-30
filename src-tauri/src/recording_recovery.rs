use serde::Serialize;
use tauri::Manager;

fn directory(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("registrazioni"))
}

#[derive(Serialize)]
pub struct Recovery {
    id: String,
    path: String,
    target: String,
    finalized: bool,
    duration_ms: Option<u64>,
}

#[tauri::command]
pub async fn recording_recovery(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Vec<Recovery>, String> {
    if window.label() != "main" { return Err("Recupero disponibile nella finestra principale".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let directory = directory(&app)?;
        if !directory.exists() { return Ok(Vec::new()); }
        let mut result = Vec::new();
        for entry in std::fs::read_dir(directory).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if !path.join("destinazione.json").exists() || path.join("associata").exists() { continue; }
            let (target, duration_ms) = match runbook_publisher::ProjectRecording::load(&path) {
                Ok(link) => (format!("{} · {} · passaggio {} · posizione {} · revisione {}", link.archive().display(), link.project().id, link.step(), link.index() + 1, link.project().revision), link.info().ok().map(|info| info.duration_ms)),
                Err(error) => (format!("Destinazione non leggibile: {error}; conservare destinazione.json e filmato"), None),
            };
            result.push(Recovery { duration_ms, id: entry.file_name().to_string_lossy().into_owned(), path: path.join("registrazione.mp4").display().to_string(), target, finalized: path.join("finalizzata").is_file() });
        }
        Ok(result)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn retry_project_recording(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, start_ms: Option<u64>, end_ms: Option<u64>) -> Result<crate::projects::RecordingAssociation, String> {
    if window.label() != "main" { return Err("Recupero disponibile nella finestra principale".into()); }
    if !id.starts_with("sessione-") || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
        return Err("Identità recupero non valida".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<crate::recording::Recording>();
        let mut session = state.try_lock().map_err(|_| "Finalizzazione in corso")?;
        if crate::recording::needs_finalization(&session) { return Err("Terminare la registrazione prima del recupero".into()); }
        let link = runbook_publisher::ProjectRecording::load(&directory(&app)?.join(id))?;
        let range = match (start_ms, end_ms) {
            (None, None) => None,
            (Some(start), Some(end)) if start < end => Some((start, end)),
            _ => return Err("Indicare inizio e fine validi".into()),
        };
        let result = crate::projects::complete_recording(&app, &link, range)?;
        crate::recording::recovered(&mut session, &link, &result.project);
        Ok(result)
    }).await.map_err(|e| e.to_string())?
}
