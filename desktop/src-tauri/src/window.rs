//! The main window and its tray icon.

use std::sync::atomic::Ordering;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};
use tracing::warn;

use crate::badge;
use crate::state::AppState;
use crate::ws_client;

/// Tells the UI to lock the chat (the window was closed to the tray, the panic key
/// was pressed, or Windows was locked).
pub const LOCK_EVENT: &str = "tc:lock";

/// Given by the startup entry: begin in the tray, without a window.
pub const HIDDEN_ARG: &str = "--hidden";

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Keep the window out of screenshots, recordings and screen sharing, or not.
pub fn apply_capture_setting(app: &AppHandle) {
    let hidden = app.state::<AppState>().device_settings().hide_from_capture;
    if let Some(window) = app.get_webview_window("main") {
        if let Err(e) = window.set_content_protected(hidden) {
            warn!("cannot hide the window from screenshots: {e}");
        }
    }
}

pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("TerminalChat")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let state = app.state::<AppState>();
    match event {
        WindowEvent::Focused(focused) => {
            state.window_focused.store(*focused, Ordering::SeqCst);
            if *focused {
                ws_client::send_read_receipts(app);
                badge::show_on_taskbar(app);
            }
        }
        WindowEvent::CloseRequested { api, .. } => {
            // Without a tray icon there would be no way back.
            let has_tray = app.tray_by_id("main").is_some();
            if has_tray && state.device_settings().close_to_tray {
                api.prevent_close();
                let _ = app.emit(LOCK_EVENT, ());
                if let Err(e) = window.hide() {
                    warn!("cannot hide the window: {e}");
                }
            }
        }
        _ => {}
    }
}
