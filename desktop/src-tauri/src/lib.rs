//! TerminalChat application library: wires plugins, state, the global
//! shortcut, the relay WebSocket task and the IPC command surface together.

mod commands;
mod config;
mod crypto;
mod db;
mod device;
mod error;
mod notifications;
mod shortcut;
mod state;
mod ws_client;

use tauri::Manager;
use tracing::{error, info};

use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Production logging: level controlled by RUST_LOG, defaults to info.
    // Message contents are never logged anywhere in this codebase.
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    // rustls 0.23 requires a process-wide crypto provider to be installed before
    // any TLS (wss://) connection is opened. The relay client dials the cloud
    // relay over wss://, so install the ring provider here at startup; otherwise
    // tokio-tungstenite's connect_async panics ("could not automatically
    // determine the process-level CryptoProvider"). Ignore the error returned
    // when a provider was already installed by a dependency.
    let _ = rustls::crypto::ring::default_provider().install_default();

    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::login,
            commands::list_messages,
            commands::send_message,
            commands::mark_read,
            commands::set_presence,
            commands::get_peer_status,
            commands::delete_chat,
            commands::get_setting,
            commands::set_setting,
            commands::get_notifications_enabled,
            commands::set_notifications_enabled,
            commands::get_dev_info,
            commands::report_shortcut_press,
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            // Load configuration once; failures are surfaced to the frontend
            // via get_bootstrap instead of crashing.
            let loaded = config::load(&handle);
            {
                let state = app.state::<AppState>();
                match loaded {
                    Ok(loaded) => {
                        info!("configuration loaded from {}", loaded.dir.display());
                        *state.loaded.lock().expect("state lock") = Some(Ok(loaded));
                    }
                    Err(e) => {
                        error!("configuration error: {e}");
                        *state.loaded.lock().expect("state lock") = Some(Err(e.to_string()));
                    }
                }
            }

            // Load this device's notification preference (defaults to enabled)
            // so it is honoured immediately, even before login.
            let notify_enabled = notifications::load_enabled(&handle);
            app.state::<AppState>().set_notifications_enabled(notify_enabled);

            // Resolve this install's stable device id (created on first run).
            let device_id = device::load_or_create(&handle);
            app.state::<AppState>().set_device_id(device_id);

            // Global shortcut (with in-window fallback handled by frontend).
            shortcut::register(&handle);

            // Start the relay client; it idles gracefully if unconfigured.
            let ws = ws_client::spawn(handle.clone());
            *app.state::<AppState>().ws.lock().expect("state lock") = Some(ws);

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running TerminalChat");
}
