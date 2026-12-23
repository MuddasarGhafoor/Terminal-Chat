//! Tauri IPC commands: the entire surface the webview may call.
//!
//! Every command validates its inputs, returns typed results, and reports
//! failures as user-safe strings via `AppError`. CPU-heavy Argon2id work
//! runs on the blocking pool so the UI thread never stalls.

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tracing::info;

use terminalchat_proto::{ClientFrame, Envelope, PresenceState, MAX_MESSAGE_CHARS, PROTOCOL_VERSION};

use crate::crypto;
use crate::db::{self, MessageDto};
use crate::error::{AppError, AppResult};
use crate::shortcut;
use crate::state::{AppState, Session};
use crate::ws_client;

/// Delay applied after every failed authentication attempt (anti-bruteforce).
const AUTH_FAILURE_DELAY: Duration = Duration::from_millis(750);

/// Settings keys the frontend is allowed to touch.
const ALLOWED_SETTINGS: &[&str] = &["theme"];

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub configured: bool,
    pub config_error: Option<String>,
    /// Whether the OS-level global shortcut could be registered; when false
    /// the frontend enables its own in-window key detection fallback.
    pub shortcut_registered: bool,
    pub app_version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginResult {
    pub username: String,
    pub peer_username: String,
    pub theme: Option<String>,
    pub peer_presence: String,
    pub connected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerStatus {
    pub state: String,
    pub last_seen: Option<i64>,
    pub connected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevInfo {
    pub app_version: String,
    pub protocol_version: u16,
    pub config_dir: Option<String>,
    pub relay_url: Option<String>,
    pub db_path: Option<String>,
    pub connected: bool,
    pub local_username: Option<String>,
    pub peer_username: Option<String>,
    pub local_presence: String,
    pub peer_presence: String,
}

#[tauri::command]
pub fn get_bootstrap(app: AppHandle, state: State<'_, AppState>) -> Bootstrap {
    let (configured, config_error) = match &*state.loaded.lock().expect("state lock") {
        Some(Ok(_)) => (true, None),
        Some(Err(e)) => (false, Some(e.clone())),
        None => (false, Some("configuration not loaded".to_string())),
    };
    Bootstrap {
        configured,
        config_error,
        shortcut_registered: shortcut::is_registered(),
        app_version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
pub async fn login(
    app: AppHandle,
    state: State<'_, AppState>,
    username: String,
    password: String,
) -> AppResult<LoginResult> {
    let loaded = state.loaded_config()?;
    let username = username.trim().to_string();

    // Constant-shape verification: always run the Argon2id verify against
    // the local user's hash, so wrong usernames cost the same time as wrong
    // passwords and neither is distinguishable in the reply.
    let local_entry = loaded.config.local_user().clone();
    let peer_entry = loaded.config.peer_user().clone();
    let identity = loaded.identity.clone();
    let username_ok = username == local_entry.username;
    let password_for_check = password.clone();
    let local_hash = loaded.config.local_password_hash().to_string();

    let verified = tauri::async_runtime::spawn_blocking(move || {
        crypto::verify_password(&local_hash, &password_for_check)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?;

    if !(username_ok && verified) {
        tokio::time::sleep(AUTH_FAILURE_DELAY).await;
        return Err(AppError::AuthFailed);
    }

    // Already authenticated (returning from terminal to chat): the password
    // re-check above is the gate; reuse the live session.
    if let Ok(session) = state.current_session() {
        return Ok(login_result(&app, &state, &session));
    }

    // First login this run: unlock identity, derive keys, open the store.
    let peer_pub = peer_entry.x25519_public.clone();
    let local_name = local_entry.username.clone();
    let peer_name = peer_entry.username.clone();
    let keys = tauri::async_runtime::spawn_blocking(move || -> AppResult<_> {
        let secret = crypto::decrypt_identity(&identity, &password)?;
        let conv_key = crypto::conversation_key(&secret, &peer_pub, &local_name, &peer_name)?;
        let db_salt = crypto::b64_decode(&identity.db_salt).map_err(|_| AppError::AuthFailed)?;
        let db_key = crypto::derive_key32(&password, &db_salt)?;
        drop(secret); // private key is only needed for the ECDH above
        Ok((conv_key, db_key))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?;

    let (conv_key, db_key) = match keys {
        Ok(k) => k,
        Err(e) => {
            tokio::time::sleep(AUTH_FAILURE_DELAY).await;
            return Err(e);
        }
    };

    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("cannot resolve data directory: {e}")))?;
    let db_path = data_dir.join(format!("{}.db", loaded.config.local_username));
    let conn = db::open(
        &db_path,
        &loaded.config.local_username,
        &loaded.config.peer_user().username,
        &loaded.config.local_user().x25519_public,
        &loaded.config.peer_user().x25519_public,
    )?;

    let session = Arc::new(Session {
        username: loaded.config.local_username.clone(),
        peer_username: loaded.config.peer_user().username.clone(),
        db: std::sync::Mutex::new(conn),
        db_key,
        conv_key,
    });
    *state.session.lock().expect("state lock") = Some(Arc::clone(&session));
    info!("session established for {}", session.username);

    // Tell the relay we can now decrypt + store, then push anything queued.
    if let Some(ws) = state.ws_handle() {
        ws.send(ClientFrame::Ready);
    }
    ws_client::flush_pending(&app);

    Ok(login_result(&app, &state, &session))
}

fn login_result(app: &AppHandle, state: &State<'_, AppState>, session: &Session) -> LoginResult {
    let theme = {
        let conn = session.db.lock().expect("db lock");
        db::get_setting(&conn, "theme").ok().flatten()
    };
    let connected = state
        .ws_handle()
        .map(|ws| ws.connected.load(std::sync::atomic::Ordering::SeqCst))
        .unwrap_or(false);
    let _ = app;
    LoginResult {
        username: session.username.clone(),
        peer_username: session.peer_username.clone(),
        theme,
        peer_presence: state.peer_presence().as_str().to_string(),
        connected,
    }
}

#[tauri::command]
pub fn list_messages(state: State<'_, AppState>) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    let conn = session.db.lock().expect("db lock");
    db::list_messages(&conn, &session.db_key, &session.username)
}

#[tauri::command]
pub fn send_message(state: State<'_, AppState>, content: String) -> AppResult<MessageDto> {
    let session = state.current_session()?;

    let content = content.trim_end().to_string();
    if content.trim().is_empty() {
        return Err(AppError::InvalidInput("message is empty".into()));
    }
    if content.chars().count() > MAX_MESSAGE_CHARS {
        return Err(AppError::InvalidInput(format!(
            "message exceeds {MAX_MESSAGE_CHARS} characters"
        )));
    }

    let id = uuid::Uuid::new_v4().to_string();
    let created_at = now_ms();

    // Store first (status: pending) so the message survives crashes and
    // network loss; the websocket task upgrades the status on Receipt.
    {
        let conn = session.db.lock().expect("db lock");
        db::insert_message(
            &conn,
            &session.db_key,
            &id,
            &session.username,
            &session.peer_username,
            &content,
            created_at,
            db::STATUS_PENDING,
            true,
        )?;
    }

    // Encrypt for transport and hand to the websocket task.
    if let Some(ws) = state.ws_handle() {
        let aad = crypto::transport_aad(&session.username, &session.peer_username, &id, created_at);
        let (nonce, ciphertext) = crypto::aead_encrypt(&session.conv_key, content.as_bytes(), &aad)?;
        ws.send(ClientFrame::Send {
            to: session.peer_username.clone(),
            envelope: Envelope {
                id: id.clone(),
                nonce: crypto::b64_encode(&nonce),
                ciphertext: crypto::b64_encode(&ciphertext),
                sent_at: created_at,
            },
        });
    }

    Ok(MessageDto {
        id,
        direction: "out".into(),
        content,
        timestamp: created_at,
        status: db::STATUS_PENDING,
    })
}

/// Send read receipts for every stored incoming message that has none yet.
/// Called when the user enters the chat and when new messages arrive while
/// the chat is open.
#[tauri::command]
pub fn mark_read(state: State<'_, AppState>) -> AppResult<()> {
    let session = state.current_session()?;
    let ids = {
        let conn = session.db.lock().expect("db lock");
        db::unacked_incoming_ids(&conn, &session.username)?
    };
    if ids.is_empty() {
        return Ok(());
    }
    if let Some(ws) = state.ws_handle() {
        ws.send(ClientFrame::ReadAck { to: session.peer_username.clone(), ids: ids.clone() });
    }
    let conn = session.db.lock().expect("db lock");
    db::mark_read_acked(&conn, &ids)?;
    Ok(())
}

#[tauri::command]
pub fn set_presence(state: State<'_, AppState>, presence: String) -> AppResult<()> {
    let parsed = match presence.as_str() {
        "TERMINAL_OPEN" => PresenceState::TerminalOpen,
        "CHAT_ACTIVE" => PresenceState::ChatActive,
        other => {
            return Err(AppError::InvalidInput(format!("unknown presence state {other:?}")))
        }
    };
    state.set_local_presence(parsed);
    if let Some(ws) = state.ws_handle() {
        ws.send(ClientFrame::Presence { state: parsed });
    }
    Ok(())
}

#[tauri::command]
pub fn get_peer_status(app: AppHandle, state: State<'_, AppState>) -> PeerStatus {
    let connected = state
        .ws_handle()
        .map(|ws| ws.connected.load(std::sync::atomic::Ordering::SeqCst))
        .unwrap_or(false);
    let presence = if connected { state.peer_presence() } else { PresenceState::Offline };
    PeerStatus {
        state: presence.as_str().to_string(),
        last_seen: ws_client::peer_last_seen(&app),
        connected,
    }
}

/// Delete the local conversation history. Requires password re-confirmation.
/// Never touches the peer's history.
#[tauri::command]
pub async fn delete_chat(state: State<'_, AppState>, password: String) -> AppResult<()> {
    let loaded = state.loaded_config()?;
    let session = state.current_session()?;

    let hash = loaded.config.local_password_hash().to_string();
    let verified =
        tauri::async_runtime::spawn_blocking(move || crypto::verify_password(&hash, &password))
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?;
    if !verified {
        tokio::time::sleep(AUTH_FAILURE_DELAY).await;
        return Err(AppError::AuthFailed);
    }

    let conn = session.db.lock().expect("db lock");
    db::delete_all_messages(&conn)?;
    info!("local conversation history deleted");
    Ok(())
}

#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> AppResult<Option<String>> {
    if !ALLOWED_SETTINGS.contains(&key.as_str()) {
        return Err(AppError::InvalidInput(format!("unknown setting {key:?}")));
    }
    let session = state.current_session()?;
    let conn = session.db.lock().expect("db lock");
    db::get_setting(&conn, &key)
}

/// Whether desktop notifications are enabled on THIS device. Device-local,
/// never synchronized; readable without a session (works in terminal mode).
#[tauri::command]
pub fn get_notifications_enabled(state: State<'_, AppState>) -> bool {
    state.notifications_enabled()
}

/// Enable/disable desktop notifications on THIS device. Updates the cached
/// value and persists it next to the databases. No session required.
#[tauri::command]
pub fn set_notifications_enabled(app: AppHandle, state: State<'_, AppState>, enabled: bool) {
    state.set_notifications_enabled(enabled);
    crate::notifications::persist_enabled(&app, enabled);
}

#[tauri::command]
pub fn set_setting(state: State<'_, AppState>, key: String, value: String) -> AppResult<()> {
    if !ALLOWED_SETTINGS.contains(&key.as_str()) {
        return Err(AppError::InvalidInput(format!("unknown setting {key:?}")));
    }
    if value.len() > 256 {
        return Err(AppError::InvalidInput("setting value too long".into()));
    }
    let session = state.current_session()?;
    let conn = session.db.lock().expect("db lock");
    db::set_setting(&conn, &key, &value)
}

/// Diagnostics for the Developer dialog. Requires an active session so an
/// unauthenticated observer cannot enumerate paths or usernames.
#[tauri::command]
pub fn get_dev_info(app: AppHandle, state: State<'_, AppState>) -> AppResult<DevInfo> {
    let session = state.current_session()?;
    let loaded = state.loaded_config().ok();
    let connected = state
        .ws_handle()
        .map(|ws| ws.connected.load(std::sync::atomic::Ordering::SeqCst))
        .unwrap_or(false);
    let db_path = app
        .path()
        .app_data_dir()
        .ok()
        .map(|d| d.join(format!("{}.db", session.username)).display().to_string());

    Ok(DevInfo {
        app_version: app.package_info().version.to_string(),
        protocol_version: PROTOCOL_VERSION,
        config_dir: loaded.as_ref().map(|l| l.dir.display().to_string()),
        relay_url: loaded.as_ref().map(|l| l.config.relay_url.clone()),
        db_path,
        connected,
        local_username: Some(session.username.clone()),
        peer_username: Some(session.peer_username.clone()),
        local_presence: state.local_presence().as_str().to_string(),
        peer_presence: state.peer_presence().as_str().to_string(),
    })
}

/// In-window fallback path for the triple-press shortcut, used only when
/// OS-level registration failed (see `Bootstrap::shortcut_registered`).
#[tauri::command]
pub fn report_shortcut_press(app: AppHandle) {
    if shortcut::register_press() {
        use tauri::Emitter;
        let _ = app.emit(shortcut::TOGGLE_EVENT, ());
    }
}
