use runbook_publisher::{Archive, OpenProject, Project, ProjectSummary};
use serde::Serialize;
use std::sync::Mutex;
use tauri::Manager;

#[derive(Default)]
pub struct Projects(Mutex<Session>);
#[derive(Default)]
struct Session {
    archive: Option<Archive>,
    opened: Option<OpenProject>,
    dirty: bool,
    close_sequence: u64,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordingTarget {
    project_id: String,
    revision: u32,
    step_id: String,
    index: usize,
}

pub fn bind_recording(app: &tauri::AppHandle, target: RecordingTarget, directory: &std::path::Path) -> Result<runbook_publisher::ProjectRecording, String> {
    let state = app.state::<Projects>();
    let session = state.0.try_lock().map_err(|_| "Operazione progetto in corso")?;
    if session.dirty { return Err("Salvare la bozza prima di registrare".into()); }
    let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
    if opened.project().id != target.project_id || opened.project().revision != target.revision {
        return Err("Destinazione registrazione modificata; scegliere nuovamente il blocco".into());
    }
    opened.begin_recording(&target.step_id, target.index, directory)
}

#[derive(Serialize)]
pub struct RecordingAssociation {
    pub project: Project,
    pub current: bool,
}

pub fn complete_recording(app: &tauri::AppHandle, link: &runbook_publisher::ProjectRecording, range: Option<(u64, u64)>) -> Result<RecordingAssociation, String> {
    let state = app.state::<Projects>();
    let mut session = state.0.try_lock().map_err(|_| "Operazione progetto in corso; riprovare associazione")?;
    if session.dirty { return Err("Bozza locale non salvata: video conservato, salvare prima di riprovare associazione".into()); }
    let project = match range { Some((start, end)) => link.complete_trim(start, end)?, None => link.complete()? };
    let current = session.opened.as_ref().is_some_and(|opened| link.owns(opened));
    if current {
        session.opened = Some(session.archive.as_ref().ok_or("Archivio non disponibile")?.open_project(&project.id)?);
    }
    Ok(RecordingAssociation { project, current })
}

#[derive(Serialize)]
pub struct ArchiveView {
    root: String,
    projects: Vec<ProjectSummary>,
}

fn controller(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Operazione disponibile soltanto nella finestra principale".into())
    }
}

#[tauri::command]
pub async fn choose_archive(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    create: Option<bool>,
) -> Result<Option<ArchiveView>, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state
            .inner()
            .0
            .try_lock()
            .map_err(|_| "Operazione in corso".to_string())?;
        if session.dirty {
            return Err("Salvare la bozza prima di cambiare archivio".into());
        }
        let Some(path) = std::thread::spawn(pick_folder)
            .join()
            .map_err(|_| "Scelta cartella interrotta")??
        else {
            return Ok(None);
        };
        if create.unwrap_or(false) && std::fs::read_dir(&path).map_err(|e| e.to_string())?.next().is_some() {
            return Err("Per creare un archivio scegliere una cartella vuota".into());
        }
        let archive = Archive::open(&path)?;
        let view = ArchiveView {
            root: archive.root().display().to_string(),
            projects: archive.list()?,
        };
        remember_archive(&archive_preference(&app)?, archive.root())?;
        session.archive = Some(archive);
        session.opened = None;
        Ok(Some(view))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn list_projects(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
) -> Result<Vec<ProjectSummary>, String> {
    controller(&window)?;
    let session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso".to_string())?;
    session
        .archive
        .as_ref()
        .ok_or("Scegliere l’archivio")?
        .list()
}
#[tauri::command]
pub fn create_project(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
) -> Result<Project, String> {
    controller(&window)?;
    let mut session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso".to_string())?;
    if session.dirty {
        return Err("Salvare la bozza prima di creare un progetto".into());
    }
    let opened = session
        .archive
        .as_ref()
        .ok_or("Scegliere l’archivio")?
        .create()?;
    let project = opened.project().clone();
    session.opened = Some(opened);
    Ok(project)
}
#[tauri::command]
pub fn open_project(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<Project, String> {
    controller(&window)?;
    let mut session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso".to_string())?;
    if session.dirty {
        return Err("Salvare la bozza prima di aprire un progetto".into());
    }
    let archive = session.archive.as_ref().ok_or("Scegliere l’archivio")?;
    let opened = archive
        .open_project(&id)
        .or_else(|error| archive.open_recovery(&id).map_err(|_| error))?;
    let project = opened.project().clone();
    session.opened = Some(opened);
    Ok(project)
}
#[tauri::command]
pub async fn save_project(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    project: Project,
) -> Result<Project, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state.0.lock().map_err(|e| e.to_string())?;
        let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
        opened.save(project)?;
        Ok(opened.project().clone())
    }).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct ResumeView {
    archive: ArchiveView,
    project: Option<Project>,
    dirty: bool,
    sequence: u64,
}

