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

#[cfg(test)]
mod tests {
    use super::delete_recovery;
    use std::{fs, path::Path};

    fn recovery(root: &Path, id: &str) -> std::path::PathBuf {
        let path = root.join(id);
        fs::create_dir(&path).unwrap();
        fs::write(path.join("destinazione.json"), "even corrupt metadata may be discarded").unwrap();
        fs::write(path.join("registrazione.mp4"), "video").unwrap();
        path
    }

    #[test]
    fn deletes_only_the_confirmed_recovery() {
        let root = tempfile::tempdir().unwrap();
        let path = recovery(root.path(), "sessione-delete");
        let other = recovery(root.path(), "sessione-keep");
        fs::create_dir(path.join("nested")).unwrap();
        fs::write(path.join("nested/file"), "data").unwrap();
        assert!(delete_recovery(root.path(), "sessione-delete", false).is_err());
        for id in ["", "other", "../sessione-delete", "sessione-../other", "sessione-a/b", "sessione-a\\b", "sessione-à"] {
            assert!(delete_recovery(root.path(), id, true).is_err(), "{id}");
        }
        assert!(path.join("registrazione.mp4").is_file());
        delete_recovery(root.path(), "sessione-delete", true).unwrap();
        assert!(!path.exists());
        assert!(other.join("registrazione.mp4").is_file());
    }

    #[test]
    fn preserves_associated_and_unrecognized_folders() {
        let root = tempfile::tempdir().unwrap();
        let path = recovery(root.path(), "sessione-safe");
        fs::write(path.join("associata"), "ok").unwrap();
        assert!(delete_recovery(root.path(), "sessione-safe", true).is_err());
        fs::remove_file(path.join("associata")).unwrap();
        fs::remove_file(path.join("destinazione.json")).unwrap();
        assert!(delete_recovery(root.path(), "sessione-safe", true).is_err());
        fs::create_dir(path.join("destinazione.json")).unwrap();
        assert!(delete_recovery(root.path(), "sessione-safe", true).is_err());
        assert!(path.join("registrazione.mp4").is_file());
    }

    #[cfg(any(unix, windows))]
    fn link_directory(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let output = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link).arg(target).output().unwrap();
            assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        }
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn rejects_linked_roots_sessions_and_children() {
        let root = tempfile::tempdir().unwrap();
        let foreign = tempfile::tempdir().unwrap();
        let path = recovery(foreign.path(), "sessione-foreign");
        link_directory(foreign.path(), &root.path().join("linked-root"));
        assert!(delete_recovery(&root.path().join("linked-root"), "sessione-foreign", true).is_err());
        link_directory(&path, &root.path().join("sessione-linked"));
        assert!(delete_recovery(root.path(), "sessione-linked", true).is_err());
        let local = recovery(root.path(), "sessione-local");
        link_directory(foreign.path(), &local.join("nested"));
        assert!(delete_recovery(root.path(), "sessione-local", true).is_err());
        assert!(local.join("registrazione.mp4").is_file());
        assert!(path.join("registrazione.mp4").is_file());
        #[cfg(unix)]
        {
            fs::remove_file(local.join("nested")).unwrap();
            std::os::unix::fs::symlink("missing", local.join("associata")).unwrap();
            assert!(delete_recovery(root.path(), "sessione-local", true).is_err());
            fs::remove_file(local.join("associata")).unwrap();
            fs::remove_file(local.join("destinazione.json")).unwrap();
            std::os::unix::fs::symlink(path.join("destinazione.json"), local.join("destinazione.json")).unwrap();
            assert!(delete_recovery(root.path(), "sessione-local", true).is_err());
        }
    }
}

fn checked_metadata(path: &std::path::Path) -> Result<std::fs::Metadata, String> {
    let metadata = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    let linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        linked || metadata.file_attributes() & 0x400 != 0
    };
    if linked { return Err("Collegamenti e reparse point non consentiti nel recupero".into()); }
    Ok(metadata)
}

fn delete_recovery(directory: &std::path::Path, id: &str, confirmed: bool) -> Result<(), String> {
    if !confirmed { return Err("Confermare l’eliminazione definitiva della registrazione".into()); }
    if !id.starts_with("sessione-") || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
        return Err("Identità recupero non valida".into());
    }
    if !directory.is_absolute() || directory.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err("Percorso recupero non valido".into());
    }
    let mut current = std::path::PathBuf::new();
    for component in directory.components() {
        current.push(component.as_os_str());
        if matches!(component, std::path::Component::Prefix(_)) { continue; }
        if !checked_metadata(&current)?.is_dir() { return Err("Cartella recupero non valida".into()); }
    }
    let path = directory.join(id);
    if !checked_metadata(&path)?.is_dir() { return Err("Cartella recupero non valida".into()); }
    match std::fs::symlink_metadata(path.join("associata")) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
        Err(error) => return Err(error.to_string()),
        Ok(_) => return Err("Registrazione già associata: eliminazione non consentita".into()),
    }
    if !checked_metadata(&path.join("destinazione.json"))?.is_file() {
        return Err("Destinazione recupero mancante o non valida".into());
    }
    // Validate the whole tree before deletion, including dangling links and Windows junctions.
    let mut pending = vec![path.clone()];
    while let Some(directory) = pending.pop() {
        for entry in std::fs::read_dir(directory).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let metadata = checked_metadata(&entry.path())?;
            if metadata.is_dir() { pending.push(entry.path()); }
            else if !metadata.is_file() { return Err("File recupero non valido".into()); }
        }
    }
    // shortcut: assumes no external folder replacement; use handle-relative deletion if hostile concurrent edits must be supported.
    std::fs::remove_dir_all(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_recording_recovery(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, confirmed: bool) -> Result<(), String> {
    if window.label() != "main" { return Err("Recupero disponibile nella finestra principale".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<crate::recording::Recording>();
        let session = state.try_lock().map_err(|_| "Finalizzazione in corso")?;
        if crate::recording::needs_finalization(&session) { return Err("Terminare la registrazione prima dell’eliminazione".into()); }
        delete_recovery(&directory(&app)?, &id, confirmed)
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
