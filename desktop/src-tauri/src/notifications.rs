//! Desktop notifications.
//!
//! They only say that there is a new message, never who wrote it or what it says.

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use tracing::warn;

/// Announce a new message. Failures are logged and swallowed: a notification must
/// never break message handling.
pub fn new_message(app: &AppHandle) {
    let notification = app.notification().builder().title("TerminalChat").body("New message");
    if let Err(e) = notification.show() {
        warn!("failed to show desktop notification: {e}");
    }
}
