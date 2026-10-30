use runbook_recorder::{Area, Recorder, RecordingState, StartOptions};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::Manager;

#[derive(Default)]
pub struct Session {
    recorder: Recorder,
    output: Option<PathBuf>,
    completed_duration: Option<u64>,
    failure: Option<String>,
    link: Option<runbook_publisher::ProjectRecording>,
    associated: Option<runbook_publisher::Project>,
    cancelled: bool,
    encoder_finished: bool,
    receipt_pending: bool,
}

impl Session {
    fn finish(&mut self, cancel: bool, complete: impl FnOnce(&runbook_publisher::ProjectRecording) -> Result<runbook_publisher::Project, String>) -> Result<(), String> {
        if !self.recorder.needs_finalization() && (!self.encoder_finished || self.associated.is_some() || self.cancelled) {
            return Err(self.failure.clone().unwrap_or_else(|| "Nessuna cattura attiva: usare Recupero registrazioni; file conservati".into()));
        }
        let result = (|| {
            if self.recorder.needs_finalization() {
                self.recorder.stop()?;
                self.encoder_finished = true;
                self.receipt_pending = self.link.is_some();
            }
            let info = runbook_recorder::inspect(self.output.as_deref().ok_or("File registrazione mancante")?)?;
            self.completed_duration = Some(info.duration_ms);
            if let Some(link) = &self.link {
                if self.receipt_pending {
                    link.finalized()?;
                    self.receipt_pending = false;
                }
                if !cancel { self.associated = Some(complete(link)?); }
            }
            self.cancelled = cancel;
            Ok(())
        })();
        self.failure = result.as_ref().err().cloned();
        result
    }
}
pub type Recording = Arc<Mutex<Session>>;

#[derive(Serialize)]
pub struct Monitor {
    pub(super) id: String,
    name: String,
    pub(super) x: i32,
    pub(super) y: i32,
    pub(super) width: u32,
    pub(super) height: u32,
    scale_factor: f64,
}

#[derive(Serialize)]
pub struct Status {
    phase: &'static str,
    elapsed_ms: u64,
    path: Option<String>,
    error: Option<String>,
    project: Option<runbook_publisher::Project>,
    linked: bool,
    needs_finalization: bool,
    can_trim: bool,
}

fn controller(window: &tauri::WebviewWindow) -> Result<(), String> {
    if matches!(window.label(), "main" | "recording-toolbar") {
        Ok(())
    } else {
        Err("Operazione disponibile soltanto nei controlli di registrazione".into())
    }
}

pub fn protect_close(state: &Recording) -> bool {
    state
        .try_lock()
        .map(|session| needs_finalization(&session))
        .unwrap_or(true)
}

pub(super) fn needs_finalization(session: &Session) -> bool {
    session.recorder.needs_finalization() || session.receipt_pending
}

pub(super) fn capture_image(session: &mut Session, monitor_id: usize, area: Option<Area>) -> Result<Vec<u8>, String> {
    session.recorder.capture_image(monitor_id, area)
}

pub(super) fn recovered(session: &mut Session, link: &runbook_publisher::ProjectRecording, project: &runbook_publisher::Project) {
    if session.link.as_ref().is_some_and(|current| current.directory() == link.directory()) {
        session.associated = Some(project.clone());
        session.cancelled = false;
        session.failure = None;
    }
}

fn view(session: &Session) -> Status {
    let status = session.recorder.status();
    let error = session.failure.clone().or(status.error).or_else(|| {
        (status.state == RecordingState::Completed && session.link.is_some() && session.associated.is_none() && !session.cancelled)
            .then(|| "Associazione non completata: usare Recupero registrazioni".into())
    });
    Status {
        phase: if error.is_some() { "failed" } else if session.cancelled { "cancelled" } else { match status.state {
            RecordingState::Idle => "idle", RecordingState::Recording => "recording",
            RecordingState::Paused => "paused", RecordingState::Completed => "finished",
            RecordingState::Failed => "failed",
        } },
        elapsed_ms: session.completed_duration.unwrap_or(status.elapsed_ms),
        path: session.output.as_ref().map(|path| path.display().to_string()),
        error: error.map(|error| format!("{error}. I dati disponibili restano nella cartella indicata; un file incompleto non è una registrazione riuscita.")),
        project: session.associated.clone(),
        linked: session.link.is_some(),
        needs_finalization: needs_finalization(session),
        can_trim: session.encoder_finished && !session.receipt_pending && session.associated.is_none() && !session.cancelled,
    }
}

fn restore(app: &tauri::AppHandle) -> Result<(), String> {
    let overlay = crate::overlay::close_recording_overlay(app.clone());
    if let Some(main) = app.get_webview_window("main") {
        main.show().map_err(|e| e.to_string())?;
    }
    overlay
}

