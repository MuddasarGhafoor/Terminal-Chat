//! Tauri IPC commands: together with file_commands.rs the entire surface the
//! webview may call.
//!
//! Every command validates its inputs, returns typed results, and reports
//! failures as user-safe strings via `AppError`. CPU-heavy Argon2id work
//! runs on the blocking pool so the UI thread never stalls.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use tracing::{info, warn};

use terminalchat_proto::{ClientFrame, PresenceState, MAX_HEADER_CHARS, MAX_MESSAGE_CHARS, TYPING_ID};

use crate::account;
use crate::attempts;
use crate::auto_backup;
use crate::backup;
use crate::config::{self, LoadedConfig};
use crate::control;
use crate::crypto;
use crate::db::{self, MessageDto, MessagePage, NewMessage, Store};
use crate::error::{AppError, AppResult};
use crate::files;
use crate::log_file;
use crate::pin;
use crate::settings::{self, PanicKey};
use crate::setup::{self, NewAccounts};
use crate::shortcut;
use crate::state::{AppState, Session};
use crate::window;
use crate::ws_client;

/// Delay applied after every failed authentication attempt (anti-bruteforce).
const AUTH_FAILURE_DELAY: Duration = Duration::from_millis(750);

/// How the chat looks. The terminal view and the bubble views have their own settings.
const LOOK_SETTINGS: &[&str] = &[
    "theme",
    "accent",
    "text_size",
    "clock",
    "tick_style",
    "hidden",
    "at_right",
    "bubbles_accent",
    "bubbles_text_size",
    "bubbles_clock",
    "bubbles_tick_style",
    "bubbles_hidden",
    "bubbles_at_right",
];
/// Settings keys the frontend is allowed to touch, besides those.
const OTHER_SETTINGS: &[&str] = &["auto_lock_minutes"];

fn is_allowed(key: &str) -> bool {
    LOOK_SETTINGS.contains(&key) || OTHER_SETTINGS.contains(&key)
}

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
    /// A fresh install without an account: offer the setup.
    pub needs_setup: bool,
    pub config_error: Option<String>,
    /// Whose install this is, for the prompt of the start screen.
    pub username: Option<String>,
    pub app_version: String,
    /// Begin with made-up console output instead of the start screen.
    pub decoy_terminal: bool,
    /// The account came with the installer, which was made for one person.
    pub built_in: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginResult {
    pub username: String,
    pub peer_username: String,
    /// What was saved of `LOOK_SETTINGS`.
    pub look: HashMap<&'static str, String>,
    /// The first message that came in since the chat was last open.
    pub first_unread_id: Option<String>,
    pub unread_count: i64,
    pub peer_presence: String,
    pub connected: bool,
    /// Messages that wait because the relay is full.
    pub waiting: i64,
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
    pub lock_with_system: bool,
    pub start_with_system: bool,
    pub hide_from_capture: bool,
    pub decoy_terminal: bool,
    pub auto_backup: bool,
    /// When the newest automatic backup was made, in ms since the epoch.
    pub last_backup: Option<i64>,
    pub panic_key: PanicKey,
    /// There is a PIN for the locked chat.
    pub pin: bool,
}

#[tauri::command]
pub fn get_bootstrap(app: AppHandle, state: State<'_, AppState>) -> Bootstrap {
    let (username, config_error, built_in) = match &*state.loaded.lock().expect("state lock") {
        Some(Ok(loaded)) => {
            (Some(loaded.config.local_user().username.clone()), None, loaded.is_built_in())
        }
        Some(Err(e)) => (None, Some(e.clone()), false),
        None => (None, Some("configuration not loaded".to_string()), false),
    };
    let configured = username.is_some();
    Bootstrap {
        needs_setup: !configured && config::needs_setup(&app),
        configured,
        config_error,
        username,
        app_version: app.package_info().version.to_string(),
        decoy_terminal: state.device_settings().decoy_terminal,
        built_in,
    }
}

/// Check the login password, for the login and before something sensitive.
/// Wrong passwords cost time, more and more of it.
async fn check_password(app: &AppHandle, state: &AppState, password: &str) -> AppResult<()> {
    let _one_at_a_time = state.checking_password.lock().await;
    attempts::check(app)?;
    let hash = state.loaded_config()?.config.local_password_hash().to_string();
    let password = password.to_string();
    let verified = run_blocking(move || Ok(crypto::verify_password(&hash, &password))).await?;
    if !verified {
        attempts::failed(app);
        tokio::time::sleep(AUTH_FAILURE_DELAY).await;
        return Err(AppError::AuthFailed);
    }
    attempts::succeeded(app);
    Ok(())
}

