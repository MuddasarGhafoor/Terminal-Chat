//! Desktop notifications.
//!
//! They only say that there is a new message, never who wrote it or what it says.
//! A click on one brings the window to the front.

use tauri::AppHandle;
use tracing::warn;

const TITLE: &str = "TerminalChat";
const TEXT: &str = "New message";

/// Announce a new message. Failures are logged and swallowed: a notification must
/// never break message handling.
#[cfg(windows)]
pub fn new_message(app: &AppHandle) {
    use tauri_winrt_notification::Toast;

    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Windows shows notifications only for apps in the start menu. A build that
        // was not installed borrows the entry of PowerShell.
        let installed = !std::env::current_exe().is_ok_and(|exe| {
            exe.parent().is_some_and(|dir| dir.ends_with("target/debug") || dir.ends_with("target/release"))
        });
        let app_id = if installed { &app.config().identifier } else { Toast::POWERSHELL_APP_ID };
        let window_of = app.clone();
        let toast = Toast::new(app_id).title(TITLE).text1(TEXT).sound(None).on_activated(move |_| {
            crate::window::show(&window_of);
            Ok(())
        });
        if let Err(e) = toast.show() {
            warn!("failed to show desktop notification: {e}");
        }
    });
}

#[cfg(not(windows))]
pub fn new_message(app: &AppHandle) {
    use tauri_plugin_notification::NotificationExt;

    if let Err(e) = app.notification().builder().title(TITLE).body(TEXT).show() {
        warn!("failed to show desktop notification: {e}");
    }
}
