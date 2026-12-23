//! Long-lived WebSocket client connecting the app to the relay.
//!
//! Runs from process start (so presence works before login) until exit.
//! Reconnects automatically with exponential backoff; a network failure
//! never surfaces as anything worse than "peer offline" in the UI.
//!
//! Incoming ciphertext is decrypted with the conversation key, sealed with
//! the database key, stored, and only then acknowledged with `Stored` — the
//! relay deletes its copy the moment that ack arrives.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tracing::{info, warn};

use terminalchat_proto::{
    to_json, ClientFrame, Envelope, PresenceState, ServerFrame, PROTOCOL_VERSION,
};

use crate::config::LoadedConfig;
use crate::crypto;
use crate::db;
use crate::notifications;
use crate::state::{AppState, WsHandle};

pub const EVT_CONNECTION: &str = "tc:connection";
pub const EVT_MESSAGE: &str = "tc:message";
pub const EVT_STATUS: &str = "tc:status";
pub const EVT_PEER_PRESENCE: &str = "tc:peer-presence";

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const PING_INTERVAL: Duration = Duration::from_secs(30);
const MAX_BACKOFF_SECS: u64 = 30;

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
                warn!("websocket task idle, configuration unavailable: {e}");
                tokio::time::sleep(Duration::from_secs(10)).await;
                continue;
            }
        };

        match serve_connection(&app, &config, &mut rx, &connected).await {
            Ok(()) => {
                attempt = 0;
            }
            Err(e) => {
                warn!("relay connection ended: {e}");
            }
        }

        // Connection is down: reflect it everywhere.
        connected.store(false, Ordering::SeqCst);
        let state = app.state::<AppState>();
        state.set_peer_presence(PresenceState::Offline);
        let _ = app.emit(EVT_CONNECTION, ConnectionEvent { connected: false });
        let _ = app.emit(
            EVT_PEER_PRESENCE,
            PeerPresenceEvent { state: PresenceState::Offline.as_str(), last_seen: peer_last_seen(&app) },
        );

        attempt = attempt.saturating_add(1);
        let delay = (1u64 << attempt.min(5)).min(MAX_BACKOFF_SECS);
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
    let (ws, _) = tokio_tungstenite::connect_async(url.as_str())
        .await
        .map_err(|e| format!("dial {url} failed: {e}"))?;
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
        Ok(ServerFrame::Welcome { peer_presence, .. }) => {
            info!("relay connection established ({url})");
            connected.store(true, Ordering::SeqCst);
            let state = app.state::<AppState>();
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
            let has_session = state.session.lock().expect("state lock").is_some();
            if has_session {
                sink.send(WsMessage::Text(to_json(&ClientFrame::Ready)))
                    .await
                    .map_err(|e| format!("ready send failed: {e}"))?;
                flush_pending(app);
            }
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
    loop {
        tokio::select! {
            outgoing = rx.recv() => {
                match outgoing {
                    Some(frame) => {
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
                let text = match msg {
                    WsMessage::Text(t) => t,
                    WsMessage::Close(_) => return Err("relay sent close".into()),
                    WsMessage::Ping(_) | WsMessage::Pong(_) => continue,
                    _ => continue,
                };
                match serde_json::from_str::<ServerFrame>(&text) {
                    Ok(frame) => {
                        if let Some(fatal) = handle_server_frame(app, frame) {
                            return Err(fatal);
                        }
                    }
                    Err(e) => warn!("ignoring malformed relay frame: {e}"),
                }
            }
            _ = ping.tick() => {
                sink.send(WsMessage::Text(to_json(&ClientFrame::Ping)))
                    .await
                    .map_err(|e| format!("ping failed: {e}"))?;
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
            apply_status_upgrade(app, vec![id], db::STATUS_SENT);
            None
        }
        ServerFrame::Delivered { ids } => {
            apply_status_upgrade(app, ids, db::STATUS_DELIVERED);
            None
        }
        ServerFrame::Read { ids, .. } => {
            apply_status_upgrade(app, ids, db::STATUS_READ);
            None
        }

        ServerFrame::Message { from, envelope } => {
            handle_incoming_message(app, from, envelope);
            None
        }

        ServerFrame::Notify => {
            let state = app.state::<AppState>();
            if state.local_presence() != PresenceState::ChatActive && state.notifications_enabled() {
                notifications::notify_activity(app);
            }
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
                // Non-fatal, informational errors.
                "queue_full" => None,
                // Everything else (auth_failed, replaced, protocol) tears
                // the connection down; the outer loop backs off and retries.
                _ => Some(format!("relay error: {code}")),
            }
        }
    }
}

/// Upgrade outgoing-message statuses and notify the frontend.
fn apply_status_upgrade(app: &AppHandle, ids: Vec<String>, status: i64) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let changed = {
        let conn = session.db.lock().expect("db lock");
        match db::upgrade_status(&conn, &ids, status) {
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
///   * `from == peer`  — a genuine incoming message from the other person.
///   * `from == me`     — an *echo* of a message I sent from ANOTHER of my own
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

    // Content-free notification for genuine incoming messages only (never for
    // an echo of something I typed myself), and only when not in the chat.
    if !is_echo
        && state.local_presence() != PresenceState::ChatActive
        && state.notifications_enabled()
    {
        notifications::notify_activity(app);
    }

    let ws = state.ws_handle();

    let decrypt = || -> Result<String, String> {
        let nonce = crypto::b64_decode(&envelope.nonce).map_err(|e| e.to_string())?;
        let ciphertext = crypto::b64_decode(&envelope.ciphertext).map_err(|e| e.to_string())?;
        let aad = crypto::transport_aad(&from, recipient, &envelope.id, envelope.sent_at);
        let plaintext = crypto::aead_decrypt(&session.conv_key, &nonce, &ciphertext, &aad)
            .map_err(|e| e.to_string())?;
        String::from_utf8(plaintext).map_err(|_| "message is not valid UTF-8".into())
    };

    let content = match decrypt() {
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

    let in_chat = state.local_presence() == PresenceState::ChatActive;
    // An echo is already accepted+delivered by the relay, so it is at least
    // "sent"; its ticks are then upgraded by the same Delivered/Read receipts
    // the relay broadcasts to all of the sender's devices.
    let status = if is_echo { db::STATUS_SENT } else { db::STATUS_PENDING };
    let inserted = {
        let conn = session.db.lock().expect("db lock");
        db::insert_message(
            &conn,
            &session.db_key,
            &envelope.id,
            &from,
            recipient,
            &content,
            envelope.sent_at,
            status,
            is_echo || in_chat,
        )
    };
    match inserted {
        Ok(is_new) => {
            // Confirm storage for BOTH genuine messages and echoes: the relay
            // holds each message until every device (including your other ones)
            // has stored it, so every device that stores must acknowledge. Only
            // a genuine incoming message gets a read receipt, and only when the
            // chat is open — an echo is your own message.
            if let Some(ws) = &ws {
                ws.send(ClientFrame::Stored { ids: vec![envelope.id.clone()] });
                if !is_echo && in_chat {
                    ws.send(ClientFrame::ReadAck {
                        to: from.clone(),
                        ids: vec![envelope.id.clone()],
                    });
                }
            }
            if is_new {
                let _ = app.emit(
                    EVT_MESSAGE,
                    db::MessageDto {
                        id: envelope.id,
                        direction: if is_echo { "out" } else { "in" }.into(),
                        content,
                        timestamp: envelope.sent_at,
                        status,
                    },
                );
            }
        }
        Err(e) => {
            // Storage failed: do NOT ack; the relay will redeliver later.
            warn!("failed to store incoming message {}: {e}", envelope.id);
        }
    }
}

/// Re-send every outgoing message the relay has not yet accepted.
pub fn flush_pending(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let Some(ws) = state.ws_handle() else { return };

    let pending = {
        let conn = session.db.lock().expect("db lock");
        match db::pending_outgoing(&conn, &session.db_key, &session.username) {
            Ok(p) => p,
            Err(e) => {
                warn!("cannot read pending messages: {e}");
                return;
            }
        }
    };
    for (id, content, created_at) in pending {
        let aad = crypto::transport_aad(&session.username, &session.peer_username, &id, created_at);
        match crypto::aead_encrypt(&session.conv_key, content.as_bytes(), &aad) {
            Ok((nonce, ciphertext)) => {
                ws.send(ClientFrame::Send {
                    to: session.peer_username.clone(),
                    envelope: Envelope {
                        id,
                        nonce: crypto::b64_encode(&nonce),
                        ciphertext: crypto::b64_encode(&ciphertext),
                        sent_at: created_at,
                    },
                });
            }
            Err(e) => warn!("cannot re-encrypt pending message {id}: {e}"),
        }
    }
}

/// Persist "peer last seen" when a session is available.
fn record_peer_last_seen(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(session) = state.current_session() else { return };
    let conn = session.db.lock().expect("db lock");
    if let Err(e) = db::set_setting(&conn, "peer_last_seen", &now_ms().to_string()) {
        warn!("cannot persist peer last seen: {e}");
    }
}

/// Read "peer last seen" if a session is available.
pub fn peer_last_seen(app: &AppHandle) -> Option<i64> {
    let state = app.state::<AppState>();
    let session = state.current_session().ok()?;
    let conn = session.db.lock().expect("db lock");
    db::get_setting(&conn, "peer_last_seen")
        .ok()
        .flatten()
        .and_then(|v| v.parse().ok())
}
