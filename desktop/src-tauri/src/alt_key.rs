//! Keeps the Alt key from freezing the window.
//!
//! Alt alone (or F10) opens the menu bar of a window. This window has none, so
//! Windows would only wait for the next key or click, and the page stands still
//! until then. The window library presses Alt by itself to bring a window to the
//! front, which could leave the app blank right after the start.

use tauri::{AppHandle, Manager};
use tracing::warn;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{SC_KEYMENU, WM_SYSCOMMAND};

/// Must be called on the main thread, which owns the window.
pub fn ignore_alone(app: &AppHandle) {
    let Some(Ok(hwnd)) = app.get_webview_window("main").map(|w| w.hwnd()) else { return };
    // SAFETY: the window belongs to this thread and lives as long as the app.
    if unsafe { SetWindowSubclass(hwnd.0, Some(on_message), 2, 0) } == 0 {
        warn!("the Alt key can freeze the window: {}", std::io::Error::last_os_error());
    }
}

/// Whether this message opens the menu bar. With a letter or the space bar (the
/// menu of the title bar) `lparam` holds that key.
fn opens_menu_bar(message: u32, wparam: WPARAM, lparam: LPARAM) -> bool {
    // Windows uses the lowest four bits itself.
    message == WM_SYSCOMMAND && wparam & 0xFFF0 == SC_KEYMENU as WPARAM && lparam == 0
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if opens_menu_bar(message, wparam, lparam) {
        return 0;
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SC_CLOSE, WM_SYSKEYDOWN};

    #[test]
    fn only_alt_alone_is_ignored() {
        let key_menu = SC_KEYMENU as WPARAM;
        assert!(opens_menu_bar(WM_SYSCOMMAND, key_menu, 0));
        assert!(opens_menu_bar(WM_SYSCOMMAND, key_menu | 3, 0));
        assert!(!opens_menu_bar(WM_SYSCOMMAND, key_menu, ' ' as LPARAM));
        assert!(!opens_menu_bar(WM_SYSCOMMAND, SC_CLOSE as WPARAM, 0));
        assert!(!opens_menu_bar(WM_SYSKEYDOWN, key_menu, 0));
    }
}
