//! Tauri IPC commands: the entire surface the webview may call.
//!
//! Every command validates its inputs, returns typed results, and reports
//! failures as user-safe strings via `AppError`. CPU-heavy Argon2id work
//! runs on the blocking pool so the UI thread never stalls.

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use tracing::{info, warn};

use terminalchat_proto::{ClientFrame, PresenceState, MAX_HEADER_CHARS, MAX_MESSAGE_CHARS};

use crate::backup;
use crate::config::{self, LoadedConfig};
use crate::control;
use crate::crypto;
use crate::db::{self, MessageDto, MessagePage, NewMessage};
use crate::error::{AppError, AppResult};
use crate::settings;
use crate::setup::{self, NewAccounts};
use crate::shortcut;
use crate::state::{AppState, Session};
use crate::window;
use crate::ws_client;

/// Delay applied after every failed authentication attempt (anti-bruteforce).
const AUTH_FAILURE_DELAY: Duration = Duration::from_millis(750);

/// Settings keys the frontend is allowed to touch.
const ALLOWED_SETTINGS: &[&str] = &["theme", "auto_lock_minutes"];

/// Largest page of history the UI can ask for.
const MAX_PAGE: usize = 500;
/// Search shows at most this many matches, the newest ones.
const MAX_SEARCH_RESULTS: usize = 300;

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
    /// A fresh install without an account: show the setup screen.
    pub needs_setup: bool,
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

/// Settings of this device, shown in the settings dialog.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceOptions {
    pub close_to_tray: bool,
    pub start_with_system: bool,
}

#[tauri::command]
pub fn get_bootstrap(app: AppHandle, state: State<'_, AppState>) -> Bootstrap {
    let (configured, config_error) = match &*state.loaded.lock().expect("state lock") {
        Some(Ok(_)) => (true, None),
        Some(Err(e)) => (false, Some(e.clone())),
        None => (false, Some("configuration not loaded".to_string())),
    };
    Bootstrap {
        needs_setup: !configured && config::needs_setup(&app),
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
        return Ok(login_result(&state, &session));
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

    // Tell the relay we can now decrypt + store, and send what is waiting. When
    // still offline, the relay client does the same once it connects.
    ws_client::go_ready(&app);

    Ok(login_result(&state, &session))
}

fn login_result(state: &AppState, session: &Session) -> LoginResult {
    let theme = {
        let conn = session.db.lock().expect("db lock");
        db::get_setting(&conn, "theme").ok().flatten()
    };
    let connected = state
        .ws_handle()
        .map(|ws| ws.connected.load(std::sync::atomic::Ordering::SeqCst))
        .unwrap_or(false);
    LoginResult {
        username: session.username.clone(),
        peer_username: session.peer_username.clone(),
        theme,
        peer_presence: state.peer_presence().as_str().to_string(),
        connected,
    }
}

/// One page of history: the newest messages, or the ones before a message that
/// is already shown.
#[tauri::command]
pub fn list_messages(
    state: State<'_, AppState>,
    before_timestamp: Option<i64>,
    before_id: Option<String>,
    limit: usize,
) -> AppResult<MessagePage> {
    let session = state.current_session()?;
    let conn = session.db.lock().expect("db lock");
    let before = before_timestamp.zip(before_id.as_deref());
    db::list_page(&conn, &session.db_key, &session.username, before, limit.clamp(1, MAX_PAGE))
}

/// Look up single messages, for quotes of messages that are not loaded yet.
#[tauri::command]
pub fn get_messages(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    let conn = session.db.lock().expect("db lock");
    let mut found = Vec::new();
    for id in ids.iter().take(MAX_PAGE) {
        found.extend(db::get_message(&conn, &session.db_key, &session.username, id)?);
    }
    Ok(found)
}

/// Search the whole history, not only the loaded part.
#[tauri::command]
pub async fn search_messages(state: State<'_, AppState>, query: String) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    run_blocking(move || {
        let conn = session.db.lock().expect("db lock");
        db::search(&conn, &session.db_key, &session.username, &query, MAX_SEARCH_RESULTS)
    })
    .await
}

