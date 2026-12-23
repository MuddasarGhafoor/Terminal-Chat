//! Shared application state managed by Tauri.
//!
//! Locking discipline: every Mutex here is a std::sync::Mutex and is never
//! held across an await point. Cross-thread signalling to the WebSocket task
//! goes through an unbounded channel (synchronous to send on).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use tokio::sync::mpsc;
use zeroize::Zeroizing;

use terminalchat_proto::{ClientFrame, PresenceState};

use crate::config::LoadedConfig;
use crate::error::{AppError, AppResult};

/// An authenticated session: open encrypted database plus derived keys.
/// Lives from first successful login until the process exits.
pub struct Session {
    pub username: String,
    pub peer_username: String,
    pub db: Mutex<Connection>,
    /// Local-storage encryption key (Argon2id of password + dbSalt).
    pub db_key: Zeroizing<[u8; 32]>,
    /// End-to-end conversation key (X25519 ECDH + HKDF-SHA256).
    pub conv_key: Zeroizing<[u8; 32]>,
}

/// Handle to the long-lived WebSocket client task.
#[derive(Clone)]
pub struct WsHandle {
    pub tx: mpsc::UnboundedSender<ClientFrame>,
    pub connected: Arc<AtomicBool>,
}

impl WsHandle {
    /// Fire-and-forget send; the frame is dropped if the task is gone,
    /// which only happens during shutdown.
    pub fn send(&self, frame: ClientFrame) {
        let _ = self.tx.send(frame);
    }
}

pub struct AppState {
    /// Configuration load outcome, resolved once at startup.
    pub loaded: Mutex<Option<Result<LoadedConfig, String>>>,
    pub session: Mutex<Option<Arc<Session>>>,
    pub ws: Mutex<Option<WsHandle>>,
    /// The local user's current presence (what we report to the relay).
    pub presence: Mutex<PresenceState>,
    /// Last known presence of the peer (live, in-memory).
    pub peer_presence: Mutex<PresenceState>,
    /// Device-local notification toggle (see notifications.rs). Cached here so
    /// the hot path can check it without touching disk; defaults to enabled.
    pub notify_pref: AtomicBool,
    /// Stable per-install device id sent to the relay (see device.rs). Resolved
    /// once at startup; empty until then.
    pub device_id: Mutex<String>,
}

impl AppState {
    pub fn new() -> Self {
        AppState {
            loaded: Mutex::new(None),
            session: Mutex::new(None),
            ws: Mutex::new(None),
            presence: Mutex::new(PresenceState::TerminalOpen),
            peer_presence: Mutex::new(PresenceState::Offline),
            notify_pref: AtomicBool::new(true),
            device_id: Mutex::new(String::new()),
        }
    }

    pub fn device_id(&self) -> String {
        self.device_id.lock().expect("state lock").clone()
    }

    pub fn set_device_id(&self, id: String) {
        *self.device_id.lock().expect("state lock") = id;
    }

    pub fn loaded_config(&self) -> AppResult<LoadedConfig> {
        match &*self.loaded.lock().expect("state lock") {
            Some(Ok(config)) => Ok(config.clone()),
            Some(Err(message)) => Err(AppError::Config(message.clone())),
            None => Err(AppError::Config("configuration not loaded yet".into())),
        }
    }

    pub fn current_session(&self) -> AppResult<Arc<Session>> {
        self.session
            .lock()
            .expect("state lock")
            .clone()
            .ok_or(AppError::NoSession)
    }

    pub fn ws_handle(&self) -> Option<WsHandle> {
        self.ws.lock().expect("state lock").clone()
    }

    pub fn local_presence(&self) -> PresenceState {
        *self.presence.lock().expect("state lock")
    }

    pub fn set_local_presence(&self, state: PresenceState) {
        *self.presence.lock().expect("state lock") = state;
    }

    pub fn peer_presence(&self) -> PresenceState {
        *self.peer_presence.lock().expect("state lock")
    }

    pub fn set_peer_presence(&self, state: PresenceState) {
        *self.peer_presence.lock().expect("state lock") = state;
    }

    /// Whether desktop notifications are enabled on this device.
    pub fn notifications_enabled(&self) -> bool {
        self.notify_pref.load(Ordering::Relaxed)
    }

    pub fn set_notifications_enabled(&self, enabled: bool) {
        self.notify_pref.store(enabled, Ordering::Relaxed);
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
