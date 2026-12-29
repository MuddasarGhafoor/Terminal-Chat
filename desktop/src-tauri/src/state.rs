//! Shared application state managed by Tauri.
//!
//! Locking discipline: every Mutex here is a std::sync::Mutex and is never
//! held across an await point. Cross-thread signalling to the WebSocket task
//! goes through an unbounded channel (synchronous to send on).

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use tokio::sync::{mpsc, Notify};
use zeroize::Zeroizing;

use terminalchat_proto::{ClientFrame, PresenceState};

use crate::attempts::Attempts;
use crate::badge::Unread;
use crate::config::LoadedConfig;
use crate::db::Store;
use crate::error::{AppError, AppResult};
use crate::files::AllAdding;
use crate::settings::DeviceSettings;

/// An authenticated session: open encrypted database plus derived keys.
/// Lives from first successful login until the process exits.
pub struct Session {
    pub username: String,
    pub peer_username: String,
    /// The database and its key (Argon2id of password + dbSalt).
    pub db: Mutex<Store>,
    /// Where the files of this user are (see files.rs).
    pub files: PathBuf,
    /// End-to-end conversation key (X25519 ECDH + HKDF-SHA256).
    pub conv_key: Zeroizing<[u8; 32]>,
    /// The chat has been on screen since this login.
    pub opened: AtomicBool,
    /// Wrong PINs since the last right one (see pin.rs).
    pub wrong_pins: AtomicU32,
}

/// Handle to the long-lived WebSocket client task.
#[derive(Clone)]
pub struct WsHandle {
    pub tx: mpsc::UnboundedSender<ClientFrame>,
    pub connected: Arc<AtomicBool>,
}

impl WsHandle {
    pub fn is_connected(&self) -> bool {
        self.connected.load(Ordering::SeqCst)
    }

    /// Fire-and-forget send. A frame sent while offline is dropped on the next
    /// connection; whatever matters is kept in the database and sent again.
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
    /// Settings of this device (see settings.rs), cached so the hot path does
    /// not touch the disk.
    pub settings: Mutex<DeviceSettings>,
    /// Wrong passwords in a row, and until when to wait.
    pub attempts: Mutex<Attempts>,
    /// Passwords are checked one after the other.
    pub checking_password: tokio::sync::Mutex<()>,
    /// Whether the window has the keyboard focus. Without it nobody is reading,
    /// even if the chat is open.
    pub window_focused: AtomicBool,
    /// The relay run we are connected to (see `ServerFrame::Welcome`).
    pub relay_id: Mutex<Option<String>>,
    /// Set while the relay has no room for more messages: the id of the waiting
    /// message that was offered to it last (empty before the first try).
    pub relay_full: Mutex<Option<String>>,
    /// Signalled when the setup screen has written an account.
    pub config_ready: Notify,
    /// Shown on the taskbar and tray icons.
    pub unread: Mutex<Unread>,
    /// Folder of the last file this app saved, for "Show in folder".
    pub last_saved: Mutex<Option<PathBuf>>,
    /// Files that are being sealed right now, by the id of their message.
    pub adding: AllAdding,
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
            settings: Mutex::new(DeviceSettings::default()),
            attempts: Mutex::new(Attempts::default()),
            checking_password: tokio::sync::Mutex::new(()),
            window_focused: AtomicBool::new(false),
            relay_id: Mutex::new(None),
            relay_full: Mutex::new(None),
            config_ready: Notify::new(),
            unread: Mutex::new(Unread::None),
            last_saved: Mutex::new(None),
            adding: AllAdding::default(),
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

    /// The chat is open in a window that is in use, so new messages are read.
    pub fn is_reading(&self) -> bool {
        self.local_presence() == PresenceState::ChatActive
            && self.window_focused.load(Ordering::SeqCst)
    }

    pub fn device_settings(&self) -> DeviceSettings {
        *self.settings.lock().expect("state lock")
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
