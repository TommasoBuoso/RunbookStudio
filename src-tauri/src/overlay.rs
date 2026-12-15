use runbook_recorder::Area;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const OVERLAY: &str = "annotation-overlay";
const TOOLBAR: &str = "recording-toolbar";
const TOOLBAR_LOGICAL_WIDTH: f64 = 740.0;
const TOOLBAR_LOGICAL_HEIGHT: f64 = 160.0;
static OVERLAY_READY: (std::sync::Mutex<bool>, std::sync::Condvar) =
    (std::sync::Mutex::new(false), std::sync::Condvar::new());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OverlayLayout {
    pub overlay_position: PhysicalPosition<i32>,
    pub overlay_size: PhysicalSize<u32>,
    pub toolbar_position: PhysicalPosition<i32>,
    pub toolbar_size: PhysicalSize<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LiveAnnotationTool {
    Select,
    Arrow,
    Rectangle,
    Text,
    Badge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LiveAnnotationCommand {
    Undo,
    Redo,
    Clear,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum LiveAnnotationAction {
    Tool(LiveAnnotationTool),
    Command(LiveAnnotationCommand),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationOverlayState {
    pub tool: LiveAnnotationTool,
    pub can_undo: bool,
    pub can_redo: bool,
    pub has_annotations: bool,
}

pub fn compute_overlay_layout(
    monitor_position: PhysicalPosition<i32>,
    monitor_size: PhysicalSize<u32>,
    area: Option<Area>,
    scale: f64,
) -> Result<OverlayLayout, String> {
    if monitor_size.width == 0
        || monitor_size.height == 0
        || !scale.is_finite()
        || scale <= 0.0
    {
        return Err("Geometria monitor non valida".into());
    }
    let (overlay_position, overlay_size) = match area {
        Some(roi) => {
            if roi.width == 0
                || roi.height == 0
                || roi.x.checked_add(roi.width).is_none_or(|end| end > monitor_size.width)
                || roi.y.checked_add(roi.height).is_none_or(|end| end > monitor_size.height)
            {
                return Err("Area di registrazione non valida per il monitor selezionato".into());
            }
            let ox = i32::try_from(roi.x)
                .ok()
                .and_then(|dx| monitor_position.x.checked_add(dx))
                .ok_or("Coordinate area fuori intervallo")?;
            let oy = i32::try_from(roi.y)
                .ok()
                .and_then(|dy| monitor_position.y.checked_add(dy))
                .ok_or("Coordinate area fuori intervallo")?;
            (
                PhysicalPosition::new(ox, oy),
                PhysicalSize::new(roi.width, roi.height),
            )
        }
        None => (monitor_position, monitor_size),
    };
    let toolbar_width = ((TOOLBAR_LOGICAL_WIDTH * scale).round() as u32).min(monitor_size.width);
    let toolbar_height = ((TOOLBAR_LOGICAL_HEIGHT * scale).round() as u32).min(monitor_size.height);
    Ok(OverlayLayout {
        overlay_position,
        overlay_size,
        toolbar_position: monitor_position,
        toolbar_size: PhysicalSize::new(toolbar_width.max(1), toolbar_height.max(1)),
    })
}

#[cfg(windows)]
mod focus {
    use std::sync::{
        atomic::{AtomicPtr, Ordering},
        OnceLock,
    };
    use windows_sys::Win32::{
        Foundation::HWND,
        System::Threading::GetCurrentProcessId,
        UI::{
            Accessibility::{SetWinEventHook, HWINEVENTHOOK},
            WindowsAndMessaging::{
                GetForegroundWindow, GetWindowThreadProcessId, IsWindow, SetForegroundWindow,
                EVENT_SYSTEM_FOREGROUND, WINEVENT_OUTOFCONTEXT,
            },
        },
    };

    static LAST_EXTERNAL: AtomicPtr<std::ffi::c_void> = AtomicPtr::new(std::ptr::null_mut());
    static INSTALLED: OnceLock<Result<(), String>> = OnceLock::new();

    fn is_external(hwnd: HWND) -> bool {
        let mut pid = 0;
        unsafe {
            !hwnd.is_null()
                && IsWindow(hwnd) != 0
                && GetWindowThreadProcessId(hwnd, &mut pid) != 0
                && pid != 0
                && pid != GetCurrentProcessId()
        }
    }

    fn remember(hwnd: HWND) {
        if is_external(hwnd) {
            LAST_EXTERNAL.store(hwnd, Ordering::SeqCst);
        }
    }

    unsafe extern "system" fn foreground_changed(
        _: HWINEVENTHOOK,
        _: u32,
        hwnd: HWND,
        _: i32,
        _: i32,
        _: u32,
        _: u32,
    ) {
        remember(hwnd);
    }

    pub fn remember_foreground() {
        remember(unsafe { GetForegroundWindow() });
    }

    pub fn install() -> Result<(), String> {
        INSTALLED
            .get_or_init(|| {
                remember_foreground();
                let hook = unsafe {
                    SetWinEventHook(
                        EVENT_SYSTEM_FOREGROUND,
                        EVENT_SYSTEM_FOREGROUND,
                        std::ptr::null_mut(),
                        Some(foreground_changed),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT,
                    )
                };
                if hook.is_null() {
                    return Err(format!(
                        "Tracciamento focus non disponibile: {}. Registrazione bloccata.",
                        std::io::Error::last_os_error()
                    ));
                }
                remember(unsafe { GetForegroundWindow() });
                Ok(())
            })
            .clone()
    }

    pub fn target() -> Result<HWND, String> {
        INSTALLED
            .get()
            .ok_or("Tracciamento focus non inizializzato; registrazione bloccata.")?
            .as_ref()
            .map_err(Clone::clone)?;
        let hwnd = LAST_EXTERNAL.load(Ordering::SeqCst);
        if !is_external(hwnd) {
            return Err(
                "Applicazione esterna non disponibile; attivarla prima di registrare.".into(),
            );
        }
        Ok(hwnd)
    }

    pub fn restore() -> Result<(), String> {
        let hwnd = target()?;
        if unsafe { SetForegroundWindow(hwnd) } == 0 {
            return Err(
                "Windows non ha consentito il ripristino del focus all'applicazione esterna."
                    .into(),
            );
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn rejects_invalid_and_own_process_focus_targets() {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, IsWindow, HWND_MESSAGE,
            };
            assert!(!super::is_external(std::ptr::null_mut()));
            assert!(!super::is_external(usize::MAX as _));
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let hwnd = unsafe {
                CreateWindowExW(
                    0,
                    class.as_ptr(),
                    std::ptr::null(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                )
            };
            assert!(!hwnd.is_null(), "{}", std::io::Error::last_os_error());
            assert_ne!(unsafe { IsWindow(hwnd) }, 0);
            let external = super::is_external(hwnd);
            assert_ne!(unsafe { DestroyWindow(hwnd) }, 0);
            assert!(!external);
            assert!(!super::is_external(hwnd));
        }
    }
}

pub fn remember_foreground_application() {
    #[cfg(windows)]
    focus::remember_foreground();
}

pub fn install_focus_tracking() -> Result<(), String> {
    #[cfg(windows)]
    {
        focus::install()
    }
    #[cfg(not(windows))]
    {
        Err("Tracciamento focus disponibile soltanto su Windows.".into())
    }
}

#[tauri::command]
pub fn annotation_overlay_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != OVERLAY {
        return Err("Finestra annotazioni non valida".into());
    }
    *OVERLAY_READY.0.lock().map_err(|e| e.to_string())? = true;
    OVERLAY_READY.1.notify_all();
    Ok(())
}

pub fn wait_overlay_ready() -> Result<(), String> {
    let ready = OVERLAY_READY.0.lock().map_err(|e| e.to_string())?;
    let (ready, _) = OVERLAY_READY
        .1
        .wait_timeout_while(ready, std::time::Duration::from_secs(10), |ready| !*ready)
        .map_err(|e| e.to_string())?;
    if *ready {
        Ok(())
    } else {
        Err("Overlay non pronto; registrazione bloccata.".into())
    }
}

pub fn ensure_toolbar_excluded(app: &tauri::AppHandle) -> Result<(), String> {
    let toolbar = app
        .get_webview_window(TOOLBAR)
        .ok_or("Barra registrazione non pronta")?;
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindowDisplayAffinity, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE,
        };
        let hwnd = toolbar.hwnd().map_err(|e| e.to_string())?.0 as _;
        let mut affinity = 0;
        unsafe {
            if SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) == 0
                || GetWindowDisplayAffinity(hwnd, &mut affinity) == 0
                || affinity != WDA_EXCLUDEFROMCAPTURE
            {
                let _ = toolbar.hide();
                return Err(format!(
                    "Esclusione barra non verificata: {}. Registrazione bloccata.",
                    std::io::Error::last_os_error()
                ));
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = toolbar.hide();
        Err("Esclusione barra disponibile soltanto su Windows; registrazione bloccata.".into())
    }
}

pub fn open_recording_overlay(
    app: &tauri::AppHandle,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    area: Option<Area>,
    scale: f64,
) -> Result<(), String> {
    #[cfg(windows)]
    focus::target()?;
    #[cfg(not(windows))]
    return Err("Registrazione disponibile soltanto su Windows.".into());
    if app.get_webview_window(OVERLAY).is_some() || app.get_webview_window(TOOLBAR).is_some() {
        return Err("Overlay già aperto; terminare la registrazione corrente.".into());
    }
    let layout = compute_overlay_layout(position, size, area, scale)?;
    *OVERLAY_READY.0.lock().map_err(|e| e.to_string())? = false;
    let result = (|| -> Result<(), String> {
        let overlay = WebviewWindowBuilder::new(
            app,
            OVERLAY,
            WebviewUrl::App("index.html?view=overlay".into()),
        )
        .title("Annotazioni registrazione")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
        overlay
            .set_position(layout.overlay_position)
            .map_err(|e| e.to_string())?;
        overlay
            .set_size(layout.overlay_size)
            .map_err(|e| e.to_string())?;
        overlay
            .set_ignore_cursor_events(true)
            .map_err(|e| e.to_string())?;
        let toolbar = WebviewWindowBuilder::new(
            app,
            TOOLBAR,
            WebviewUrl::App("index.html?view=toolbar".into()),
        )
        .title("RunbookStudio · controlli registrazione")
        .inner_size(TOOLBAR_LOGICAL_WIDTH, TOOLBAR_LOGICAL_HEIGHT)
        .always_on_top(true)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
        toolbar
            .set_size(layout.toolbar_size)
            .map_err(|e| e.to_string())?;
        toolbar
            .set_position(layout.toolbar_position)
            .map_err(|e| e.to_string())?;
        ensure_toolbar_excluded(app)?;
        overlay.show().map_err(|e| e.to_string())?;
        toolbar.show().map_err(|e| e.to_string())?;
        toolbar.set_focus().map_err(|e| e.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = close_recording_overlay(app.clone());
    }
    result
}

#[tauri::command]
pub fn set_annotation_input(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    if enabled && !*OVERLAY_READY.0.lock().map_err(|e| e.to_string())? {
        return Err("Overlay in preparazione; riprovare tra un momento.".into());
    }
    let overlay = app
        .get_webview_window(OVERLAY)
        .ok_or("Overlay non disponibile")?;
    overlay
        .set_ignore_cursor_events(!enabled)
        .map_err(|e| e.to_string())?;
    if !enabled {
        #[cfg(windows)]
        let result = focus::restore();
        #[cfg(not(windows))]
        let result = Err("Ripristino focus disponibile soltanto su Windows.".into());
        app.emit("annotation-input", false)
            .map_err(|e| e.to_string())?;
        return result;
    }
    if enabled {
        if let Err(error) = overlay.set_focus() {
            let _ = overlay.set_ignore_cursor_events(true);
            let _ = app.emit("annotation-input", false);
            return Err(error.to_string());
        }
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            };
            let toolbar = app
                .get_webview_window(TOOLBAR)
                .ok_or("Barra non disponibile")?;
            let hwnd = toolbar.hwnd().map_err(|e| e.to_string())?.0 as _;
            if unsafe {
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                )
            } == 0
            {
                let _ = overlay.set_ignore_cursor_events(true);
                let _ = app.emit("annotation-input", false);
                return Err(std::io::Error::last_os_error().to_string());
            }
        }
    }
    app.emit("annotation-input", enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn annotation_action(
    app: tauri::AppHandle,
    action: LiveAnnotationAction,
) -> Result<(), String> {
    if !*OVERLAY_READY.0.lock().map_err(|e| e.to_string())? {
        return Err("Overlay in preparazione; riprovare tra un momento.".into());
    }
    app.get_webview_window(OVERLAY)
        .ok_or("Overlay non disponibile")?
        .emit("annotation-action", action)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn annotation_state_sync(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: AnnotationOverlayState,
) -> Result<(), String> {
    if window.label() != OVERLAY {
        return Err("Finestra annotazioni non valida".into());
    }
    if let Some(toolbar) = app.get_webview_window(TOOLBAR) {
        toolbar
            .emit("annotation-state", state)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn close_recording_overlay(app: tauri::AppHandle) -> Result<(), String> {
    let mut errors = Vec::new();
    for label in [OVERLAY, TOOLBAR] {
        if let Some(window) = app.get_webview_window(label) {
            if let Err(error) = window.destroy() {
                errors.push(error.to_string());
            }
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("; "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use runbook_recorder::Area;

    #[test]
    fn full_monitor_layout_matches_monitor_and_clamps_toolbar_to_monitor() {
        let layout = compute_overlay_layout(
            PhysicalPosition::new(1920, 0),
            PhysicalSize::new(1920, 1080),
            None,
            1.25,
        )
        .expect("valid full monitor layout");
        assert_eq!(layout.overlay_position, PhysicalPosition::new(1920, 0));
        assert_eq!(layout.overlay_size, PhysicalSize::new(1920, 1080));
        assert_eq!(layout.toolbar_position, PhysicalPosition::new(1920, 0));
        assert_eq!(
            layout.toolbar_size,
            PhysicalSize::new(
                (TOOLBAR_LOGICAL_WIDTH * 1.25).round() as u32,
                (TOOLBAR_LOGICAL_HEIGHT * 1.25).round() as u32,
            )
        );
    }

    #[test]
    fn partial_area_layout_scopes_overlay_to_roi_and_keeps_toolbar_sized_for_monitor() {
        let layout = compute_overlay_layout(
            PhysicalPosition::new(100, 50),
            PhysicalSize::new(1920, 1080),
            Some(Area {
                x: 200,
                y: 150,
                width: 256,
                height: 128,
            }),
            1.5,
        )
        .expect("valid roi layout");
        assert_eq!(layout.overlay_position, PhysicalPosition::new(300, 200));
        assert_eq!(layout.overlay_size, PhysicalSize::new(256, 128));
        assert_eq!(layout.toolbar_position, PhysicalPosition::new(100, 50));
        assert!(layout.toolbar_size.width > 256);
        assert!(layout.toolbar_size.height > 128);
        assert!(layout.toolbar_size.width <= 1920);
        assert!(layout.toolbar_size.height <= 1080);
    }

    #[test]
    fn layout_rejects_invalid_monitor_scale_or_out_of_bounds_roi() {
        assert!(compute_overlay_layout(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(0, 1080),
            None,
            1.0,
        )
        .is_err());
        assert!(compute_overlay_layout(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1080),
            None,
            0.0,
        )
        .is_err());
        assert!(compute_overlay_layout(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1080),
            Some(Area {
                x: 1800,
                y: 0,
                width: 200,
                height: 100,
            }),
            1.0,
        )
        .is_err());
        assert!(compute_overlay_layout(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1080),
            Some(Area {
                x: 10,
                y: 10,
                width: 0,
                height: 100,
            }),
            1.0,
        )
        .is_err());
    }

    #[test]
    fn deserializes_live_annotation_actions_and_tools_with_exact_wire_names() {
        use serde::de::IntoDeserializer;

        let parse_action = |raw: &str| {
            LiveAnnotationAction::deserialize(IntoDeserializer::<serde::de::value::Error>::into_deserializer(raw))
        };
        let parse_tool = |raw: &str| {
            LiveAnnotationTool::deserialize(IntoDeserializer::<serde::de::value::Error>::into_deserializer(raw))
        };

        for (raw, expected) in [
            ("select", LiveAnnotationTool::Select),
            ("arrow", LiveAnnotationTool::Arrow),
            ("rectangle", LiveAnnotationTool::Rectangle),
            ("text", LiveAnnotationTool::Text),
            ("badge", LiveAnnotationTool::Badge),
        ] {
            assert_eq!(parse_tool(raw).expect(raw), expected);
            assert_eq!(parse_action(raw).expect(raw), LiveAnnotationAction::Tool(expected));
        }
        for (raw, expected) in [
            ("undo", LiveAnnotationCommand::Undo),
            ("redo", LiveAnnotationCommand::Redo),
            ("clear", LiveAnnotationCommand::Clear),
        ] {
            assert_eq!(parse_action(raw).expect(raw), LiveAnnotationAction::Command(expected));
            assert!(parse_tool(raw).is_err(), "{raw}");
        }
        for invalid in ["delete", "", "crop", "mask", "unknown", "Select", "UNDO"] {
            assert!(parse_action(invalid).is_err(), "{invalid}");
            assert!(parse_tool(invalid).is_err(), "{invalid}");
        }
    }
}
