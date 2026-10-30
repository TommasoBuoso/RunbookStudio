use runbook_recorder::Area;
use std::sync::{Arc, Mutex};
use tauri::{Manager, PhysicalPosition, PhysicalSize};

const LABEL: &str = "area-selection";
type SelectionResult = Result<Option<Area>, String>;

pub struct Pending {
    monitor_width: u32,
    monitor_height: u32,
    sender: tauri::async_runtime::Sender<SelectionResult>,
}

pub type AreaSelection = Arc<Mutex<Option<Pending>>>;

fn validate(area: Area, width: u32, height: u32) -> Result<Area, String> {
    if area.width == 0
        || area.height == 0
        || area
            .x
            .checked_add(area.width)
            .map_or(true, |right| right > width)
        || area
            .y
            .checked_add(area.height)
            .map_or(true, |bottom| bottom > height)
    {
        Err("Area fuori dai limiti del monitor".into())
    } else {
        Ok(area)
    }
}

fn restore_main(app: &tauri::AppHandle) -> Result<(), String> {
    let main = app
        .get_webview_window("main")
        .ok_or("Finestra principale non disponibile")?;
    main.show().map_err(|error| error.to_string())?;
    main.set_focus().map_err(|error| error.to_string())
}

fn cleanup(app: &tauri::AppHandle) -> Result<(), String> {
    let mut errors = Vec::new();
    if let Some(selector) = app.get_webview_window(LABEL) {
        if let Err(error) = selector.destroy() {
            errors.push(error.to_string());
        }
    }
    if let Err(error) = restore_main(app) {
        errors.push(error);
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("; "))
    }
}

fn resolve(
    app: &tauri::AppHandle,
    pending: Pending,
    result: SelectionResult,
) -> Result<(), String> {
    let result = match cleanup(app) {
        Ok(()) => result,
        Err(cleanup) => Err(match result {
            Ok(_) => format!("Ripristino interfaccia: {cleanup}"),
            Err(error) => format!("{error}. Ripristino interfaccia: {cleanup}"),
        }),
    };
    let returned = result.clone().map(|_| ());
    pending
        .sender
        .try_send(result)
        .map_err(|_| "Richiesta di selezione non più attiva".to_string())?;
    returned
}

#[tauri::command]
pub async fn select_recording_area(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    recording: tauri::State<'_, crate::recording::Recording>,
    selection: tauri::State<'_, AreaSelection>,
    monitor_id: String,
    screenshot: Option<bool>,
) -> SelectionResult {
    if window.label() != "main" {
        return Err("Selezionare l’area dalla finestra principale".into());
    }
    let monitors = crate::recording::list_monitors(window.clone(), recording.clone()).await?;
    let monitor = monitors
        .into_iter()
        .find(|monitor| monitor.id == monitor_id)
        .ok_or("Monitor non disponibile")?;
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    {
        let mut active = selection.lock().map_err(|error| error.to_string())?;
        if active.is_some() {
            return Err("Selezione area già in corso".into());
        }
        let session = recording.lock().map_err(|error| error.to_string())?;
        if crate::recording::needs_finalization(&session) {
            return Err("Terminare la registrazione prima di selezionare un’area".into());
        }
        *active = Some(Pending {
            monitor_width: monitor.width,
            monitor_height: monitor.height,
            sender,
        });
    }

    let opened = (|| -> Result<(), String> {
        crate::recording::close_monitor_numbers(&app)?;
        let selector = tauri::WebviewWindowBuilder::new(
            &app,
            LABEL,
            tauri::WebviewUrl::App(
                format!(
                    "index.html?view=area-selection&width={}&height={}&screenshot={}",
                    monitor.width, monitor.height, screenshot.unwrap_or(false)
                )
                .into(),
            ),
        )
        .title("Seleziona area")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|error| error.to_string())?;
        selector
            .set_position(PhysicalPosition::new(monitor.x, monitor.y))
            .map_err(|error| error.to_string())?;
        selector
            .set_size(PhysicalSize::new(monitor.width, monitor.height))
            .map_err(|error| error.to_string())?;
        window.hide().map_err(|error| error.to_string())?;
        selector.show().map_err(|error| error.to_string())?;
        selector.set_focus().map_err(|error| error.to_string())
    })();
    if let Err(error) = opened {
        selection
            .lock()
            .map_err(|lock| lock.to_string())?
            .take()
            .ok_or("Stato selezione mancante")?;
        return match cleanup(&app) {
            Ok(()) => Err(error),
            Err(cleanup) => Err(format!("{error}. Ripristino interfaccia: {cleanup}")),
        };
    }

    receiver
        .recv()
        .await
        .ok_or_else(|| "Selezione area interrotta".to_string())?
}

#[tauri::command]
pub fn finish_area_selection(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    selection: tauri::State<'_, AreaSelection>,
    area: Option<Area>,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Completare la selezione dalla finestra di selezione".into());
    }
    let (pending, result) = {
        let mut active = selection.lock().map_err(|error| error.to_string())?;
        let pending = active.as_ref().ok_or("Nessuna selezione area in corso")?;
        let result = area
            .map(|area| validate(area, pending.monitor_width, pending.monitor_height))
            .transpose();
        (active.take().expect("pending checked above"), result)
    };
    resolve(&app, pending, result)
}

pub fn cancel_on_close(app: &tauri::AppHandle, selection: &AreaSelection) {
    let pending = selection.lock().ok().and_then(|mut active| active.take());
    if let Some(pending) = pending {
        if let Err(error) = resolve(app, pending, Ok(None)) {
            eprintln!("Annullamento selezione area: {error}");
        }
    } else if let Err(error) = restore_main(app) {
        eprintln!("Ripristino finestra principale: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn area_must_be_nonempty_and_inside_monitor() {
        assert!(validate(
            Area {
                x: 10,
                y: 20,
                width: 30,
                height: 40
            },
            100,
            100
        )
        .is_ok());
        assert!(validate(
            Area {
                x: 100,
                y: 0,
                width: 1,
                height: 1
            },
            100,
            100
        )
        .is_err());
        assert!(validate(
            Area {
                x: u32::MAX,
                y: 0,
                width: 2,
                height: 1
            },
            u32::MAX,
            100
        )
        .is_err());
        assert!(validate(
            Area {
                x: 0,
                y: 0,
                width: 0,
                height: 1
            },
            100,
            100
        )
        .is_err());
    }
}