#[derive(Serialize)]
pub struct LoginState {
    /// Seconds until the next password can be tried.
    pub wait: i64,
    /// The PIN is enough: the chat was only locked.
    pub pin: bool,
}

/// What the start screen has to ask for.
#[tauri::command]
pub fn login_state(app: AppHandle, state: State<'_, AppState>) -> LoginState {
    LoginState {
        wait: attempts::wait(&app),
        pin: state.current_session().is_ok_and(|session| pin::is_ready(&session)),
    }
}

/// Set the PIN of this computer, or remove it.
#[tauri::command]
pub async fn set_pin(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
    pin: Option<String>,
) -> AppResult<()> {
    let session = state.current_session()?;
    check_password(&app, &state, &password).await?;
    let store = session.db.lock().expect("db lock");
    pin::set(&store, pin.as_deref())
}

/// Every install belongs to one person, so only the password is asked for, or the PIN
/// when the chat was only locked.
#[tauri::command]
pub async fn login(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
) -> AppResult<LoginResult> {
    // Already authenticated: the chat was only locked. The check is the gate; reuse
    // the live session.
    if let Ok(session) = state.current_session() {
        if pin::is_pin(&password) && pin::is_ready(&session) {
            let _one_at_a_time = state.checking_password.lock().await;
            if let Err(e) = pin::check(&session, &password) {
                tokio::time::sleep(AUTH_FAILURE_DELAY).await;
                return Err(e);
            }
        } else {
            check_password(&app, &state, &password).await?;
            pin::password_was_right(&session);
        }
        return login_result(&state, &session);
    }
    check_password(&app, &state, &password).await?;

    // First login this run: unlock identity, derive keys, open the store.
    let loaded = state.loaded_config()?;
    let config = loaded.config;
    let identity = loaded.identity;
    let (local, peer) = (config.local_user().clone(), config.peer_user().clone());
    let db_path = account::db_path(&app, &local.username)?;
    let files = files::dir(&app, &local.username)?;
    let session = run_blocking(move || {
        let secret = crypto::decrypt_identity(&identity, &password)?;
        let conv_key =
            crypto::conversation_key(&secret, &peer.x25519_public, &local.username, &peer.username)?;
        drop(secret); // private key is only needed for the ECDH above
        let db_salt = crypto::b64_decode(&identity.db_salt).map_err(|_| AppError::AuthFailed)?;
        let key = crypto::derive_key32(&password, &db_salt)?;
        let conn = db::open(
            &db_path,
            &local.username,
            &peer.username,
            &local.x25519_public,
            &peer.x25519_public,
        )?;
        let store = Store { conn, key };
        if let Err(e) = files::tidy(&files, &store) {
            warn!("cannot tidy up the files: {e}");
        }
        Ok(Arc::new(Session {
            username: local.username,
            peer_username: peer.username,
            db: std::sync::Mutex::new(store),
            files,
            conv_key,
            opened: AtomicBool::new(false),
            wrong_pins: AtomicU32::new(0),
        }))
    })
    .await?;
    *state.session.lock().expect("state lock") = Some(Arc::clone(&session));
    info!("session established for {}", session.username);
    login_result(&state, &session)
}

/// The chat is on screen and listens for messages. The first time after the app
/// started, tell the relay we can now decrypt + store, and send what is waiting.
/// When still offline, the relay client does the same once it connects.
#[tauri::command]
pub fn chat_opened(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    if !state.current_session()?.opened.swap(true, Ordering::SeqCst) {
        ws_client::go_ready(&app);
    }
    Ok(())
}

fn login_result(state: &AppState, session: &Session) -> AppResult<LoginResult> {
    let store = session.db.lock().expect("db lock");
    let mut look = HashMap::new();
    for &key in LOOK_SETTINGS {
        if let Some(value) = db::get_setting(&store.conn, key)? {
            look.insert(key, value);
        }
    }
    let (first_unread_id, unread_count) =
        db::first_unread(&store.conn, &session.username)?.map_or((None, 0), |(id, n)| (Some(id), n));
    Ok(LoginResult {
        username: session.username.clone(),
        peer_username: session.peer_username.clone(),
        look,
        first_unread_id,
        unread_count,
        peer_presence: state.peer_presence().as_str().to_string(),
        connected: state.ws_handle().is_some_and(|ws| ws.is_connected()),
        waiting: if state.relay_full.lock().expect("state lock").is_some() {
            db::unsent_count(&store.conn, &session.username)?
        } else {
            0
        },
    })
}

