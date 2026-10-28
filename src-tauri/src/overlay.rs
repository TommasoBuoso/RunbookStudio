use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const OVERLAY: &str = "annotation-overlay";
const TOOLBAR: &str = "recording-toolbar";
static OVERLAY_READY: (std::sync::Mutex<bool>, std::sync::Condvar) =
    (std::sync::Mutex::new(false), std::sync::Condvar::new());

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
        // Ignore all our windows, including toolbar activation; retain only an external HWND.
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
                // App-lifetime hook: Windows removes it on process exit. Delivery uses the setup thread's message loop.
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
            // A message-only window tests own-process filtering without UI, focus changes, or capture.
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

/// Call at the start of main, before Tauri creates its configured main window.
pub fn remember_foreground_application() {
    #[cfg(windows)]
    focus::remember_foreground();
}

/// Call in Tauri setup on the main thread (which runs the native message loop).
/// Failure disables recording, not publisher startup.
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

/// Call only from a worker, after opening windows and before starting capture.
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

/// A visible toolbar is allowed only after Windows confirms its exclusion policy.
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
        // Fail closed: neither unsupported Windows nor a failed affinity check may record the toolbar.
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

/// Called by start_recording with the capture backend's selected monitor geometry.
/// Do not infer capture identity from Tauri monitor enumeration order.
pub fn open_recording_overlay(
    app: &tauri::AppHandle,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    scale: f64,
) -> Result<(), String> {
    #[cfg(windows)]
    focus::target()?;
    #[cfg(not(windows))]
    return Err("Registrazione disponibile soltanto su Windows.".into());
    if app.get_webview_window(OVERLAY).is_some() || app.get_webview_window(TOOLBAR).is_some() {
        return Err("Overlay già aperto; terminare la registrazione corrente.".into());
    }
    if size.width == 0 || size.height == 0 || !scale.is_finite() || scale <= 0.0 {
        return Err("Geometria monitor non valida".into());
    }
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
        // Tauri builder dimensions are logical; explicitly place and size in desktop physical pixels.
        overlay.set_position(position).map_err(|e| e.to_string())?;
        overlay.set_size(size).map_err(|e| e.to_string())?;
        overlay
            .set_ignore_cursor_events(true)
            .map_err(|e| e.to_string())?;
        let toolbar = WebviewWindowBuilder::new(
            app,
            TOOLBAR,
            WebviewUrl::App("index.html?view=toolbar".into()),
        )
        .title("RunbookStudio · controlli registrazione")
        .inner_size(740.0, 220.0)
        .always_on_top(true)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
        let width = (740.0 * scale).round() as u32;
        let height = (220.0 * scale).round() as u32;
        toolbar
            .set_size(PhysicalSize::new(
                width.min(size.width),
                height.min(size.height),
            ))
            .map_err(|e| e.to_string())?;
        toolbar.set_position(position).map_err(|e| e.to_string())?;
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
        // End annotation mode even when Windows refuses foreground activation; surface the error.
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
            // Focusing the full-monitor overlay must not put its input surface above the controls.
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
    action: String,
    text: Option<String>,
) -> Result<(), String> {
    if !*OVERLAY_READY.0.lock().map_err(|e| e.to_string())? {
        return Err("Overlay in preparazione; riprovare tra un momento.".into());
    }
    if !matches!(
        action.as_str(),
        "rectangle" | "arrow" | "text" | "delete" | "clear"
    ) {
        return Err("Azione annotazione non valida".into());
    }
    if text
        .as_ref()
        .is_some_and(|value| value.chars().count() > 500)
    {
        return Err("Testo troppo lungo (massimo 500 caratteri)".into());
    }
    app.get_webview_window(OVERLAY)
        .ok_or("Overlay non disponibile")?
        .emit("annotation-action", (action, text))
        .map_err(|e| e.to_string())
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