/// Check text from the composer (it may carry a reply header).
fn checked_content(content: &str) -> AppResult<String> {
    let content = content.trim_end();
    let body = control::visible_body(content);
    if body.trim().is_empty() {
        return Err(AppError::InvalidInput("The message is empty.".into()));
    }
    let header_bytes = content.len() - body.len();
    if body.chars().count() > MAX_MESSAGE_CHARS || header_bytes > MAX_HEADER_CHARS {
        return Err(AppError::InvalidInput(format!(
            "The message is longer than {MAX_MESSAGE_CHARS} characters."
        )));
    }
    if control::is_control(content) {
        return Err(AppError::InvalidInput("The message cannot be sent.".into()));
    }
    Ok(content.to_string())
}

/// Store an outgoing message (or edit / deletion) and hand it to the relay.
/// Storing comes first, so it survives a crash or a lost connection.
fn store_and_send(state: &AppState, session: &Session, content: &str) -> AppResult<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let created_at = now_ms();
    {
        let conn = session.db.lock().expect("db lock");
        db::insert_message(
            &conn,
            &session.db_key,
            &NewMessage {
                id: &id,
                sender: &session.username,
                recipient: &session.peer_username,
                content,
                created_at,
                status: db::STATUS_PENDING,
                read_acked: true,
                needs_send: true,
            },
        )?;
    }
    if let Some(ws) = state.ws_handle().filter(|ws| ws.is_connected()) {
        ws_client::send_envelope(session, &ws, id.clone(), content, created_at);
    }
    Ok(id)
}

fn own_message(session: &Session, id: &str) -> AppResult<MessageDto> {
    let conn = session.db.lock().expect("db lock");
    db::get_message(&conn, &session.db_key, &session.username, id)?
        .ok_or_else(|| AppError::InvalidInput("The message is no longer here.".into()))
}

#[tauri::command]
pub fn send_message(state: State<'_, AppState>, content: String) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    let content = checked_content(&content)?;
    let id = store_and_send(&state, &session, &content)?;
    own_message(&session, &id)
}

/// Change the text of one of your own messages, for both people.
#[tauri::command]
pub fn edit_message(state: State<'_, AppState>, id: String, content: String) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    let content = checked_content(&content)?;
    let current = own_message(&session, &id)?;
    if current.direction != "out" || current.deleted {
        return Err(AppError::InvalidInput("Only your own messages can be edited.".into()));
    }
    if current.content != content {
        store_and_send(&state, &session, &control::encode_edit(&id, &content))?;
    }
    own_message(&session, &id)
}

/// Delete one message: for both people (own messages only), or just here.
/// Returns what is left to show, if anything.
#[tauri::command]
pub fn delete_message(
    state: State<'_, AppState>,
    id: String,
    for_everyone: bool,
) -> AppResult<Option<MessageDto>> {
    let session = state.current_session()?;
    if !for_everyone {
        let conn = session.db.lock().expect("db lock");
        db::delete_here(&conn, &session.db_key, &id)?;
        return Ok(None);
    }
    if own_message(&session, &id)?.direction != "out" {
        return Err(AppError::InvalidInput("Only your own messages can be deleted for everyone.".into()));
    }
    store_and_send(&state, &session, &control::encode_delete(&id))?;
    own_message(&session, &id).map(Some)
}

#[tauri::command]
pub fn set_presence(app: AppHandle, state: State<'_, AppState>, presence: String) -> AppResult<()> {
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
    // Opening the chat reads what arrived meanwhile.
    ws_client::send_read_receipts(&app);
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

/// Ask for the login password again before something sensitive.
async fn confirm_password(state: &State<'_, AppState>, password: &str) -> AppResult<()> {
    let hash = state.loaded_config()?.config.local_password_hash().to_string();
    let password = password.to_string();
    let verified = run_blocking(move || Ok(crypto::verify_password(&hash, &password))).await?;
    if !verified {
        tokio::time::sleep(AUTH_FAILURE_DELAY).await;
        return Err(AppError::AuthFailed);
    }
    Ok(())
}

/// Run slow work off the UI thread.
async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Delete the local conversation history. Requires password re-confirmation.
/// Never touches the peer's history.
#[tauri::command]
pub async fn delete_chat(state: State<'_, AppState>, password: String) -> AppResult<()> {
    let session = state.current_session()?;
    confirm_password(&state, &password).await?;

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
    state.device_settings().notifications_enabled
}

/// Change and save the settings of this device.
fn update_settings(app: &AppHandle, change: impl FnOnce(&mut settings::DeviceSettings)) {
    let state = app.state::<AppState>();
    let updated = {
        let mut current = state.settings.lock().expect("state lock");
        change(&mut current);
        *current
    };
    settings::save(app, updated);
}

#[tauri::command]
pub fn set_notifications_enabled(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.notifications_enabled = enabled);
}