#[tauri::command]
pub async fn list_monitors(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
) -> Result<Vec<Monitor>, String> {
    controller(&window)?;
    let desktop = window.available_monitors().map_err(|e| e.to_string())?;
    state
        .try_lock()
        .map_err(|_| "Operazione in corso".to_string())?
        .recorder
        .monitors()?
        .into_iter()
        .map(|monitor| {
            let display = desktop
                .iter()
                .find(|display| {
                    display.position().x == monitor.x
                        && display.position().y == monitor.y
                        && display.size().width == monitor.width
                        && display.size().height == monitor.height
                })
                .ok_or(
                    "Configurazione monitor cambiata o geometria DPI incoerente; riaprire l’app",
                )?;
            Ok(Monitor {
                id: monitor.id.to_string(),
                name: monitor.name,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                scale_factor: display.scale_factor(),
            })
        })
        .collect()
}

pub(super) fn close_monitor_numbers(app: &tauri::AppHandle) -> Result<(), String> {
    let mut errors = Vec::new();
    for (label, window) in app.webview_windows() {
        if label.starts_with("monitor-number-") {
            if let Err(error) = window.destroy() {
                errors.push(error.to_string());
            }
        }
    }
    if errors.is_empty() { Ok(()) } else { Err(errors.join("; ")) }
}

fn number_position(monitor: &Monitor) -> tauri::PhysicalPosition<i32> {
    let side = (160.0 * monitor.scale_factor).round() as i32;
    tauri::PhysicalPosition::new(
        monitor.x + (monitor.width as i32 - side) / 2,
        monitor.y + (monitor.height as i32 - side) / 2,
    )
}

