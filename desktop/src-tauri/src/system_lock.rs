//! Locks the chat together with Windows: with Win+L, or when Windows locks itself.

use std::sync::OnceLock;

use tauri::{AppHandle, Emitter, Manager};
use tracing::{info, warn};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK};

use crate::state::AppState;
use crate::window::LOCK_EVENT;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Have Windows tell the main window when it is locked. Must be called on the
/// main thread, which owns the window.
pub fn watch(app: &AppHandle) {
    let Some(Ok(hwnd)) = app.get_webview_window("main").map(|w| w.hwnd()) else { return };
    let _ = APP.set(app.clone());
    // SAFETY: the window belongs to this thread and lives as long as the app.
    let listening = unsafe {
        SetWindowSubclass(hwnd.0, Some(on_message), 1, 0) != 0
            && WTSRegisterSessionNotification(hwnd.0, NOTIFY_FOR_THIS_SESSION) != 0
    };
    if !listening {
        warn!("the chat cannot be locked with Windows: {}", std::io::Error::last_os_error());
    }
}

/// Sees the messages of the window first and passes every one of them on.
unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if message == WM_WTSSESSION_CHANGE && wparam == WTS_SESSION_LOCK as WPARAM {
        if let Some(app) = APP.get() {
            if app.state::<AppState>().device_settings().lock_with_system {
                info!("Windows was locked; locking the chat");
                let _ = app.emit(LOCK_EVENT, ());
            }
        }
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}