/// Change the password of this computer.
#[tauri::command]
pub async fn change_password(
    app: AppHandle,
    state: State<'_, AppState>,
    current: String,
    new: String,
) -> AppResult<()> {
    let session = state.current_session()?;
    check_password(&app, &state, &current).await?;
    let loaded = state.loaded_config()?;
    let handle = app.clone();
    let changed = run_blocking(move || {
        let mut store = session.db.lock().expect("db lock");
        account::change(&handle, &loaded, &mut store, &current, &new)
    })
    .await?;
    *state.loaded.lock().expect("state lock") = Some(Ok(changed));
    info!("the password was changed");
    Ok(())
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
    let store = session.db.lock().expect("db lock");
    let before = before_timestamp.zip(before_id.as_deref());
    db::list_page(&store.conn, &store.key, &session.username, before, limit.clamp(1, MAX_PAGE))
}

/// Look up single messages, for quotes of messages that are not loaded yet.
#[tauri::command]
pub fn get_messages(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    let store = session.db.lock().expect("db lock");
    let mut found = Vec::new();
    for id in ids.iter().take(MAX_PAGE) {
        found.extend(db::get_message(&store.conn, &store.key, &session.username, id)?);
    }
    Ok(found)
}

/// Search the whole history, not only the loaded part.
#[tauri::command]
pub async fn search_messages(state: State<'_, AppState>, query: String) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    run_blocking(move || {
        let store = session.db.lock().expect("db lock");
        db::search(&store.conn, &store.key, &session.username, &query, MAX_SEARCH_RESULTS)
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
    if control::is_control(content) || control::is_file(content) {
        return Err(AppError::InvalidInput("The message cannot be sent.".into()));
    }
    Ok(content.to_string())
}

/// Store an outgoing message (or a change to one) and hand it to the relay.
/// Storing comes first, so it survives a crash or a lost connection.
fn store_and_send(state: &AppState, session: &Session, content: &str) -> AppResult<String> {
    let id = uuid::Uuid::new_v4().to_string();
    store_and_send_with(state, session, id.clone(), content, |_| Ok(()))?;
    Ok(id)
}

/// Hand a change to a message to the relay.
pub fn send_control(state: &AppState, session: &Session, content: &str) -> AppResult<()> {
    store_and_send(state, session, content).map(|_| ())
}

/// The same with a given id. `then` completes the stored message before it goes out.
pub fn store_and_send_with(
    state: &AppState,
    session: &Session,
    id: String,
    content: &str,
    then: impl FnOnce(&Store) -> AppResult<()>,
) -> AppResult<()> {
    let created_at = now_ms();
    {
        let store = session.db.lock().expect("db lock");
        db::insert_message(
            &store.conn,
            &store.key,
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
        then(&store)?;
    }
    if let Some(ws) = state.ws_handle().filter(|ws| ws.is_connected()) {
        ws_client::send_envelope(session, &ws, id, content, created_at);
    }
    Ok(())
}

pub fn stored_message(session: &Session, id: &str) -> AppResult<MessageDto> {
    let store = session.db.lock().expect("db lock");
    db::get_message(&store.conn, &store.key, &session.username, id)?
        .ok_or_else(|| AppError::InvalidInput("The message is no longer here.".into()))
}

#[tauri::command]
pub fn send_message(state: State<'_, AppState>, content: String) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    let content = checked_content(&content)?;
    let id = store_and_send(&state, &session, &content)?;
    stored_message(&session, &id)
}

/// Change the text of one of your own messages, for both people.
#[tauri::command]
pub fn edit_message(state: State<'_, AppState>, id: String, content: String) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    let content = checked_content(&content)?;
    let current = stored_message(&session, &id)?;
    if current.direction != "out" || current.deleted || control::is_file(&current.content) {
        return Err(AppError::InvalidInput("Only your own text messages can be edited.".into()));
    }
    if current.content != content {
        store_and_send(&state, &session, &control::encode_edit(&id, &content))?;
    }
    stored_message(&session, &id)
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
        let waiting = files::row(&session, &id).is_ok_and(|row| !row.outgoing && !row.here);
        {
            let store = session.db.lock().expect("db lock");
            db::delete_here(&store.conn, &store.key, &id)?;
        }
        files::remove(&session.files, &id);
        // Otherwise the other person would wait forever for it to arrive.
        if waiting {
            send_control(&state, &session, &control::encode_file_state(&id, false))?;
        }
        return Ok(None);
    }
    if stored_message(&session, &id)?.direction != "out" {
        return Err(AppError::InvalidInput("Only your own messages can be deleted for everyone.".into()));
    }
    store_and_send(&state, &session, &control::encode_delete(&id))?;
    files::remove(&session.files, &id);
    stored_message(&session, &id).map(Some)
}