#[tauri::command]
pub async fn identify_monitors(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
    visible: bool,
    monitor_ids: Vec<String>,
) -> Result<(), String> {
    controller(&window)?;
    if window.label() != "main" { return Err("Identificare i monitor dalla finestra principale".into()); }
    close_monitor_numbers(&app)?;
    if !visible { return Ok(()); }
    let monitors = list_monitors(window, state.clone()).await?;
    if monitors.iter().map(|monitor| &monitor.id).ne(monitor_ids.iter()) {
        return Err("Configurazione monitor cambiata; riaprire l’app".into());
    }
    let session = state.lock().map_err(|e| e.to_string())?;
    if needs_finalization(&session) { return Err("Terminare la registrazione prima di identificare i monitor".into()); }
    let result = (|| -> Result<(), String> {
        for (index, monitor) in monitors.iter().enumerate() {
            let number = index + 1;
            let badge = tauri::WebviewWindowBuilder::new(
                &app,
                format!("monitor-number-{number}"),
                tauri::WebviewUrl::App(format!("index.html?view=monitor-number&number={number}").into()),
            )
            .title(format!("Monitor {number}"))
            .inner_size(160.0, 160.0)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .build().map_err(|e| e.to_string())?;
            badge.set_size(tauri::PhysicalSize::new(
                (160.0 * monitor.scale_factor).round() as u32,
                (160.0 * monitor.scale_factor).round() as u32,
            )).map_err(|e| e.to_string())?;
            badge.set_position(number_position(monitor)).map_err(|e| e.to_string())?;
            badge.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
            badge.show().map_err(|e| e.to_string())?;
        }
        Ok(())
    })();
    if let Err(error) = result {
        return Err(match close_monitor_numbers(&app) {
            Ok(()) => error,
            Err(cleanup) => format!("{error}. Rimozione numeri: {cleanup}"),
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_waits_for_the_recording_operation_to_release_its_finalization_guard() {
        let state = Recording::default();
        assert!(!protect_close(&state));
        let operation = state.lock().unwrap();
        assert!(protect_close(&state));
        drop(operation);
        assert!(!protect_close(&state));
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires unlocked desktop; records only an interior ROI of its own opaque window, no microphone"]
    fn native_stop_receipt_failure_retries_without_recapture_and_all_guards_agree() {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        struct Window(usize, Option<std::thread::JoinHandle<()>>);
        impl Drop for Window { fn drop(&mut self) {
            unsafe { PostMessageW(self.0 as _, WM_APP, 0, 0); }
            self.1.take().unwrap().join().unwrap();
        } }
        let mut recorder = Recorder::default();
        let monitor = recorder.monitors().unwrap().remove(0);
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        let (x, y) = (monitor.x, monitor.y);
        let thread = std::thread::spawn(move || unsafe {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let hwnd = CreateWindowExW(WS_EX_TOPMOST, class.as_ptr(), class.as_ptr(), WS_POPUP | WS_VISIBLE | 6,
                x + 40, y + 40, 300, 300, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null());
            send.send(hwnd as usize).unwrap();
            let mut message = std::mem::zeroed();
            while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
                if message.message == WM_APP { break; }
                TranslateMessage(&message); DispatchMessageW(&message);
            }
            DestroyWindow(hwnd);
        });
        let window = Window(receive.recv().unwrap(), Some(thread));
        assert_ne!(window.0, 0);
        let root = tempfile::tempdir().unwrap();
        let recordings = tempfile::tempdir().unwrap();
        let archive = runbook_publisher::Archive::open(root.path()).unwrap();
        let project = archive.create().unwrap();
        let link = project.begin_recording(&project.project().steps[0].id, 1, recordings.path()).unwrap();
        let output = link.output();
        eprintln!("controlled window ready; starting native ROI, microphone disabled");
        recorder.start(StartOptions { monitor_id: monitor.id, area: Some(Area { x: 80, y: 80, width: 128, height: 128 }), microphone: false }, output.clone()).unwrap();
        eprintln!("native started");
        std::thread::park_timeout(std::time::Duration::from_secs(2));
        recorder.pause().unwrap();
        std::thread::park_timeout(std::time::Duration::from_millis(400));
        recorder.resume().unwrap();
        eprintln!("native pause/resume complete; stopping with obstructed receipt");
        let state = Arc::new(Mutex::new(Session { recorder, output: Some(output.clone()), link: Some(link), ..Session::default() }));
        let receipt = state.lock().unwrap().link.as_ref().unwrap().directory().join("finalizzata");
        std::fs::create_dir(&receipt).unwrap();
        let error = state.lock().unwrap().finish(false, |link| link.complete()).unwrap_err();
        assert!(!error.is_empty());
        eprintln!("native stop returned primary error: {error}");
        let captured = std::fs::read(&output).unwrap();
        let info = runbook_recorder::inspect(&output).unwrap();
        assert!(!info.has_audio);
        assert_eq!((info.width, info.height), (128, 128));
        assert!((1700..2300).contains(&info.duration_ms), "pause must not extend video: {info:?}");
        assert!(protect_close(&state));
        { let s = state.lock().unwrap(); assert!(needs_finalization(&s)); assert!(view(&s).needs_finalization); assert!(s.encoder_finished); }
        std::fs::remove_dir(receipt).unwrap();
        state.lock().unwrap().finish(false, |link| link.complete()).unwrap();
        assert!(state.lock().unwrap().finish(false, |link| link.complete()).is_err());
        assert!(!protect_close(&state));
        let s = state.lock().unwrap();
        assert!(!needs_finalization(&s)); assert!(!view(&s).needs_finalization);
        assert_eq!(view(&s).phase, "finished"); assert!(s.associated.is_some());
        assert_eq!(std::fs::read(output).unwrap(), captured);
        assert_eq!(archive.open_project(&project.project().id).unwrap().project().steps[0].blocks.len(), 2);
    }

    #[test]
    fn monitor_number_is_centered_in_physical_pixels_with_mixed_dpi() {
        for (x, y, scale, expected) in [
            (0, 0, 1.0, (880, 460)),
            (-1920, -1080, 1.5, (-1080, -660)),
            (1920, 0, 2.0, (2720, 380)),
        ] {
            let monitor = Monitor { id: "1".into(), name: String::new(), x, y, width: 1920, height: 1080, scale_factor: scale };
            assert_eq!(number_position(&monitor), tauri::PhysicalPosition::new(expected.0, expected.1));
        }
    }
}

#[tauri::command]
pub async fn start_recording(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
    selection: tauri::State<'_, crate::area_selection::AreaSelection>,
    monitor_id: String,
    area: Option<Area>,
    microphone: bool,
    target: Option<crate::projects::RecordingTarget>,
) -> Result<(), String> {
    controller(&window)?;
    if window.label() != "main" {
        return Err("Avviare dalla finestra principale".into());
    }
    let id = monitor_id
        .parse::<usize>()
        .map_err(|_| "Monitor non valido")?;
    let state = Arc::clone(state.inner());
    let selection = Arc::clone(selection.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let active_selection = selection.lock().map_err(|e| e.to_string())?;
        if active_selection.is_some() { return Err("Completare la selezione area prima di registrare".into()); }
        let mut session = state.lock().map_err(|e| e.to_string())?;
        if needs_finalization(&session) { return Err("Prima usare «Termina e salva» sulla registrazione precedente, anche se non riuscita. I dati di recupero restano conservati.".into()); }
        let monitor = session.recorder.monitors()?.into_iter().find(|monitor| monitor.id == id).ok_or("Monitor non disponibile")?;
        let desktop = window.available_monitors().map_err(|e| e.to_string())?;
        let scale = desktop.iter().find(|display| display.position().x == monitor.x && display.position().y == monitor.y
            && display.size().width == monitor.width && display.size().height == monitor.height)
            .ok_or("Configurazione monitor cambiata; riaprire l’app")?.scale_factor();
        let directory = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("registrazioni");
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let link = target.map(|target| crate::projects::bind_recording(&app, target, &directory)).transpose()?;
        let folder = match &link {
            Some(link) => link.directory().to_path_buf(),
            None => tempfile::Builder::new().prefix("sessione-").tempdir_in(directory).map_err(|e| e.to_string())?.keep(),
        };
        let output = folder.join("registrazione.mp4");
        session.link = link;
        session.associated = None;
        session.cancelled = false;
        session.encoder_finished = false;
        session.receipt_pending = false;
        session.output = Some(output.clone());
        session.completed_duration = None;
        session.failure = None;
        let result = (|| {
            close_monitor_numbers(&app)?;
            crate::overlay::open_recording_overlay(&app, tauri::PhysicalPosition::new(monitor.x, monitor.y), tauri::PhysicalSize::new(monitor.width, monitor.height), scale)?;
            crate::overlay::wait_overlay_ready()?;
            crate::overlay::ensure_toolbar_excluded(&app)?;
            window.hide().map_err(|e| e.to_string())?;
            session.output = Some(output.clone());
            session.completed_duration = None;
            session.failure = None;
            session.recorder.start(StartOptions { monitor_id: id, area, microphone }, output)
        })();
        if let Err(error) = result {
            session.failure = Some(error.clone());
            let restoration = restore(&app);
            return Err(format!("{error}. Dati conservati: {}{}", folder.display(), restoration.err().map(|error| format!(". Ripristino interfaccia: {error}")).unwrap_or_default()));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn recording_status(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
) -> Result<Status, String> {
    controller(&window)?;
    let session = state.lock().map_err(|e| e.to_string())?;
    let mut result = view(&session);
    if window.label() != "main" { result.project = None; }
    // Keep restoration serialized with start: a stale terminal poll must not close a new toolbar.
    if matches!(result.phase, "failed" | "finished" | "cancelled") {
        restore(&app)?;
    }
    Ok(result)
}

#[tauri::command]
pub async fn pause_recording(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
) -> Result<(), String> {
    controller(&window)?;
    state.lock().map_err(|e| e.to_string())?.recorder.pause()
}

#[tauri::command]
pub async fn resume_recording(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
) -> Result<(), String> {
    controller(&window)?;
    state.lock().map_err(|e| e.to_string())?.recorder.resume()
}

#[tauri::command]
pub async fn stop_recording(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
    cancel: Option<bool>,
) -> Result<(), String> {
    controller(&window)?;
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.lock().map_err(|e| e.to_string())?;
        let result = session.finish(cancel == Some(true), |link| Ok(crate::projects::complete_recording(&app, link, None)?.project));
        let restoration = restore(&app);
        match (result, restoration) {
            (Err(error), Err(restore)) => Err(format!("{error}. Ripristino interfaccia: {restore}")),
            (Err(error), _) => Err(error),
            (Ok(()), result) => result,
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn trim_recording(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
    start_ms: u64,
    end_ms: u64,
) -> Result<(), String> {
    controller(&window)?;
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.lock().map_err(|e| e.to_string())?;
        if let Some(link) = &session.link {
            if !session.encoder_finished || session.receipt_pending || session.associated.is_some() || session.cancelled {
                return Err("Completare la finalizzazione; per video già associati usare il taglio nel progetto".into());
            }
            let project = crate::projects::complete_recording(&app, link, Some((start_ms, end_ms)))?.project;
            session.associated = Some(project);
            session.failure = None;
            return Ok(());
        }
        if view(&session).phase != "finished" {
            return Err("Prima completare una registrazione valida".into());
        }
        let input = session
            .output
            .as_ref()
            .ok_or("File registrazione mancante")?;
        let folder = tempfile::Builder::new()
            .prefix("taglio-")
            .tempdir_in(input.parent().ok_or("Cartella mancante")?)
            .map_err(|e| e.to_string())?
            .keep();
        let output = folder.join("taglio.mp4");
        runbook_recorder::trim(input, start_ms, end_ms, &output).map_err(|error| {
            format!(
                "{error}. Originale conservato: {}. Dati del taglio: {}",
                input.display(),
                folder.display()
            )
        })?;
        let info = runbook_recorder::inspect(&output)?;
        session.output = Some(output);
        session.completed_duration = Some(info.duration_ms);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