#[tauri::command]
pub fn resume_projects(
    app: tauri::AppHandle,
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
) -> Result<Option<ResumeView>, String> {
    controller(&window)?;
    let mut session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso")?;
    if session.archive.is_none() {
        session.archive = restore_archive(&archive_preference(&app)?)?;
    }
    let Some(archive) = session.archive.as_ref() else {
        return Ok(None);
    };
    Ok(Some(ResumeView {
        archive: ArchiveView {
            root: archive.root().display().to_string(),
            projects: archive.list()?,
        },
        project: session.opened.as_ref().map(|p| p.project().clone()),
        dirty: session.dirty,
        sequence: session.close_sequence,
    }))
}

#[derive(Serialize)]
pub struct RecoveryView {
    available: bool,
    conflict: bool,
}

#[tauri::command]
pub fn project_recovery(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
) -> Result<RecoveryView, String> {
    controller(&window)?;
    let session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso")?;
    let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
    Ok(RecoveryView {
        available: opened.recovery_available()?,
        conflict: opened.recovery_conflict()?,
    })
}

#[tauri::command]
pub fn preserve_local_project(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
    project: Project,
) -> Result<(), String> {
    controller(&window)?;
    let session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso")?;
    session
        .opened
        .as_ref()
        .ok_or("Aprire un progetto")?
        .preserve_local(project)
}

#[tauri::command]
pub fn resolve_project_recovery(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
    local: bool,
) -> Result<Project, String> {
    controller(&window)?;
    let mut session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso")?;
    let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
    opened.resolve_recovery(local)?;
    let project = opened.project().clone();
    session.dirty = false;
    Ok(project)
}

#[tauri::command]
pub fn leave_recovered_project(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    controller(&window)?;
    let mut session = state
        .inner()
        .0
        .try_lock()
        .map_err(|_| "Operazione in corso")?;
    session
        .opened
        .as_ref()
        .ok_or("Aprire un progetto")?
        .recovery_project()?;
    session.opened = None;
    session.dirty = false;
    Ok(())
}

#[derive(Serialize)]
pub struct PublicationView {
    project: Project,
    status: runbook_publisher::PublicationStatus,
}

#[tauri::command]
pub async fn guide_options(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Vec<runbook_publisher::GuideOption>, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let session = state.0.lock().map_err(|e| e.to_string())?;
        session.opened.as_ref().ok_or("Aprire un progetto")?.guide_options()
    }).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct PublicationReadiness {
    blockers: Vec<String>,
    warnings: Vec<String>,
}