#[tauri::command]
pub fn get_device_options(app: AppHandle, state: State<'_, AppState>) -> DeviceOptions {
    DeviceOptions {
        close_to_tray: state.device_settings().close_to_tray,
        start_with_system: app.autolaunch().is_enabled().unwrap_or(false),
    }
}

#[tauri::command]
pub fn set_close_to_tray(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.close_to_tray = enabled);
}

#[tauri::command]
pub fn set_start_with_system(app: AppHandle, enabled: bool) -> AppResult<()> {
    let autostart = app.autolaunch();
    let result = if enabled { autostart.enable() } else { autostart.disable() };
    result.map_err(|e| {
        warn!("cannot change the startup entry: {e}");
        AppError::InvalidInput("The startup setting could not be changed.".into())
    })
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

/// Open a web link in the default browser. Only http(s) is accepted.
#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> AppResult<()> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err(AppError::InvalidInput("This link cannot be opened.".into()));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| AppError::Internal(format!("cannot open the browser: {e}")))
}

/// Remember a saved file, so the UI can offer to show it.
fn remember_saved(state: &AppState, path: std::path::PathBuf) -> String {
    let shown = path.display().to_string();
    *state.last_saved.lock().expect("state lock") = Some(path);
    shown
}

/// Show the file this app saved last in the file manager.
#[tauri::command]
pub fn show_saved_file(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    let path = state.last_saved.lock().expect("state lock").clone();
    let path = path.ok_or_else(|| AppError::InvalidInput("Nothing was saved yet.".into()))?;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| AppError::Internal(format!("cannot open the folder: {e}")))
}

/// Save an encrypted backup of the chat. Returns the path of the file.
#[tauri::command]
pub async fn export_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
) -> AppResult<String> {
    let session = state.current_session()?;
    confirm_password(&state, &password).await?;
    let dir = setup::save_dir(&app)?;
    let path = run_blocking(move || {
        let messages = {
            let conn = session.db.lock().expect("db lock");
            db::export_messages(&conn, &session.db_key)?
        };
        let path = dir.join(format!("backup-{}.json", db::file_stamp()?));
        std::fs::write(&path, backup::seal(&password, &messages)?)?;
        Ok(path)
    })
    .await?;
    Ok(remember_saved(&state, path))
}

/// Add the messages of a backup file to the chat. Returns how many were new.
#[tauri::command]
pub async fn import_backup(
    state: State<'_, AppState>,
    content: String,
    password: String,
) -> AppResult<usize> {
    let session = state.current_session()?;
    run_blocking(move || {
        let messages = backup::open(&password, &content)?;
        let mut conn = session.db.lock().expect("db lock");
        db::import_messages(
            &mut conn,
            &session.db_key,
            &session.username,
            &session.peer_username,
            &messages,
        )
    })
    .await
}

/// Start using a new account.
fn use_account(state: &AppState, loaded: LoadedConfig) {
    *state.loaded.lock().expect("state lock") = Some(Ok(loaded));
    state.config_ready.notify_one();
}

/// First run: create both accounts. Returns the folder with the files for the
/// other person and for the relay.
#[tauri::command]
pub async fn create_accounts(
    app: AppHandle,
    state: State<'_, AppState>,
    accounts: NewAccounts,
) -> AppResult<String> {
    let handle = app.clone();
    let (loaded, dir) = run_blocking(move || setup::create_accounts(&handle, &accounts)).await?;
    use_account(&state, loaded);
    Ok(remember_saved(&state, dir))
}

/// First run: use the setup file made on the other person's computer.
#[tauri::command]
pub fn import_setup(app: AppHandle, state: State<'_, AppState>, content: String) -> AppResult<()> {
    use_account(&state, setup::import_file(&app, &content)?);
    Ok(())
}

/// Bring the window back, e.g. when the secret keys are pressed while the app
/// sits in the tray.
#[tauri::command]
pub fn show_window(app: AppHandle) {
    window::show(&app);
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
