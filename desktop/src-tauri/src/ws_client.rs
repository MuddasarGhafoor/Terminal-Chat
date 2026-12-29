//! Long-lived WebSocket client connecting the app to the relay.
//!
//! Runs from process start (so presence works before login) until exit.
//! Reconnects automatically with exponential backoff; a network failure
//! never surfaces as anything worse than "peer offline" in the UI.
//!
//! Incoming ciphertext is opened with the key of this device, sealed with
//! the database key, stored, and only then acknowledged with `Stored` - the
//! relay deletes its copy the moment that ack arrives.
//!
//! Outgoing messages stay marked "needs sending" in the database until the
//! relay accepts them. The relay keeps its queue in RAM, so after it restarts
//! everything unread is sent once more; the other app ignores what it has.
//!
//! A relay that is full refuses messages. They stay "needs sending" too, and the
//! oldest one is offered again with every ping until there is room.
//!
//! Read receipts have no answer of their own. The relay handles frames in order,
//! so the answer to a later ping proves that it has them (see `ReceiptTracker`).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tracing::{info, warn};

use terminalchat_proto::{
    to_json, ClientFrame, Envelope, PresenceState, ServerFrame, PROTOCOL_VERSION, SIGNAL_PREFIX,
    TYPING_ID,
};

use crate::badge::{self, Unread};
use crate::config::LoadedConfig;
use crate::commands;
use crate::control::{self, Control};
use crate::crypto;
use crate::db;
use crate::files;
use crate::keys::{self, Opened};
use crate::notifications;
use crate::state::{AppState, Session, WsHandle};