/// React to a message, or take the reaction back with an empty one.
#[tauri::command]
pub fn set_reaction(state: State<'_, AppState>, id: String, emoji: String) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    if !control::is_reaction(&emoji) {
        return Err(AppError::InvalidInput("This reaction cannot be sent.".into()));
    }
    let current = stored_message(&session, &id)?;
    if !current.deleted && current.my_reaction.unwrap_or_default() != emoji {
        store_and_send(&state, &session, &control::encode_reaction(&id, &emoji))?;
    }
    stored_message(&session, &id)
}

/// Pin a message for both people, or unpin it.
#[tauri::command]
pub fn set_pinned(state: State<'_, AppState>, id: String, pinned: bool) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    let current = stored_message(&session, &id)?;
    if !current.deleted && current.pinned != pinned {
        store_and_send(&state, &session, &control::encode_pin(&id, pinned))?;
    }
    stored_message(&session, &id)
}

/// Star a message on this computer only.
#[tauri::command]
pub fn set_starred(state: State<'_, AppState>, id: String, starred: bool) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    {
        let store = session.db.lock().expect("db lock");
        db::set_starred(&store.conn, &id, starred)?;
    }
    stored_message(&session, &id)
}

/// Every pinned or every starred message.
#[tauri::command]
pub fn list_marked(state: State<'_, AppState>, pinned: bool) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    let store = session.db.lock().expect("db lock");
    db::list_marked(&store.conn, &store.key, &session.username, pinned)
}

/// Let the other person see that you are typing. Only sent while they have the
/// chat open, so it costs next to nothing.
#[tauri::command]
pub fn send_typing(state: State<'_, AppState>) -> AppResult<()> {
    let session = state.current_session()?;
    if state.peer_presence() == PresenceState::ChatActive {
        if let Some(ws) = state.ws_handle().filter(|ws| ws.is_connected()) {
            ws.send(ClientFrame::ReadAck {
                to: session.peer_username.clone(),
                ids: vec![TYPING_ID.into()],
            });
        }
    }
    Ok(())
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
    shortcut::watch_panic_key(
        &app,
        state.device_settings().panic_key,
        parsed == PresenceState::ChatActive,
    );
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

/// Run slow work off the UI thread.
pub async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Delete the local conversation history and its automatic backups. Requires
/// password re-confirmation.
/// Never touches the peer's history.
#[tauri::command]
pub async fn delete_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
) -> AppResult<()> {
    let session = state.current_session()?;
    check_password(&app, &state, &password).await?;

    {
        let store = session.db.lock().expect("db lock");
        db::delete_all_messages(&store.conn)?;
    }
    files::remove_all(&session.files)?;
    auto_backup::delete_all(&app, &session.username)?;
    info!("local conversation history deleted");
    Ok(())
}

#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> AppResult<Option<String>> {
    if !is_allowed(&key) {
        return Err(AppError::InvalidInput(format!("unknown setting {key:?}")));
    }
    let session = state.current_session()?;
    let store = session.db.lock().expect("db lock");
    db::get_setting(&store.conn, &key)
}

/// Whether desktop notifications are enabled on THIS device. Device-local,
/// never synchronized; readable without a session (works while locked).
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
    let settings = state.device_settings();
    let last_backup = auto_backup::newest(&app)
        .and_then(|file| file.metadata().ok()?.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since| since.as_millis() as i64);
    DeviceOptions {
        close_to_tray: settings.close_to_tray,
        lock_with_system: settings.lock_with_system,
        start_with_system: app.autolaunch().is_enabled().unwrap_or(false),
        hide_from_capture: settings.hide_from_capture,
        decoy_terminal: settings.decoy_terminal,
        auto_backup: settings.auto_backup,
        last_backup,
        panic_key: settings.panic_key,
        pin: state.current_session().is_ok_and(|session| pin::is_set(&session)),
    }
}