#[tauri::command]
pub async fn publication_readiness(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    verifier: String,
    date: String,
) -> Result<PublicationReadiness, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let session = state.0.lock().map_err(|e| e.to_string())?;
        let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
        let blockers: Vec<String> = if session.dirty {
            vec!["Salvare la bozza prima della verifica".into()]
        } else {
            opened.readiness(&verifier, &date)
        };
        Ok(PublicationReadiness {
            blockers,
            warnings: runbook_publisher::publication_warnings(opened.project()),
        })
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_publication_status(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<runbook_publisher::PublicationStatus, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let session = state.0.lock().map_err(|e| e.to_string())?;
        session.opened.as_ref().ok_or("Aprire un progetto")?.publication_status()
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn confirm_and_publish(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    verifier: String,
    date: String,
    independently_tested: bool,
) -> Result<PublicationView, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state
            .inner()
            .0
            .try_lock()
            .map_err(|_| "Operazione in corso")?;
        if session.dirty {
            return Err("Salvare la bozza prima della verifica".into());
        }
        let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
        let status = opened.confirm_and_publish(&verifier, &date, independently_tested)?;
        Ok(PublicationView {
            project: opened.project().clone(),
            status,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn retry_publication(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<PublicationView, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state
            .inner()
            .0
            .try_lock()
            .map_err(|_| "Operazione in corso")?;
        if session.dirty {
            return Err("Salvare la bozza prima della pubblicazione".into());
        }
        let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
        let status = opened.retry_publication()?;
        Ok(PublicationView {
            project: opened.project().clone(),
            status,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn withdraw_project(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    confirmed: bool,
) -> Result<runbook_publisher::PublicationStatus, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state
            .inner()
            .0
            .try_lock()
            .map_err(|_| "Operazione in corso")?;
        if session.dirty {
            return Err("Salvare la bozza prima del ritiro".into());
        }
        session
            .opened
            .as_mut()
            .ok_or("Aprire un progetto")?
            .withdraw(confirmed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cleanup_project_publications(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    confirmed: bool,
) -> Result<(), String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let session = state
            .inner()
            .0
            .try_lock()
            .map_err(|_| "Operazione in corso")?;
        if session.dirty {
            return Err("Salvare la bozza prima della pulizia".into());
        }
        let id = &session
            .opened
            .as_ref()
            .ok_or("Aprire un progetto")?
            .project()
            .id;
        session
            .archive
            .as_ref()
            .ok_or("Scegliere l’archivio")?
            .cleanup_previous(id, confirmed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn import_project_image(
    state: tauri::State<Projects>,
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    controller(&window)?;
    let session = state.inner().0.try_lock().map_err(|_| "Operazione in corso")?;
    let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
    let id = request.headers().get("x-project-id").and_then(|value| value.to_str().ok())
        .ok_or("Identità progetto immagine mancante")?;
    if id != opened.project().id { return Err("Progetto immagine non più aperto".into()); }
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => opened.import_image(bytes),
        _ => Err("Immagine richiesta come corpo binario".into()),
    }
}

#[tauri::command]
pub fn create_project_annotation_layer(
    state: tauri::State<Projects>, window: tauri::WebviewWindow,
    project_id: String, objects: Vec<runbook_publisher::ImageObject>, bytes: Vec<u8>,
) -> Result<String, String> {
    controller(&window)?;
    let session = state.inner().0.try_lock().map_err(|_| "Operazione in corso")?;
    let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
    if project_id != opened.project().id { return Err("Progetto immagine non più aperto".into()); }
    opened.create_annotation_layer(&objects, &bytes)
}

#[tauri::command]
pub async fn import_project_video(
    app: tauri::AppHandle, window: tauri::WebviewWindow, request: tauri::ipc::Request<'_>,
) -> Result<Project, String> {
    controller(&window)?;
    let header = |name| request.headers().get(name).and_then(|value| value.to_str().ok())
        .map(str::to_owned).ok_or_else(|| format!("Destinazione video mancante: {name}"));
    let id = header("x-project-id")?;
    let revision: u32 = header("x-project-revision")?.parse().map_err(|_| "Revisione non valida")?;
    let step = header("x-step-id")?;
    let index: usize = header("x-block-index")?.parse().map_err(|_| "Posizione non valida")?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) if bytes.len() <= 64 * 1024 * 1024 => bytes.clone(),
        _ => return Err("Video richiesto come corpo binario, massimo 64 MiB".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state.0.lock().map_err(|e| e.to_string())?;
        if session.dirty { return Err("Salvare la bozza prima di importare il video".into()); }
        let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
        if opened.project().id != id || opened.project().revision != revision {
            return Err("Destinazione video modificata: file esterno conservato; scegliere nuovamente il blocco".into());
        }
        let origin = opened.begin_video_import(&step, index)?;
        opened.complete_video_import(origin, &bytes)?;
        Ok(opened.project().clone())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn trim_project_video(
    app: tauri::AppHandle, window: tauri::WebviewWindow, project_id: String, revision: u32,
    step_id: String, index: usize, path: String, start_ms: u64, end_ms: u64,
) -> Result<Project, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state.0.lock().map_err(|e| e.to_string())?;
        if session.dirty { return Err("Salvare la bozza prima del taglio".into()); }
        let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
        if opened.project().id != project_id || opened.project().revision != revision ||
            !opened.project().steps.iter().find(|s| s.id == step_id).and_then(|s| s.blocks.get(index)).is_some_and(|block|
                matches!(block, runbook_publisher::Block::Video { path: selected, .. } | runbook_publisher::Block::Editedvideo { path: selected, .. } if *selected == path)) {
            return Err("Destinazione taglio modificata: nessun video sostituito; materiali conservati nel progetto di origine".into());
        }
        opened.trim_video(&step_id, index, start_ms, end_ms)?;
        Ok(opened.project().clone())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_video_source(app: tauri::AppHandle, window: tauri::WebviewWindow, project_id: String, path: String) -> Result<String, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let opened = {
            let session = state.0.lock().map_err(|e| e.to_string())?;
            let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
            if opened.project().id != project_id { return Err("Progetto video non più aperto".into()); }
            opened.clone()
        };
        opened.video_source(&path)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_video_info(app: tauri::AppHandle, window: tauri::WebviewWindow, project_id: String, path: String) -> Result<runbook_recorder::VideoInfo, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let opened = {
            let session = state.0.lock().map_err(|e| e.to_string())?;
            let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
            if opened.project().id != project_id { return Err("Progetto video non più aperto".into()); }
            opened.clone()
        };
        opened.video_info(&path)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn capture_project_image(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    project_id: String,
    revision: u32,
    step_id: String,
    index: usize,
    replace: bool,
    monitor_id: String,
    area: Option<runbook_recorder::Area>,
) -> Result<Project, String> {
    controller(&window)?;
    let monitors = crate::recording::list_monitors(window.clone(), app.state::<crate::recording::Recording>()).await?;
    if !monitors.iter().any(|monitor| monitor.id == monitor_id) {
        return Err("Monitor non disponibile".into());
    }
    let monitor_id = monitor_id.parse().map_err(|_| "Monitor non valido")?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state.0.try_lock().map_err(|_| "Operazione in corso")?;
        if session.dirty { return Err("Salvare la bozza prima della cattura".into()); }
        let opened = session.opened.as_mut().ok_or("Aprire un progetto")?;
        if opened.project().id != project_id || opened.project().revision != revision {
            return Err("Destinazione cattura non più disponibile: progetto o revisione cambiati".into());
        }
        let origin = opened.begin_image_capture(&step_id, index, replace)?;
        let selection = app.state::<crate::area_selection::AreaSelection>();
        let active_selection = selection.try_lock().map_err(|_| "Operazione in corso")?;
        if active_selection.is_some() { return Err("Completare la selezione area".into()); }
        let recording = app.state::<crate::recording::Recording>();
        let mut recording = recording.try_lock().map_err(|_| "Operazione in corso")?;
        if crate::recording::needs_finalization(&recording) {
            return Err("Terminare la registrazione prima della cattura".into());
        }
        let directory = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("catture");
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let result = (|| {
            crate::recording::close_monitor_numbers(&app)?;
            window.hide().map_err(|e| e.to_string())?;
            flush_desktop()?;
            let bytes = crate::recording::capture_image(&mut recording, monitor_id, area)?;
            use std::io::Write;
            let mut file = tempfile::Builder::new().prefix("cattura-").suffix(".png")
                .tempfile_in(&directory).map_err(|e| e.to_string())?;
            file.write_all(&bytes).and_then(|()| file.as_file().sync_all()).map_err(|e| e.to_string())?;
            let (_, path) = file.keep().map_err(|e| e.to_string())?;
            opened.complete_image_capture(origin, &bytes).map_err(|error|
                format!("{error}. Cattura conservata, importabile da file: {}", path.display()))?;
            Ok(opened.project().clone())
        })();
        let restoration = window.show().and_then(|()| window.set_focus()).map_err(|e| e.to_string());
        match (result, restoration) {
            (result, Ok(())) => result,
            (Ok(_), Err(error)) => Err(format!("Cattura salvata nel progetto. Ripristino interfaccia: {error}")),
            (Err(error), Err(restore)) => Err(format!("{error}. Ripristino interfaccia: {restore}")),
        }
    }).await.map_err(|e| e.to_string())?
}

fn flush_desktop() -> Result<(), String> {
    #[cfg(windows)]
    {
        let result = unsafe { windows_sys::Win32::Graphics::Dwm::DwmFlush() };
        if result < 0 { return Err(format!("Aggiornamento desktop non disponibile: {result}")); }
    }
    Ok(())
}

#[tauri::command]
pub fn project_image_source(state: tauri::State<Projects>, window: tauri::WebviewWindow, project_id: String, path: String) -> Result<String, String> {
    controller(&window)?;
    let session = state.inner().0.try_lock().map_err(|_| "Operazione in corso")?;
    let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
    if opened.project().id != project_id { return Err("Progetto immagine non più aperto".into()); }
    opened.image_source(&path)
}

async fn preview_media_response<F>(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    project_id: String,
    mismatch_error: &'static str,
    load: F,
) -> Result<tauri::ipc::Response, String>
where
    F: FnOnce(OpenProject) -> Result<Vec<u8>, String> + Send + 'static,
{
    controller(&window)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let opened = {
            let session = state.0.lock().map_err(|e| e.to_string())?;
            let opened = session.opened.as_ref().ok_or("Aprire un progetto")?;
            if opened.project().id != project_id {
                return Err(mismatch_error.into());
            }
            opened.clone()
        };
        load(opened)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn project_preview_image(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    project_id: String,
    path: String,
    edit: Option<runbook_publisher::ImageEdit>,
) -> Result<tauri::ipc::Response, String> {
    preview_media_response(
        app,
        window,
        project_id,
        "Progetto immagine non più aperto",
        move |opened| opened.preview_image(&path, edit.as_ref()),
    )
    .await
}

#[tauri::command]
pub async fn project_preview_video(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    project_id: String,
    block: runbook_publisher::Block,
) -> Result<tauri::ipc::Response, String> {
    preview_media_response(
        app,
        window,
        project_id,
        "Progetto video non più aperto",
        move |opened| opened.preview_video(&block),
    )
    .await
}

#[tauri::command]
pub async fn preview_project(app: tauri::AppHandle, window: tauri::WebviewWindow, project: Project) -> Result<String, String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let opened = {
            let session = state.0.lock().map_err(|e| e.to_string())?;
            session.opened.as_ref().ok_or("Aprire un progetto")?.clone()
        };
        opened.preview(&project)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_project_dirty(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    dirty: bool,
    sequence: u64,
) -> Result<(), String> {
    controller(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Projects>();
        let mut session = state.0.lock().map_err(|e| e.to_string())?;
        if sequence > session.close_sequence {
            session.close_sequence = sequence;
            session.dirty = dirty;
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

pub fn protect_close(state: &Projects) -> bool {
    state
        .0
        .try_lock()
        .map(|session| session.dirty)
        .unwrap_or(true)
}

fn archive_preference(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("ultimo-archivio.txt"))
}

fn remember_archive(preference: &std::path::Path, root: &std::path::Path) -> Result<(), String> {
    use std::io::Write;
    let parent = preference.parent().ok_or("Percorso preferenze non valido")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    file.write_all(root.to_str().ok_or("Percorso archivio non valido")?.as_bytes()).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(preference).map_err(|e| e.to_string())?;
    Ok(())
}

fn restore_archive(preference: &std::path::Path) -> Result<Option<Archive>, String> {
    let root = match std::fs::read_to_string(preference) {
        Ok(root) => root,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Ultimo archivio non disponibile: {error}")),
    };
    Archive::open(std::path::Path::new(&root)).map(Some)
        .map_err(|error| format!("Ultimo archivio non disponibile: {error}"))
}

#[cfg(test)]
mod startup_tests {
    use super::*;

    #[test]
    fn remembers_last_archive_without_reopening_a_project() {
        let data = tempfile::tempdir().unwrap();
        let first = tempfile::tempdir().unwrap();
        let last = tempfile::tempdir().unwrap();
        let preference = data.path().join("settings/ultimo-archivio.txt");
        assert!(restore_archive(&preference).unwrap().is_none());
        remember_archive(&preference, first.path()).unwrap();
        remember_archive(&preference, last.path()).unwrap();
        let restored = restore_archive(&preference).unwrap().unwrap();
        assert_eq!(restored.root(), Archive::open(last.path()).unwrap().root());
        assert!(restored.list().unwrap().is_empty());
        drop(last);
        assert!(restore_archive(&preference).is_err());
    }
}

#[cfg(windows)]
fn pick_folder() -> Result<Option<std::path::PathBuf>, String> {
    use windows_sys::Win32::{System::Com::*, UI::Shell::*};
    unsafe {
        let hr = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
        if hr < 0 {
            return Err(format!("Impossibile aprire la scelta cartella: {hr}"));
        }
        let title: Vec<u16> = "Scegli la cartella dell’archivio RunbookStudio\0"
            .encode_utf16()
            .collect();
        let mut display = [0u16; 260];
        let mut info: BROWSEINFOW = std::mem::zeroed();
        info.lpszTitle = title.as_ptr();
        info.pszDisplayName = display.as_mut_ptr();
        info.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_EDITBOX;
        let pidl = SHBrowseForFolderW(&info);
        let result = if pidl.is_null() {
            Ok(None)
        } else {
            let mut path = [0u16; 32768];
            let ok = SHGetPathFromIDListEx(pidl, path.as_mut_ptr(), path.len() as u32, 0);
            let result = if ok == 0 {
                Err("Cartella non disponibile sul filesystem locale".into())
            } else {
                use std::os::windows::ffi::OsStringExt;
                let end = path.iter().position(|c| *c == 0).unwrap_or(path.len());
                Ok(Some(std::ffi::OsString::from_wide(&path[..end]).into()))
            };
            CoTaskMemFree(pidl.cast());
            result
        };
        CoUninitialize();
        result
    }
}
#[cfg(not(windows))]
fn pick_folder() -> Result<Option<std::path::PathBuf>, String> {
    Err("Scelta cartella disponibile nell’app Windows".into())
}