pub const EVT_CONNECTION: &str = "tc:connection";
pub const EVT_MESSAGE: &str = "tc:message";
/// A stored message was changed: edited, deleted, reacted to or pinned.
pub const EVT_UPDATED: &str = "tc:updated";
pub const EVT_STATUS: &str = "tc:status";
pub const EVT_PEER_PRESENCE: &str = "tc:peer-presence";
pub const EVT_TYPING: &str = "tc:typing";
/// The other app says something that is needed to connect directly.
pub const EVT_SIGNAL: &str = "tc:signal";
/// How many messages wait because the relay is full; 0 when there is room again.
pub const EVT_WAITING: &str = "tc:waiting";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const PING_INTERVAL: Duration = Duration::from_secs(30);
const MAX_BACKOFF_SECS: u64 = 30;
/// Every half hour, see whether it is time for a new key.
const KEY_CHECK_PINGS: u32 = 60;

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ConnectionEvent {
    connected: bool,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct StatusEvent {
    ids: Vec<String>,
    status: i64,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PeerPresenceEvent {
    state: &'static str,
    last_seen: Option<i64>,
}

/// Finds out which read receipts the relay has. One written to a connection that
/// is already dead (a laptop that has just woken up) is lost without an error, so
/// only the answer to a ping sent after it counts. Lives as long as a connection.
#[derive(Default)]
struct ReceiptTracker {
    pings: u64,
    pongs: u64,
    /// The ping whose answer confirms them, and the ids of the messages.
    sent: VecDeque<(u64, Vec<String>)>,
}

impl ReceiptTracker {
    fn sending(&mut self, frame: &ClientFrame) {
        match frame {
            ClientFrame::Ping => self.pings += 1,
            ClientFrame::ReadAck { ids, .. }
                if *ids != [TYPING_ID] && !ids.iter().any(|id| id.starts_with(SIGNAL_PREFIX)) =>
            {
                self.sent.push_back((self.pings + 1, ids.clone()));
            }
            _ => {}
        }
    }

    /// A ping was answered. Returns the messages whose receipts have arrived.
    fn answered(&mut self) -> Vec<String> {
        self.pongs += 1;
        let mut arrived = Vec::new();
        while self.sent.front().is_some_and(|(ping, _)| *ping <= self.pongs) {
            arrived.extend(self.sent.pop_front().into_iter().flat_map(|(_, ids)| ids));
        }
        arrived
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Spawn the client task and return its handle.
pub fn spawn(app: AppHandle) -> WsHandle {
    let (tx, rx) = mpsc::unbounded_channel::<ClientFrame>();
    let connected = Arc::new(AtomicBool::new(false));
    let handle = WsHandle { tx, connected: Arc::clone(&connected) };
    tauri::async_runtime::spawn(run(app, rx, connected));
    handle
}

async fn run(
    app: AppHandle,
    mut rx: mpsc::UnboundedReceiver<ClientFrame>,
    connected: Arc<AtomicBool>,
) {
    let mut attempt: u32 = 0;
    loop {
        let config = match app.state::<AppState>().loaded_config() {
            Ok(c) => c,
            Err(e) => {
                info!("relay client waiting for an account: {e}");
                app.state::<AppState>().config_ready.notified().await;
                continue;
            }
        };

        let result = serve_connection(&app, &config, &mut rx, &connected).await;
        // A connection that worked starts the waiting times over.
        if connected.load(Ordering::SeqCst) {
            attempt = 0;
        }
        match result {
            Ok(()) => return, // app shutting down
            Err(e) => warn!("relay connection ended: {e}"),
        }

        // Connection is down: reflect it everywhere.
        connected.store(false, Ordering::SeqCst);
        let state = app.state::<AppState>();
        state.set_peer_presence(PresenceState::Offline);
        // Without a connection that is the reason for waiting, not a full relay.
        if state.relay_full.lock().expect("state lock").take().is_some() {
            let _ = app.emit(EVT_WAITING, 0);
        }
        let _ = app.emit(EVT_CONNECTION, ConnectionEvent { connected: false });
        let _ = app.emit(
            EVT_PEER_PRESENCE,
            PeerPresenceEvent { state: PresenceState::Offline.as_str(), last_seen: peer_last_seen(&app) },
        );

        let delay = (1u64 << attempt.min(5)).min(MAX_BACKOFF_SECS);
        attempt = attempt.saturating_add(1);
        tokio::time::sleep(Duration::from_secs(delay)).await;
    }
}

/// One full connection lifetime: dial, authenticate, pump frames.
async fn serve_connection(
    app: &AppHandle,
    config: &LoadedConfig,
    rx: &mut mpsc::UnboundedReceiver<ClientFrame>,
    connected: &Arc<AtomicBool>,
) -> Result<(), String> {
    let url = &config.config.relay_url;
    let (ws, _) = tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(url.as_str()))
        .await
        .map_err(|_| "connecting to the relay timed out".to_string())?
        .map_err(|e| format!("connecting to the relay failed: {e}"))?;
    // Frames left over from while we were offline are stale: messages are sent
    // from the database, and presence is reported again below.
    while rx.try_recv().is_ok() {}
    let (mut sink, mut stream) = ws.split();

    // Authenticate the socket.
    let hello = ClientFrame::Hello {
        version: PROTOCOL_VERSION,
        username: config.config.local_username.clone(),
        token: config.config.relay_token.clone(),
        device_id: app.state::<AppState>().device_id(),
    };
    sink.send(WsMessage::Text(to_json(&hello)))
        .await
        .map_err(|e| format!("hello send failed: {e}"))?;

    // Await Welcome.
    let welcome = tokio::time::timeout(HANDSHAKE_TIMEOUT, stream.next())
        .await
        .map_err(|_| "handshake timeout".to_string())?
        .ok_or_else(|| "socket closed during handshake".to_string())?
        .map_err(|e| format!("handshake read error: {e}"))?;
    let welcome_text = match welcome {
        WsMessage::Text(t) => t,
        other => return Err(format!("unexpected handshake frame: {other:?}")),
    };
    match serde_json::from_str::<ServerFrame>(&welcome_text) {
        Ok(ServerFrame::Welcome { peer_presence, relay_id, .. }) => {
            info!("relay connection established");
            let state = app.state::<AppState>();
            *state.relay_id.lock().expect("state lock") = relay_id;
            connected.store(true, Ordering::SeqCst);
            state.set_peer_presence(peer_presence);
            let _ = app.emit(EVT_CONNECTION, ConnectionEvent { connected: true });
            let _ = app.emit(
                EVT_PEER_PRESENCE,
                PeerPresenceEvent { state: peer_presence.as_str(), last_seen: peer_last_seen(app) },
            );

            // Report our presence and, if already authenticated, go Ready.
            let presence = state.local_presence();
            sink.send(WsMessage::Text(to_json(&ClientFrame::Presence { state: presence })))
                .await
                .map_err(|e| format!("presence send failed: {e}"))?;
            go_ready(app);
        }
        Ok(ServerFrame::Error { code, message }) => {
            // Auth/config problems retry slowly rather than hot-looping.
            tokio::time::sleep(Duration::from_secs(20)).await;
            return Err(format!("relay rejected connection: {code}: {message}"));
        }
        Ok(other) => return Err(format!("unexpected handshake frame: {other:?}")),
        Err(e) => return Err(format!("malformed welcome: {e}")),
    }

    // Main frame pump.
    let mut ping = tokio::time::interval(PING_INTERVAL);
    ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // Set by our ping, cleared by anything the relay sends. Still set at the
    // next ping means the connection is dead although no error was reported.
    let mut awaiting_reply = false;
    let mut receipts = ReceiptTracker::default();
    let mut pings: u32 = 0;
    loop {
        tokio::select! {
            outgoing = rx.recv() => {
                match outgoing {
                    Some(frame) => {
                        receipts.sending(&frame);
                        sink.send(WsMessage::Text(to_json(&frame)))
                            .await
                            .map_err(|e| format!("send failed: {e}"))?;
                    }
                    None => return Ok(()), // app shutting down
                }
            }
            incoming = stream.next() => {
                let msg = match incoming {
                    None => return Err("relay closed the connection".into()),
                    Some(Err(e)) => return Err(format!("read error: {e}")),
                    Some(Ok(m)) => m,
                };
                awaiting_reply = false;
                let text = match msg {
                    WsMessage::Text(t) => t,
                    WsMessage::Close(_) => return Err("relay sent close".into()),
                    WsMessage::Ping(_) | WsMessage::Pong(_) => continue,
                    _ => continue,
                };
                match serde_json::from_str::<ServerFrame>(&text) {
                    Ok(ServerFrame::Pong) => confirm_read_receipts(app, &receipts.answered()),
                    Ok(frame) => {
                        if let Some(fatal) = handle_server_frame(app, frame) {
                            return Err(fatal);
                        }
                    }
                    Err(e) => warn!("ignoring malformed relay frame: {e}"),
                }
            }
            _ = ping.tick() => {
                if awaiting_reply {
                    return Err("the relay stopped answering".into());
                }
                awaiting_reply = true;
                receipts.sending(&ClientFrame::Ping);
                sink.send(WsMessage::Text(to_json(&ClientFrame::Ping)))
                    .await
                    .map_err(|e| format!("ping failed: {e}"))?;
                if app.state::<AppState>().relay_full.lock().expect("state lock").is_some() {
                    offer_waiting(app);
                }
                pings += 1;
                if pings % KEY_CHECK_PINGS == 0 {
                    if let Ok(session) = app.state::<AppState>().current_session() {
                        renew_keys(app, &session);
                    }
                }
            }
        }
    }
}

/// Handle one relay frame. Returns Some(reason) for fatal conditions that
/// must tear down the connection.
fn handle_server_frame(app: &AppHandle, frame: ServerFrame) -> Option<String> {
    match frame {
        ServerFrame::Welcome { .. } | ServerFrame::Pong => None,

        ServerFrame::Receipt { id } => {
            if let Ok(session) = app.state::<AppState>().current_session() {
                let store = session.db.lock().expect("db lock");
                if let Err(e) = db::mark_sent(&store.conn, &id) {
                    warn!("cannot mark message as sent: {e}");
                }
            }
            relay_took(app, &id);
            apply_status_upgrade(app, vec![id], db::STATUS_SENT);
            None
        }
        ServerFrame::Delivered { ids } => {
            apply_status_upgrade(app, ids, db::STATUS_DELIVERED);
            None
        }
        ServerFrame::Read { ids, .. } if ids == [TYPING_ID] => {
            let _ = app.emit(EVT_TYPING, ());
            None
        }
        ServerFrame::Read { ids, .. } => {
            // Signals from before the login come together with receipts.
            let (signals, ids): (Vec<_>, Vec<_>) = ids.into_iter().partition(|id| id.starts_with(SIGNAL_PREFIX));
            for signal in signals {
                receive_signal(app, &signal);
            }
            apply_status_upgrade(app, ids, db::STATUS_READ);
            None
        }

        ServerFrame::Message { from, envelope } => {
            handle_incoming_message(app, from, envelope);
            None
        }

        ServerFrame::Notify => {
            announce(app, Unread::Unknown);
            None
        }

        ServerFrame::PeerPresence { state: presence } => {
            let state = app.state::<AppState>();
            state.set_peer_presence(presence);
            if presence == PresenceState::Offline {
                record_peer_last_seen(app);
            }
            let _ = app.emit(
                EVT_PEER_PRESENCE,
                PeerPresenceEvent { state: presence.as_str(), last_seen: peer_last_seen(app) },
            );
            None
        }

        ServerFrame::Error { code, message } => {
            warn!("relay error frame: {code}: {message}");
            match code.as_str() {
                "queue_full" => {
                    app.state::<AppState>()
                        .relay_full
                        .lock()
                        .expect("state lock")
                        .get_or_insert_with(String::new);
                    report_waiting(app);
                    None
                }
                // Everything else (auth_failed, replaced, protocol) tears
                // the connection down; the outer loop backs off and retries.
                _ => Some(format!("relay error: {code}")),
            }
        }
    }
}

/// Binds a signal to who says it to whom.
pub fn signal_aad(from: &str, to: &str) -> Vec<u8> {
    format!("signal|{from}|{to}").into_bytes()
}

fn receive_signal(app: &AppHandle, id: &str) {
    let Ok(session) = app.state::<AppState>().current_session() else { return };
    let text = crypto::b64_decode(&id[SIGNAL_PREFIX.len()..]).and_then(|sealed| {
        let (nonce, sealed) = sealed.split_at(sealed.len().min(12));
        let aad = signal_aad(&session.peer_username, &session.username);
        crypto::aead_decrypt(&session.conv_key, nonce, sealed, &aad)
    });
    match text.map(String::from_utf8) {
        Ok(Ok(text)) => {
            let _ = app.emit(EVT_SIGNAL, text);
        }
        _ => warn!("ignoring a signal that cannot be opened"),
    }
}

/// Show a stored message that has changed.
pub fn show_change(app: &AppHandle, message: db::MessageDto) {
    let _ = app.emit(EVT_UPDATED, message);
}

/// Tell the UI how many messages wait for room on the relay. Returns the number.
fn report_waiting(app: &AppHandle) -> i64 {
    let Ok(session) = app.state::<AppState>().current_session() else { return 0 };
    let count = {
        let store = session.db.lock().expect("db lock");
        db::unsent_count(&store.conn, &session.username)
    };
    match count {
        Ok(count) => {
            let _ = app.emit(EVT_WAITING, count);
            count
        }
        Err(e) => {
            warn!("cannot count the waiting messages: {e}");
            0
        }
    }
}

/// Offer the oldest waiting message to a relay that was full.
fn offer_waiting(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let Some(ws) = state.ws_handle() else { return };
    let oldest = {
        let store = session.db.lock().expect("db lock");
        db::unsent(&store.conn, &store.key, &session.username, Some(1))
    };
    match oldest.map(|mut messages| messages.pop()) {
        Ok(Some(m)) => {
            *state.relay_full.lock().expect("state lock") = Some(m.id.clone());
            send_envelope(&session, &ws, m.id, &m.content, m.created_at);
        }
        Ok(None) => {
            *state.relay_full.lock().expect("state lock") = None;
            let _ = app.emit(EVT_WAITING, 0);
        }
        Err(e) => warn!("cannot read the waiting messages: {e}"),
    }
}

/// The relay took a message. If it was full and this is the one that was offered,
/// there is room again, so the next one follows.
fn relay_took(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    let Some(offered) = state.relay_full.lock().expect("state lock").clone() else { return };
    if report_waiting(app) == 0 {
        *state.relay_full.lock().expect("state lock") = None;
    } else if offered == id {
        offer_waiting(app);
    }
}

/// Upgrade outgoing-message statuses and notify the frontend.
fn apply_status_upgrade(app: &AppHandle, ids: Vec<String>, status: i64) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let changed = {
        let store = session.db.lock().expect("db lock");
        match db::upgrade_status(&store.conn, &ids, status) {
            Ok(changed) => changed,
            Err(e) => {
                warn!("status upgrade failed: {e}");
                return;
            }
        }
    };
    if !changed.is_empty() {
        let _ = app.emit(EVT_STATUS, StatusEvent { ids: changed, status });
    }
}

/// Decrypt, store, acknowledge and surface one relay `Message`.
///
/// Two shapes arrive here:
///   * `from == peer`  - a genuine incoming message from the other person.
///   * `from == me`     - an *echo* of a message I sent from ANOTHER of my own
///     devices (desktop + phone signed in as the same user). All my devices
///     share one keypair, so this device can decrypt it too; it is stored as
///     an OUTGOING message so both devices show the same history.
fn handle_incoming_message(app: &AppHandle, from: String, envelope: Envelope) {
    let state = app.state::<AppState>();

    let Ok(session) = state.current_session() else {
        // Not authenticated: cannot decrypt or store. The relay keeps the
        // message queued and will redeliver after `Ready`.
        return;
    };

    // Classify the message. The two participants are `me` and `peer`; the
    // recipient in the transport AAD is always the participant that is not the
    // sender, which is what makes a self-echo decrypt correctly.
    let is_echo = from == session.username;
    let recipient = if is_echo { &session.peer_username } else { &session.username };
    if !is_echo && from != session.peer_username {
        warn!("dropping message from unexpected sender {from:?}");
        return;
    }

    let ws = state.ws_handle();

    let opened = {
        let aad = crypto::transport_aad(&from, recipient, &envelope.id, envelope.sent_at);
        let store = session.db.lock().expect("db lock");
        keys::open(&store, &session.conv_key, &envelope.nonce, &envelope.ciphertext, &aad)
    };
    let content = match opened {
        Ok(Opened::Text(text)) => String::from_utf8(text).map_err(|_| "it is not valid UTF-8".to_string()),
        Ok(Opened::NotForThisDevice) => {
            ask_again(app, &session, &envelope.id);
            if let Some(ws) = ws {
                ws.send(ClientFrame::Stored { ids: vec![envelope.id] });
            }
            return;
        }
        Err(e) => Err(e.to_string()),
    };
    let content = match content {
        Ok(content) => content,
        Err(e) => {
            // Authentication failure means tampering or corruption. Purge a
            // genuine incoming message from the relay so it cannot be replayed
            // forever. An echo is not queued for us, so nothing to purge.
            warn!("rejecting undecryptable message {}: {e}", envelope.id);
            if let (false, Some(ws)) = (is_echo, ws) {
                ws.send(ClientFrame::Stored { ids: vec![envelope.id] });
            }
            return;
        }
    };

    // What the apps say to each other is not kept, only what it brings.
    let service = control::parse(&content).filter(|change| change.is_service());
    let (stored, read) = match service {
        None => match store_incoming(app, &session, is_echo, &envelope.id, &content, envelope.sent_at) {
            Some(incoming) => (vec![envelope.id], incoming),
            None => return,
        },
        Some(change) => {
            let mut incoming = Incoming::default();
            match change {
                Control::Key { device, key } => learn_key(app, &session, &from, device, &key),
                Control::AskAgain { target } => send_again(app, &session, target),
                Control::Again { target, created_at, content } => {
                    match store_incoming(app, &session, is_echo, target, content, created_at) {
                        Some(again) => incoming = again,
                        None => return,
                    }
                }
                _ => {}
            }
            if !is_echo {
                incoming.read.push(envelope.id.clone());
            }
            (vec![envelope.id], incoming)
        }
    };

    // Confirm storage for BOTH genuine messages and echoes: the relay holds
    // each message until every device (including your other ones) has stored it.
    // The read receipt goes first. If the connection breaks before the relay has
    // both, it delivers the message again, and that repeats the receipt.
    if let Some(ws) = &ws {
        if !read.read.is_empty() {
            ws.send(ClientFrame::ReadAck { to: from, ids: read.read.clone() });
        }
        ws.send(ClientFrame::Stored { ids: stored });
    }
    show_incoming(app, &session, is_echo, read);
}

/// What a stored message leads to.
#[derive(Default)]
struct Incoming {
    /// The ids of messages that need a read receipt.
    read: Vec<String>,
    /// What to show, when something is new. Of a change, that is the changed message.
    shown: Option<db::MessageDto>,
    is_new: bool,
    is_change: bool,
}

/// Store a message or a change from another device. None when that failed; then the
/// relay keeps it and delivers it again.
fn store_incoming(
    app: &AppHandle,
    session: &Session,
    is_echo: bool,
    id: &str,
    content: &str,
    created_at: i64,
) -> Option<Incoming> {
    // Changes to a message are not something to read: they count as read as soon
    // as they are stored, which also tells the sender they have arrived.
    let is_change = control::is_control(content);
    let read_now = !is_echo && (is_change || app.state::<AppState>().is_reading());
    // An echo is already accepted+delivered by the relay, so it is at least
    // "sent"; its ticks are then upgraded by the same Delivered/Read receipts
    // the relay broadcasts to all of the sender's devices.
    let status = if is_echo { db::STATUS_SENT } else { db::STATUS_PENDING };
    let (me, peer) = (session.username.as_str(), session.peer_username.as_str());
    let (sender, recipient) = if is_echo { (me, peer) } else { (peer, me) };

    let stored = (|| {
        let store = session.db.lock().expect("db lock");
        let is_new = db::insert_message(
            &store.conn,
            &store.key,
            &db::NewMessage {
                id,
                sender,
                recipient,
                content,
                created_at,
                status,
                read_acked: is_echo || read_now,
                needs_send: false,
            },
        )?;
        // A message we have read before was sent again because our receipt got
        // lost, so repeat the receipt.
        let acknowledge = read_now || (!is_echo && db::is_read_acked(&store.conn, id)?);
        let change = control::parse(content);
        let shown_id = change.as_ref().map_or(id, |change| change.target());
        let shown = db::get_message(&store.conn, &store.key, me, shown_id)?;
        let read = if acknowledge { vec![id.to_string()] } else { Vec::new() };
        Ok::<_, crate::error::AppError>(Incoming { read, shown, is_new, is_change })
    })();
    // Storage failed: do NOT acknowledge.
    stored.inspect_err(|e| warn!("failed to store incoming message {id}: {e}")).ok()
}

/// Show what has arrived.
fn show_incoming(app: &AppHandle, session: &Session, is_echo: bool, incoming: Incoming) {
    if !incoming.is_new {
        return;
    }
    if !is_echo && !incoming.is_change {
        announce(app, Unread::Some(1));
    }
    if let Some(shown) = incoming.shown {
        if shown.deleted {
            files::remove(&session.files, &shown.id);
        }
        let _ = app.emit(if incoming.is_change { EVT_UPDATED } else { EVT_MESSAGE }, shown);
    }
}

// ---- Keys that change (see keys.rs) ----------------------------------------------

/// Make a new key when it is time, and tell the other devices.
fn renew_keys(app: &AppHandle, session: &Session) {
    let renewed = {
        let store = session.db.lock().expect("db lock");
        db::tidy_service(&store.conn, None, now_ms()).and_then(|_| keys::renew(&store, now_ms()))
    };
    match renewed {
        Ok(true) => announce_key(app, session),
        Ok(false) => {}
        Err(e) => warn!("cannot make a new key: {e}"),
    }
}

fn announce_key(app: &AppHandle, session: &Session) {
    let state = app.state::<AppState>();
    let device = state.device_id();
    let result = (|| {
        let key = {
            let store = session.db.lock().expect("db lock");
            db::tidy_service(&store.conn, Some(&device), now_ms())?;
            keys::announcement(&store)?
        };
        match key {
            Some(key) => commands::send_control(&state, session, &control::encode_key(&device, &key)?),
            None => Ok(()),
        }
    })();
    if let Err(e) = result {
        warn!("cannot announce the key of this device: {e}");
    }
}

/// Another device has a new key. One that is new here has to hear about ours too.
fn learn_key(app: &AppHandle, session: &Session, username: &str, device: &str, key: &keys::Announcement) {
    if device == app.state::<AppState>().device_id() {
        return;
    }
    let tell = {
        let store = session.db.lock().expect("db lock");
        keys::learn(&store, username, device, key)
    };
    match tell {
        Ok(true) => announce_key(app, session),
        Ok(false) => {}
        Err(e) => warn!("ignoring the key of another device: {e}"),
    }
}

/// A message was not sealed for this device. Whoever wrote it still has it.
fn ask_again(app: &AppHandle, session: &Session, id: &str) {
    let known = {
        let store = session.db.lock().expect("db lock");
        db::is_stored(&store.conn, id)
    };
    if matches!(known, Ok(false)) {
        info!("asking for message {id} again");
        if let Err(e) = commands::send_control(&app.state::<AppState>(), session, &control::encode_ask_again(id)) {
            warn!("cannot ask for a message again: {e}");
        }
    }
}

/// Another device could not open a message. Answer when it is one of ours.
fn send_again(app: &AppHandle, session: &Session, id: &str) {
    let result = (|| {
        let message = {
            let store = session.db.lock().expect("db lock");
            db::own_message(&store.conn, &store.key, &session.username, id)?
        };
        match message {
            Some(m) => {
                let content = control::encode_again(id, m.created_at, &m.content);
                commands::send_control(&app.state::<AppState>(), session, &content)
            }
            None => Ok(()),
        }
    })();
    if let Err(e) = result {
        warn!("cannot send a message again: {e}");
    }
}

/// Mark the icons and show a notification, both without the text, unless the
/// person is reading the chat.
fn announce(app: &AppHandle, new: Unread) {
    let state = app.state::<AppState>();
    if state.is_reading() {
        return;
    }
    badge::add(app, new);
    if state.device_settings().notifications_enabled {
        notifications::new_message(app);
    }
}

/// Tell the relay this device can store messages, and hand it everything that
/// is waiting. Called after login and after every reconnect; does nothing until
/// both a session and a connection exist.
pub fn go_ready(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let Some(ws) = state.ws_handle().filter(WsHandle::is_connected) else { return };
    ws.send(ClientFrame::Ready);
    renew_keys(app, &session);

    let relay_id = state.relay_id.lock().expect("state lock").clone();
    let unsent = (|| {
        let store = session.db.lock().expect("db lock");
        // An older relay sends no id, so every connection may be a new run.
        if relay_id.is_none() || db::get_setting(&store.conn, "relay_id")? != relay_id {
            db::resend_unread(&store.conn, &session.username)?;
            db::set_setting(&store.conn, "relay_id", relay_id.as_deref().unwrap_or(""))?;
        }
        db::unsent(&store.conn, &store.key, &session.username, None)
    })();
    match unsent {
        Ok(messages) => {
            for m in messages {
                send_envelope(&session, &ws, m.id, &m.content, m.created_at);
            }
        }
        Err(e) => warn!("cannot read unsent messages: {e}"),
    }
    send_read_receipts(app);
}

/// Seal one message for the other person and hand it to the relay.
pub fn send_envelope(session: &Session, ws: &WsHandle, id: String, content: &str, created_at: i64) {
    let aad = crypto::transport_aad(&session.username, &session.peer_username, &id, created_at);
    let sealed = if matches!(control::parse(content), Some(Control::Key { .. })) {
        // Public anyway, and for devices whose keys are not known yet.
        crypto::aead_encrypt(&session.conv_key, content.as_bytes(), &aad)
            .map(|(nonce, sealed)| (crypto::b64_encode(&nonce), crypto::b64_encode(&sealed)))
    } else {
        let store = session.db.lock().expect("db lock");
        keys::seal(&store.conn, &session.conv_key, &session.peer_username, content.as_bytes(), &aad)
    };
    match sealed {
        Ok((nonce, ciphertext)) => ws.send(ClientFrame::Send {
            to: session.peer_username.clone(),
            envelope: Envelope { id, nonce, ciphertext, sent_at: created_at },
        }),
        Err(e) => warn!("cannot encrypt message {id}: {e}"),
    }
}

/// Send read receipts for everything on screen that has none yet. They count as
/// sent once the relay has answered the ping behind them. Nothing happens while
/// the person is away or the relay is unreachable; this runs again when either
/// changes.
pub fn send_read_receipts(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.is_reading() {
        return;
    }
    badge::clear(app);
    let Ok(session) = state.current_session() else { return };
    let Some(ws) = state.ws_handle().filter(WsHandle::is_connected) else { return };
    let unread = {
        let store = session.db.lock().expect("db lock");
        db::unacked_incoming_ids(&store.conn, &session.username)
    };
    match unread {
        Ok(ids) if ids.is_empty() => {}
        Ok(ids) => {
            // The relay ignores receipts with more than 4096 ids.
            for chunk in ids.chunks(1000) {
                ws.send(ClientFrame::ReadAck { to: session.peer_username.clone(), ids: chunk.to_vec() });
            }
            ws.send(ClientFrame::Ping);
        }
        Err(e) => warn!("cannot read what needs a read receipt: {e}"),
    }
}

/// The relay has the read receipts for these messages.
fn confirm_read_receipts(app: &AppHandle, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    let Ok(session) = app.state::<AppState>().current_session() else { return };
    let store = session.db.lock().expect("db lock");
    if let Err(e) = db::mark_read_acked(&store.conn, ids) {
        warn!("cannot mark read receipts as sent: {e}");
    }
}

/// Persist "peer last seen" when a session is available.
fn record_peer_last_seen(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let store = session.db.lock().expect("db lock");
    if let Err(e) = db::set_setting(&store.conn, "peer_last_seen", &now_ms().to_string()) {
        warn!("cannot persist peer last seen: {e}");
    }
}

/// Read "peer last seen" if a session is available.
pub fn peer_last_seen(app: &AppHandle) -> Option<i64> {
    let state = app.state::<AppState>();
    let session = state.current_session().ok()?;
    let store = session.db.lock().expect("db lock");
    db::get_setting(&store.conn, "peer_last_seen")
        .ok()
        .flatten()
        .and_then(|v| v.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn receipt(id: &str) -> ClientFrame {
        ClientFrame::ReadAck { to: "beta".into(), ids: vec![id.into()] }
    }

    #[test]
    fn a_receipt_counts_only_after_a_later_ping_is_answered() {
        let mut tracker = ReceiptTracker::default();
        tracker.sending(&ClientFrame::Ping);
        tracker.sending(&receipt("m1"));
        tracker.sending(&receipt(TYPING_ID));
        // This answers the ping from before the receipt and proves nothing.
        assert!(tracker.answered().is_empty());
        tracker.sending(&ClientFrame::Ping);
        tracker.sending(&receipt("m2"));
        assert_eq!(tracker.answered(), ["m1"]);
        tracker.sending(&receipt("m3"));
        tracker.sending(&ClientFrame::Ping);
        assert_eq!(tracker.answered(), ["m2", "m3"]);
        assert!(tracker.sent.is_empty());
    }
}