#[tauri::command]
pub fn set_panic_key(app: AppHandle, state: State<'_, AppState>, key: PanicKey) {
    update_settings(&app, |s| s.panic_key = key);
    let chat_open = state.local_presence() == PresenceState::ChatActive;
    shortcut::watch_panic_key(&app, key, chat_open);
}

#[tauri::command]
pub fn set_close_to_tray(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.close_to_tray = enabled);
}

#[tauri::command]
pub fn set_lock_with_system(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.lock_with_system = enabled);
}

#[tauri::command]
pub fn set_hide_from_capture(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.hide_from_capture = enabled);
    window::apply_capture_setting(&app);
}

#[tauri::command]
pub fn set_decoy_terminal(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.decoy_terminal = enabled);
}

#[tauri::command]
pub fn set_auto_backup(app: AppHandle, enabled: bool) {
    update_settings(&app, |s| s.auto_backup = enabled);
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
    if !is_allowed(&key) {
        return Err(AppError::InvalidInput(format!("unknown setting {key:?}")));
    }
    if value.len() > 256 {
        return Err(AppError::InvalidInput("setting value too long".into()));
    }
    let session = state.current_session()?;
    let store = session.db.lock().expect("db lock");
    db::set_setting(&store.conn, &key, &value)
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
pub fn remember_saved(state: &AppState, path: std::path::PathBuf) -> String {
    let shown = path.display().to_string();
    *state.last_saved.lock().expect("state lock") = Some(path);
    shown
}

/// A file of this app that can be shown in the file manager.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OwnFile {
    /// The one that was saved last.
    Saved,
    /// The newest automatic backup.
    Backup,
    Log,
}

#[tauri::command]
pub fn show_file(app: AppHandle, state: State<'_, AppState>, file: OwnFile) -> AppResult<()> {
    let path = match file {
        OwnFile::Saved => state.last_saved.lock().expect("state lock").clone(),
        OwnFile::Backup => auto_backup::newest(&app),
        OwnFile::Log => log_file::path(),
    };
    let path = path.ok_or_else(|| AppError::InvalidInput("There is no file yet.".into()))?;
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
    check_password(&app, &state, &password).await?;
    let dir = setup::save_dir(&app)?;
    let path = run_blocking(move || {
        let messages = {
            let store = session.db.lock().expect("db lock");
            db::export_messages(&store.conn, &store.key)?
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
        let store = &mut *session.db.lock().expect("db lock");
        db::import_messages(
            &mut store.conn,
            &store.key,
            &session.username,
            &session.peer_username,
            &messages,
        )
    })
    .await
}

/// A file that goes along with an exported chat.
#[derive(serde::Deserialize)]
pub struct ExportedFile {
    id: String,
    name: String,
}

/// Save the chat as a text that anyone can read, with the files next to it. The window
/// decides what goes in (see shared/exportChat.ts). Returns the folder.
#[tauri::command]
pub async fn export_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
    text: String,
    files: Vec<ExportedFile>,
) -> AppResult<String> {
    let session = state.current_session()?;
    check_password(&app, &state, &password).await?;
    let parent = setup::save_dir(&app)?;
    let folder = run_blocking(move || {
        let folder = parent.join(format!("chat-{}-{}", session.peer_username, db::file_stamp()?));
        let write = || -> AppResult<()> {
            let files_folder = folder.join("files");
            std::fs::create_dir_all(if files.is_empty() { &folder } else { &files_folder })?;
            std::fs::write(folder.join("chat.txt"), &text)?;
            for file in &files {
                let row = files::row(&session, &file.id)?;
                if row.here {
                    files::export(&session.files, &file.id, &row, &files_folder.join(files::safe_name(&file.name)))?;
                }
            }
            Ok(())
        };
        // Nothing readable stays behind when it did not work.
        write().inspect_err(|_| drop(std::fs::remove_dir_all(&folder)))?;
        Ok(folder)
    })
    .await?;
    Ok(remember_saved(&state, folder))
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

/// The same, with the path of the file as it was typed.
#[tauri::command]
pub fn import_setup_file(app: AppHandle, state: State<'_, AppState>, path: String) -> AppResult<()> {
    use_account(&state, setup::import_path(&app, &path)?);
    Ok(())
}

/// Close the window, which only hides it when the tray icon is in use.
#[tauri::command]
pub fn close_window(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Err(e) = window.close() {
            warn!("cannot close the window: {e}");
        }
    }
}
