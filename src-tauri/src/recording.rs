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
        .map(|session| session.recorder.needs_finalization())
        .unwrap_or(true)
}

pub(super) fn needs_finalization(session: &Session) -> bool {
    session.recorder.needs_finalization()
}

fn view(session: &Session) -> Status {
    let status = session.recorder.status();
    let error = session.failure.clone().or(status.error);
    Status {
        phase: if error.is_some() { "failed" } else { match status.state {
            RecordingState::Idle => "idle", RecordingState::Recording => "recording",
            RecordingState::Paused => "paused", RecordingState::Completed => "finished",
            RecordingState::Failed => "failed",
        } },
        elapsed_ms: session.completed_duration.unwrap_or(status.elapsed_ms),
        path: session.output.as_ref().map(|path| path.display().to_string()),
        error: error.map(|error| format!("{error}. I dati disponibili restano nella cartella indicata; un file incompleto non è una registrazione riuscita.")),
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
        .lock()
        .map_err(|e| e.to_string())?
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

fn close_monitor_numbers(app: &tauri::AppHandle) -> Result<(), String> {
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
    if session.recorder.needs_finalization() { return Err("Terminare la registrazione prima di identificare i monitor".into()); }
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
        if session.recorder.needs_finalization() { return Err("Prima usare «Termina e salva» sulla registrazione precedente, anche se non riuscita. I dati di recupero restano conservati.".into()); }
        let monitor = session.recorder.monitors()?.into_iter().find(|monitor| monitor.id == id).ok_or("Monitor non disponibile")?;
        let desktop = window.available_monitors().map_err(|e| e.to_string())?;
        let scale = desktop.iter().find(|display| display.position().x == monitor.x && display.position().y == monitor.y
            && display.size().width == monitor.width && display.size().height == monitor.height)
            .ok_or("Configurazione monitor cambiata; riaprire l’app")?.scale_factor();
        let directory = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("registrazioni");
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let folder = tempfile::Builder::new().prefix("sessione-").tempdir_in(directory).map_err(|e| e.to_string())?.keep();
        let output = folder.join("registrazione.mp4");
        close_monitor_numbers(&app)?;
        crate::overlay::open_recording_overlay(&app, tauri::PhysicalPosition::new(monitor.x, monitor.y), tauri::PhysicalSize::new(monitor.width, monitor.height), scale)?;
        let result = (|| {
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
    let result = view(&session);
    // Keep restoration serialized with start: a stale terminal poll must not close a new toolbar.
    if matches!(result.phase, "failed" | "finished") {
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
) -> Result<(), String> {
    controller(&window)?;
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.lock().map_err(|e| e.to_string())?;
        let result = session.recorder.stop().and_then(|()| {
            let info = runbook_recorder::inspect(
                session
                    .output
                    .as_deref()
                    .ok_or("File registrazione mancante")?,
            )?;
            session.completed_duration = Some(info.duration_ms);
            session.failure = None;
            Ok(())
        });
        if let Err(error) = &result {
            session.failure = Some(error.clone());
        }
        let restoration = restore(&app);
        result.and(restoration)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn trim_recording(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Recording>,
    start_ms: u64,
    end_ms: u64,
) -> Result<(), String> {
    controller(&window)?;
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.lock().map_err(|e| e.to_string())?;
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
