//! TerminalChat application library: wires plugins, state, the relay WebSocket
//! task and the IPC command surface together.

mod account;
mod attempts;
mod auto_backup;
mod backup;
mod badge;
mod commands;
mod config;
mod control;
mod crypto;
mod db;
mod device;
mod error;
mod log_file;
mod notifications;
mod settings;
mod setup;
mod shortcut;
mod state;
#[cfg(windows)]
mod system_lock;
mod window;
mod ws_client;

use tauri::{Manager, RunEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_window_state::StateFlags;
use tracing::{error, info, warn};
use tracing_subscriber::prelude::*;
use tracing_subscriber::{fmt, EnvFilter};

use crate::badge::Unread;
use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Production logging: the level on the console is controlled by RUST_LOG and
    // defaults to info; the log file holds only the lines of this crate.
    // Message contents are never logged anywhere in this codebase.
    let console = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let file = fmt::layer()
        .with_ansi(false)
        .without_time()
        .with_target(false)
        .with_writer(|| log_file::Writer);
    tracing_subscriber::registry()
        .with(fmt::layer().with_filter(console))
        .with(file.with_filter(EnvFilter::new("terminalchat_lib=info")))
        .init();
    log_file::watch_crashes();

    // rustls 0.23 requires a process-wide crypto provider to be installed before
    // any TLS (wss://) connection is opened. The relay client dials the cloud
    // relay over wss://, so install the ring provider here at startup; otherwise
    // tokio-tungstenite's connect_async panics ("could not automatically
    // determine the process-level CryptoProvider"). Ignore the error returned
    // when a provider was already installed by a dependency.
    let _ = rustls::crypto::ring::default_provider().install_default();

    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // Development only: two copies with different ids can run side by side (see
    // the dev:user-a and dev:user-b scripts).
    #[cfg(debug_assertions)]
    if let Ok(id) = std::env::var("TERMINALCHAT_DEV_ID") {
        context.config_mut().identifier = id;
    }

    tauri::Builder::default()
        // Must be the first plugin. A second copy would fight with this one over
        // the relay connection, so it only brings this window to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| window::show(app)))
        // Whether the window shows is decided at startup, not remembered.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![window::HIDDEN_ARG]),
        ))
        .plugin(tauri_plugin_opener::init())
        // On Windows the app shows its notifications itself (see notifications.rs).
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::login,
            commands::login_wait,
            commands::change_password,
            commands::list_messages,
            commands::get_messages,
            commands::search_messages,
            commands::send_message,
            commands::edit_message,
            commands::delete_message,
            commands::set_reaction,
            commands::set_pinned,
            commands::set_starred,
            commands::list_marked,
            commands::send_typing,
            commands::set_presence,
            commands::chat_opened,
            commands::get_peer_status,
            commands::delete_chat,
            commands::get_setting,
            commands::set_setting,
            commands::get_notifications_enabled,
            commands::set_notifications_enabled,
            commands::get_device_options,
            commands::set_close_to_tray,
            commands::set_lock_with_system,
            commands::set_hide_from_capture,
            commands::set_auto_backup,
            commands::set_start_with_system,
            commands::set_panic_key,
            commands::open_link,
            commands::show_file,
            commands::export_backup,
            commands::import_backup,
            commands::create_accounts,
            commands::import_setup,
            commands::close_window,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            if let Err(e) = log_file::open(&handle) {
                warn!("no log file: {e}");
            }
            info!("TerminalChat {} started", app.package_info().version);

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

            // Settings of this device, which also apply before login.
            *app.state::<AppState>().settings.lock().expect("state lock") = settings::load(&handle);
            *app.state::<AppState>().attempts.lock().expect("state lock") = attempts::load(&handle);

            // Resolve this install's stable device id (created on first run).
            let device_id = device::load_or_create(&handle);
            app.state::<AppState>().set_device_id(device_id);

            // Start the relay client; it idles gracefully if unconfigured.
            let ws = ws_client::spawn(handle.clone());
            *app.state::<AppState>().ws.lock().expect("state lock") = Some(ws);

            if let Err(e) = window::create_tray(&handle) {
                warn!("no tray icon: {e}");
            }
            // What was unread when the app was closed still is.
            if let Ok(loaded) = app.state::<AppState>().loaded_config() {
                let username = &loaded.config.local_username;
                let count = account::db_path(&handle, username)
                    .map_or(0, |path| db::unread_count(&path, username));
                if count > 0 {
                    badge::add(&handle, Unread::Some(count));
                }
            }
            window::apply_capture_setting(&handle);
            auto_backup::watch(&handle);
            #[cfg(windows)]
            system_lock::watch(&handle);
            // The window is created hidden, so starting in the tray never
            // makes it flash up.
            if !std::env::args().any(|arg| arg == window::HIDDEN_ARG) {
                window::show(&handle);
            }

            Ok(())
        })
        .on_window_event(window::on_event)
        .build(context)
        .expect("error while building the application")
        .run(|app, event| {
            // Also when Windows shuts down.
            if let RunEvent::Exit = event {
                auto_backup::on_exit(app);
                info!("closed");
            }
        });
}
