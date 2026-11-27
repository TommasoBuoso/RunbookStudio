use std::io::Write;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum StartupFailure {
    MissingWebView2,
    Runtime(String),
}

pub(crate) fn check_webview2_version<E>(version: Result<String, E>) -> Result<(), StartupFailure> {
    if matches!(version, Ok(value) if !value.trim().is_empty()) {
        Ok(())
    } else {
        Err(StartupFailure::MissingWebView2)
    }
}

pub(crate) fn fail_startup(failure: StartupFailure) -> ! {
    let mut stderr = std::io::stderr();
    report_fatal_with(&failure, &mut stderr, show_native_error_dialog);
    std::process::exit(1);
}

#[cfg(windows)]
fn show_native_error_dialog(title: &str, message: &str) {
    let message: Vec<u16> = message
        .replace('\0', " ")
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let title: Vec<u16> = title
        .replace('\0', " ")
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    // Native dialog works even when no webview or console window is available.
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            title.as_ptr(),
            windows_sys::Win32::UI::WindowsAndMessaging::MB_OK
                | windows_sys::Win32::UI::WindowsAndMessaging::MB_ICONERROR,
        );
    }
}

#[cfg(not(windows))]
fn show_native_error_dialog(_title: &str, _message: &str) {}

pub(crate) fn report_fatal_with<W, D>(
    failure: &StartupFailure,
    stderr: &mut W,
    show_dialog: D,
) where
    W: Write,
    D: FnOnce(&str, &str),
{
    let (title, message) = match failure {
        StartupFailure::MissingWebView2 => (
            "RunbookStudio — prerequisito mancante",
            "WebView2 Runtime non disponibile. RunbookStudio richiede Microsoft Edge WebView2 Runtime esistente su Windows 11 x64. Contattare il responsabile IT per abilitarlo. Nessuna installazione automatica è stata eseguita.".to_owned(),
        ),
        StartupFailure::Runtime(detail) => (
            "RunbookStudio — errore di avvio",
            format!("Impossibile avviare RunbookStudio.\n\nDettaglio: {detail}"),
        ),
    };
    let _ = writeln!(stderr, "{title}: {message}");
    show_dialog(title, &message);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_webview2_reports_to_stderr_and_native_dialog() {
        let mut stderr = Vec::new();
        let mut dialog = None;

        report_fatal_with(&StartupFailure::MissingWebView2, &mut stderr, |title, message| {
            dialog = Some((title.to_owned(), message.to_owned()));
        });

        let (title, message) = dialog.expect("native dialog should be invoked");
        assert!(!title.trim().is_empty(), "title must not be empty");
        assert!(title.contains("RunbookStudio"), "unexpected title: {title}");
        assert!(
            message.contains("WebView2"),
            "message should explain missing WebView2: {message}"
        );
        assert!(
            message.contains("IT"),
            "message should guide the user to contact IT: {message}"
        );

        let stderr_text = String::from_utf8(stderr).expect("stderr should be valid UTF-8");
        assert!(
            stderr_text.contains("WebView2"),
            "stderr should include diagnostic detail: {stderr_text}"
        );
    }

    #[test]
    fn runtime_startup_error_includes_detail_in_stderr_and_native_dialog() {
        let mut stderr = Vec::new();
        let mut dialog = None;
        let detail = "inizializzazione finestra fallita (0x80070005)";

        report_fatal_with(
            &StartupFailure::Runtime(detail.to_owned()),
            &mut stderr,
            |title, message| {
                dialog = Some((title.to_owned(), message.to_owned()));
            },
        );

        let (title, message) = dialog.expect("native dialog should be invoked");
        assert!(!title.trim().is_empty(), "title must not be empty");
        assert!(title.contains("RunbookStudio"), "unexpected title: {title}");
        assert!(
            message.contains("RunbookStudio"),
            "message should name the application: {message}"
        );
        assert!(
            message.contains(detail),
            "message should include the error detail: {message}"
        );

        let stderr_text = String::from_utf8(stderr).expect("stderr should be valid UTF-8");
        assert!(
            stderr_text.contains(detail),
            "stderr should include the error detail: {stderr_text}"
        );
    }

    #[test]
    fn webview2_check_requires_non_empty_version() {
        assert_eq!(
            check_webview2_version::<&str>(Ok("130.0.2849.68".to_owned())),
            Ok(())
        );
        assert_eq!(
            check_webview2_version::<&str>(Ok(String::new())),
            Err(StartupFailure::MissingWebView2)
        );
        assert_eq!(
            check_webview2_version::<&str>(Ok("   ".to_owned())),
            Err(StartupFailure::MissingWebView2)
        );
        assert_eq!(
            check_webview2_version(Err("missing runtime")),
            Err(StartupFailure::MissingWebView2)
        );
    }
}
