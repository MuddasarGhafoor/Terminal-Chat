//! Connection hub: tracks the two users, their live sockets, presence and the
//! in-memory (store-and-forward) message log.
//!
//! Multi-device: each user may have SEVERAL devices signed in at once (e.g. a
//! desktop and a phone). All of a user's devices share one identity/keypair, so
//! any of them can decrypt the conversation. Consequences:
//!   * a message is fanned out to every device of the recipient AND echoed to
//!     the sender's *other* devices (so what you type on your laptop also shows
//!     up on your phone),
//!   * a user's presence is the UNION of their devices - "online" if any device
//!     is connected, "offline" only when the last one drops,
//!   * a message is RETAINED until every known device of both users (except the
//!     one that sent it) has confirmed encrypted storage with `Stored`. Offline
//!     but previously-seen devices keep the message alive and receive it when
//!     they reconnect. Only when the last outstanding device stores it is the
//!     relay's copy deleted.
//!
//! "Known" means a device that has authenticated locally (sent `Ready`) at
//! least once since the relay started - i.e. a real, logged-in device with a
//! local store to sync to. A device that has not connected for 30 days is
//! forgotten (see [`Limits`]): otherwise an old phone or a removed install would
//! keep every message here until the queue is full. Since the relay keeps
//! everything in RAM, a restart forgets known devices and the message log
//! (clients re-establish state on reconnect); this is the documented trade-off
//! of a zero-persistence relay.
//!
//! All state is protected by a single std Mutex; the lock is never held across
//! an await point (outbound frames go through unbounded channels, which are
//! synchronous to send on).

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tracing::{info, warn};

use terminalchat_proto::{
    to_json, ClientFrame, Envelope, PresenceState, ServerFrame, MAX_FRAME_BYTES,
    MAX_QUEUE_PER_USER, PROTOCOL_VERSION,
};

use crate::config::RelayConfig;

/// How long a fresh socket may stay silent before sending Hello.
const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
/// Idle read timeout. Clients ping every 30 seconds, and answer our pings.
const READ_TIMEOUT: Duration = Duration::from_secs(120);
/// Defensive cap on simultaneous devices per user. A normal user has two
/// (desktop + phone); beyond this the oldest connection is evicted so a
/// misbehaving client cannot grow the connection list without bound.
const MAX_CONNS_PER_USER: usize = 8;

/// How much the relay holds on to, and for how long.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// A device that has not been connected for this long is no longer waited for.
    pub forget_device_after: Duration,
    /// Most messages kept for one recipient.
    pub queue_per_user: usize,
    /// How often a connection is pinged. A phone that sleeps cannot do that itself, but
    /// a ping wakes it for long enough to answer, which keeps the connection open.
    pub ping_every: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            forget_device_after: Duration::from_secs(30 * 24 * 60 * 60),
            queue_per_user: MAX_QUEUE_PER_USER,
            ping_every: Duration::from_secs(50),
        }
    }
}

/// A message parked in the conversation log. It is deleted only once every
/// target device (see [`fully_stored`]) has confirmed storage.
struct QueuedMessage {
    from: String,
    to: String,
    envelope: Envelope,
    /// The device that sent it; excluded from the set that must store it.
    sender_device: String,
    /// Device ids that have confirmed encrypted local storage of this message.
    stored_by: HashSet<String>,
    /// Whether a Delivered receipt was already issued for this message.
    delivered: bool,
}

/// A live, authenticated socket (one device).
struct Conn {
    id: u64,
    device_id: String,
    tx: mpsc::UnboundedSender<String>,
    presence: PresenceState,
    /// True once the client sent `Ready` (local user authenticated, able to
    /// decrypt and store). Messages and receipts are only pushed to ready
    /// connections; others get content-free `Notify` frames.
    ready: bool,
}

#[derive(Default)]
struct UserState {
    /// Every live device for this user. Empty means the user is offline.
    conns: Vec<Conn>,
    /// Device ids that have authenticated at least once since the relay
    /// started, and when each was last connected. A message must be stored by
    /// all of these before it is dropped.
    known_devices: HashMap<String, Instant>,
    /// Delivery receipts waiting for this user (for messages they sent).
    pending_delivered: Vec<String>,
    /// Read receipts waiting for this user (for messages they sent).
    pending_read: Vec<String>,
}

/// The whole mutable hub state, guarded by one Mutex.
#[derive(Default)]
struct HubState {
    users: HashMap<String, UserState>,
    /// The conversation-level store-and-forward log (both directions).
    messages: Vec<QueuedMessage>,
}

pub struct Hub {
    config: RelayConfig,
    limits: Limits,
    state: Mutex<HubState>,
    next_conn_id: AtomicU64,
    /// Random per run; see `ServerFrame::Welcome::relay_id`.
    relay_id: String,
}

impl Hub {
    pub fn new(config: RelayConfig) -> Self {
        Self::with_limits(config, Limits::default())
    }

    pub fn with_limits(config: RelayConfig, limits: Limits) -> Self {
        let mut users = HashMap::new();
        for user in &config.users {
            users.insert(user.username.clone(), UserState::default());
        }
        Hub {
            config,
            limits,
            state: Mutex::new(HubState { users, messages: Vec::new() }),
            next_conn_id: AtomicU64::new(1),
            relay_id: uuid::Uuid::new_v4().to_string(),
        }
    }

    /// Constant-time token check against the configured SHA-256 digest.
    fn authenticate(&self, username: &str, token: &str) -> bool {
        let Some(user) = self.config.find_user(username) else {
            return false;
        };
        let expected = match hex::decode(&user.token_sha256) {
            Ok(bytes) => bytes,
            Err(_) => return false,
        };
        let actual = Sha256::digest(token.as_bytes());
        expected.ct_eq(actual.as_slice()).into()
    }
}

fn send_to(conn: &Conn, frame: &ServerFrame) {
    // A failed send only means the writer task is gone; the reader loop will
    // observe the disconnect and clean up.
    let _ = conn.tx.send(to_json(frame));
}

/// Presence priority: a user is represented by their most "present" device.
fn presence_rank(p: PresenceState) -> u8 {
    match p {
        PresenceState::Offline => 0,
        PresenceState::TerminalOpen => 1,
        PresenceState::ChatActive => 2,
    }
}

/// The union presence of a user: the highest presence across their devices,
/// or Offline if they have none connected.
fn aggregate_presence(state: &UserState) -> PresenceState {
    state
        .conns
        .iter()
        .map(|c| c.presence)
        .max_by_key(|p| presence_rank(*p))
        .unwrap_or(PresenceState::Offline)
}

/// Send a frame to every device of `user`.
fn broadcast(state: &HubState, user: &str, frame: &ServerFrame) {
    if let Some(user) = state.users.get(user) {
        for conn in &user.conns {
            send_to(conn, frame);
        }
    }
}

/// Deliver `Delivered { ids }` to every ready device of `sender`; if none is
/// ready, park the ids so they flush when a device next goes Ready.
fn send_delivered(state: &mut HubState, sender: &str, ids: Vec<String>) {
    if ids.is_empty() {
        return;
    }
    let user = state.users.get_mut(sender).expect("known user");
    if user.conns.iter().any(|c| c.ready) {
        for conn in user.conns.iter().filter(|c| c.ready) {
            send_to(conn, &ServerFrame::Delivered { ids: ids.clone() });
        }
    } else {
        user.pending_delivered.extend(ids);
    }
}

/// Deliver `Read { ids, from }` to every ready device of `target`; if none is
/// ready, park the ids so they flush when a device next goes Ready.
fn send_read(state: &mut HubState, target: &str, ids: Vec<String>, from: &str) {
    if ids.is_empty() {
        return;
    }
    let user = state.users.get_mut(target).expect("known user");
    if user.conns.iter().any(|c| c.ready) {
        for conn in user.conns.iter().filter(|c| c.ready) {
            send_to(conn, &ServerFrame::Read { ids: ids.clone(), from: from.to_string() });
        }
    } else {
        user.pending_read.extend(ids);
    }
}

/// True when every device that must store `m` has done so: all known devices
/// of both participants, except the device that sent it. A message is never
/// considered fully stored until the recipient has at least one known device
/// (so a message for a peer who has never logged in is retained, not dropped).
fn fully_stored(users: &HashMap<String, UserState>, m: &QueuedMessage) -> bool {
    let to_known = &users.get(&m.to).expect("known user").known_devices;
    if to_known.is_empty() {
        return false;
    }
    let from_known = &users.get(&m.from).expect("known user").known_devices;
    to_known
        .keys()
        .chain(from_known.keys())
        .filter(|d| **d != m.sender_device)
        .all(|d| m.stored_by.contains(d))
}

/// Forget devices that stayed away too long, then drop every message whose
/// target devices have all confirmed storage. Someone whose only device was
/// forgotten loses nothing: without a known device their messages are kept.
fn prune_messages(state: &mut HubState, limits: &Limits) {
    let HubState { users, messages } = state;
    for UserState { conns, known_devices, .. } in users.values_mut() {
        known_devices.retain(|id, last_connected| {
            last_connected.elapsed() < limits.forget_device_after
                || conns.iter().any(|c| c.device_id == *id)
        });
    }
    messages.retain(|m| !fully_stored(users, m));
}

/// Accept, authenticate and serve one WebSocket connection.
pub async fn handle_connection(hub: Arc<Hub>, stream: TcpStream, addr: SocketAddr) -> Result<()> {
    let ws_config = WebSocketConfig {
        max_message_size: Some(MAX_FRAME_BYTES),
        max_frame_size: Some(MAX_FRAME_BYTES),
        ..Default::default()
    };
    let ws = tokio_tungstenite::accept_async_with_config(stream, Some(ws_config))
        .await
        .context("websocket handshake failed")?;
    let (mut sink, mut source) = ws.split();

    // --- Hello / authentication -------------------------------------------
    let hello = tokio::time::timeout(HELLO_TIMEOUT, source.next())
        .await
        .map_err(|_| anyhow!("timed out waiting for hello"))?
        .ok_or_else(|| anyhow!("socket closed before hello"))?
        .context("read error before hello")?;
    let hello_text = match hello {
        WsMessage::Text(t) => t,
        other => bail!("expected text hello frame, got {other:?}"),
    };
    let frame: ClientFrame =
        serde_json::from_str(&hello_text).context("malformed hello frame")?;
    let (username, token, version, device_id) = match frame {
        ClientFrame::Hello { version, username, token, device_id } => {
            (username, token, version, device_id)
        }
        _ => bail!("first frame must be hello"),
    };

    if version != PROTOCOL_VERSION {
        let _ = sink
            .send(WsMessage::Text(to_json(&ServerFrame::Error {
                code: "version_mismatch".into(),
                message: format!("relay speaks protocol v{PROTOCOL_VERSION}"),
            })))
            .await;
        bail!("protocol version mismatch from {addr}");
    }
    if device_id.trim().is_empty() || device_id.len() > 64 {
        let _ = sink
            .send(WsMessage::Text(to_json(&ServerFrame::Error {
                code: "bad_device".into(),
                message: "missing or invalid device id".into(),
            })))
            .await;
        bail!("invalid device id from {addr}");
    }
    if !hub.authenticate(&username, &token) {
        // Do not reveal whether the username or the token was wrong.
        let _ = sink
            .send(WsMessage::Text(to_json(&ServerFrame::Error {
                code: "auth_failed".into(),
                message: "authentication failed".into(),
            })))
            .await;
        bail!("authentication failed from {addr}");
    }
    let peer_username = hub
        .config
        .peer_of(&username)
        .expect("config always has exactly two users")
        .username
        .clone();

    // --- Register the connection ------------------------------------------
    let conn_id = hub.next_conn_id.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    {
        let mut state = hub.state.lock().expect("hub lock");

        // Presence of THIS user before the new device joins.
        let old_presence = aggregate_presence(state.users.get(&username).expect("known user"));
        let peer_presence = aggregate_presence(state.users.get(&peer_username).expect("known user"));

        let conn = Conn {
            id: conn_id,
            device_id: device_id.clone(),
            tx: tx.clone(),
            presence: PresenceState::TerminalOpen,
            ready: false,
        };
        send_to(
            &conn,
            &ServerFrame::Welcome {
                version: PROTOCOL_VERSION,
                peer_username: peer_username.clone(),
                peer_presence,
                relay_id: Some(hub.relay_id.clone()),
            },
        );

        {
            let user = state.users.get_mut(&username).expect("known user");
            // A reconnect from the same device supersedes its stale socket.
            user.conns.retain(|c| {
                if c.device_id == device_id {
                    send_to(
                        c,
                        &ServerFrame::Error {
                            code: "replaced".into(),
                            message: "reconnected from the same device".into(),
                        },
                    );
                    false
                } else {
                    true
                }
            });
            user.conns.push(conn);
            // It is back, so it is waited for again from now on.
            if let Some(last_connected) = user.known_devices.get_mut(&device_id) {
                *last_connected = Instant::now();
            }
            // Evict the oldest device if a client somehow exceeds the cap.
            while user.conns.len() > MAX_CONNS_PER_USER {
                let old = user.conns.remove(0);
                send_to(
                    &old,
                    &ServerFrame::Error {
                        code: "replaced".into(),
                        message: "too many connections for this user".into(),
                    },
                );
            }
        }

        // If this device still needs any stored-and-forwarded message, nudge it
        // with a content-free Notify so a desktop notification fires even in
        // terminal mode (it cannot decrypt yet, so no Message is sent until it
        // goes Ready).
        let has_pending = state.messages.iter().any(|m| {
            (m.to == username || m.from == username)
                && m.sender_device != device_id
                && !m.stored_by.contains(&device_id)
        });
        if has_pending {
            if let Some(conn) = state.users.get(&username).and_then(|u| u.conns.last()) {
                send_to(conn, &ServerFrame::Notify);
            }
        }

        // The user's terminal is now open: issue Delivered receipts for any
        // still-undelivered messages destined for them.
        issue_delivered_for_queued(&mut state, &username, &peer_username);

        // Tell the peer if our union presence changed (e.g. Offline -> online).
        let new_presence = aggregate_presence(state.users.get(&username).expect("known user"));
        if new_presence != old_presence {
            broadcast(&state, &peer_username, &ServerFrame::PeerPresence { state: new_presence });
        }
    }
    info!("{username} connected from {addr} (conn {conn_id}, device {device_id})");

    // --- Writer task -------------------------------------------------------
    let ping_every = hub.limits.ping_every;
    let writer = tokio::spawn(async move {
        let mut ping = tokio::time::interval_at(tokio::time::Instant::now() + ping_every, ping_every);
        loop {
            let message = tokio::select! {
                text = rx.recv() => match text {
                    Some(text) => WsMessage::Text(text),
                    None => break,
                },
                _ = ping.tick() => WsMessage::Ping(Vec::new()),
            };
            if sink.send(message).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });

    // --- Reader loop -------------------------------------------------------
    let result = read_loop(&hub, &username, &peer_username, conn_id, &device_id, &mut source).await;

    // --- Cleanup -----------------------------------------------------------
    {
        let mut state = hub.state.lock().expect("hub lock");
        let old_presence = aggregate_presence(state.users.get(&username).expect("known user"));
        let removed = {
            let user = state.users.get_mut(&username).expect("known user");
            let before = user.conns.len();
            user.conns.retain(|c| c.id != conn_id);
            if let Some(last_connected) = user.known_devices.get_mut(&device_id) {
                *last_connected = Instant::now();
            }
            user.conns.len() != before
        };
        if removed {
            // Only signal the peer if this drop actually lowered the union
            // presence (i.e. it was the user's last device).
            let new_presence = aggregate_presence(state.users.get(&username).expect("known user"));
            if new_presence != old_presence {
                broadcast(&state, &peer_username, &ServerFrame::PeerPresence { state: new_presence });
            }
        }
    }
    drop(tx);
    let _ = writer.await;
    info!("{username} disconnected (conn {conn_id})");
    result
}

/// Issue Delivered receipts for every queued-but-undelivered message addressed
/// to `recipient`; receipts go to `sender`'s ready devices (or into the
/// sender's pending list if none is ready).
fn issue_delivered_for_queued(state: &mut HubState, recipient: &str, sender: &str) {
    let ids: Vec<String> = state
        .messages
        .iter_mut()
        .filter(|m| m.to == recipient && !m.delivered)
        .map(|m| {
            m.delivered = true;
            m.envelope.id.clone()
        })
        .collect();
    send_delivered(state, sender, ids);
}

async fn read_loop(
    hub: &Arc<Hub>,
    username: &str,
    peer_username: &str,
    conn_id: u64,
    device_id: &str,
    source: &mut (impl StreamExt<Item = tokio_tungstenite::tungstenite::Result<WsMessage>> + Unpin),
) -> Result<()> {
    loop {
        let msg = match tokio::time::timeout(READ_TIMEOUT, source.next()).await {
            Err(_) => bail!("idle timeout"),
            Ok(None) => return Ok(()),
            Ok(Some(Err(e))) => return Err(anyhow!("websocket read error: {e}")),
            Ok(Some(Ok(msg))) => msg,
        };
        let text = match msg {
            WsMessage::Text(t) => t,
            WsMessage::Close(_) => return Ok(()),
            WsMessage::Ping(_) | WsMessage::Pong(_) => continue,
            WsMessage::Binary(_) => {
                warn!("{username}: binary frame ignored");
                continue;
            }
            _ => continue,
        };
        let frame: ClientFrame = match serde_json::from_str(&text) {
            Ok(f) => f,
            Err(e) => {
                warn!("{username}: malformed frame ignored: {e}");
                continue;
            }
        };
        handle_frame(hub, username, peer_username, conn_id, device_id, frame)?;
    }
}

/// Apply one client frame to the hub state. Returns Err only for fatal
/// protocol violations (which close the connection).
fn handle_frame(
    hub: &Arc<Hub>,
    username: &str,
    peer_username: &str,
    conn_id: u64,
    device_id: &str,
    frame: ClientFrame,
) -> Result<()> {
    let mut state = hub.state.lock().expect("hub lock");

    // Ignore frames from a connection that has already been cleaned up.
    let conn_exists = state
        .users
        .get(username)
        .map(|u| u.conns.iter().any(|c| c.id == conn_id))
        .unwrap_or(false);
    if !conn_exists {
        return Ok(());
    }

    match frame {
        ClientFrame::Hello { .. } => bail!("duplicate hello"),

        ClientFrame::Ping => {
            if let Some(conn) =
                state.users.get(username).and_then(|u| u.conns.iter().find(|c| c.id == conn_id))
            {
                send_to(conn, &ServerFrame::Pong);
            }
        }

        ClientFrame::Presence { state: presence } => {
            if presence == PresenceState::Offline {
                // Offline is derived from disconnection, never self-reported.
                return Ok(());
            }
            let old_presence = aggregate_presence(state.users.get(username).expect("known user"));
            if let Some(conn) = state
                .users
                .get_mut(username)
                .and_then(|u| u.conns.iter_mut().find(|c| c.id == conn_id))
            {
                conn.presence = presence;
            }
            let new_presence = aggregate_presence(state.users.get(username).expect("known user"));
            if new_presence != old_presence {
                broadcast(&state, peer_username, &ServerFrame::PeerPresence { state: new_presence });
            }
        }

        ClientFrame::Ready => {
            // This device is authenticated: record it as "known" (it now has a
            // local store), mark the connection ready, flush its pending
            // receipts, and (re)deliver every message it still needs.
            let (pending_delivered, pending_read) = {
                let user = state.users.get_mut(username).expect("known user");
                user.known_devices.insert(device_id.to_string(), Instant::now());
                if let Some(conn) = user.conns.iter_mut().find(|c| c.id == conn_id) {
                    conn.ready = true;
                }
                (
                    std::mem::take(&mut user.pending_delivered),
                    std::mem::take(&mut user.pending_read),
                )
            };
            let HubState { users, messages } = &*state;
            if let Some(conn) =
                users.get(username).and_then(|u| u.conns.iter().find(|c| c.id == conn_id))
            {
                if !pending_delivered.is_empty() {
                    send_to(conn, &ServerFrame::Delivered { ids: pending_delivered });
                }
                if !pending_read.is_empty() {
                    send_to(
                        conn,
                        &ServerFrame::Read { ids: pending_read, from: peer_username.to_string() },
                    );
                }
                // Redeliver every stored-and-forwarded message this device is a
                // target for and has not yet stored. Covers both messages sent
                // to this user and echoes of messages this user sent elsewhere.
                for m in messages.iter() {
                    if (m.to == username || m.from == username)
                        && m.sender_device != device_id
                        && !m.stored_by.contains(device_id)
                    {
                        send_to(
                            conn,
                            &ServerFrame::Message {
                                from: m.from.clone(),
                                envelope: m.envelope.clone(),
                            },
                        );
                    }
                }
            }
        }

        ClientFrame::Send { to, envelope } => {
            if to != peer_username {
                bail!("attempt to send to unknown recipient {to:?}");
            }
            if envelope.id.len() > 64 || envelope.nonce.len() > 32 {
                bail!("oversized envelope metadata");
            }
            // Deduplicate retries by id.
            let already_queued = state.messages.iter().any(|m| m.envelope.id == envelope.id);

            // Peer is reachable if any of their devices is connected.
            let peer_has_conn =
                state.users.get(&to).map(|p| !p.conns.is_empty()).unwrap_or(false);

            if !already_queued {
                let queue_full = |state: &HubState| {
                    state.messages.iter().filter(|m| m.to == to).count() >= hub.limits.queue_per_user
                };
                if queue_full(&state) {
                    prune_messages(&mut state, &hub.limits);
                }
                if queue_full(&state) {
                    if let Some(conn) = state
                        .users
                        .get(username)
                        .and_then(|u| u.conns.iter().find(|c| c.id == conn_id))
                    {
                        send_to(
                            conn,
                            &ServerFrame::Error {
                                code: "queue_full".into(),
                                message: "recipient queue is full".into(),
                            },
                        );
                    }
                    return Ok(());
                }
                state.messages.push(QueuedMessage {
                    from: username.to_string(),
                    to: to.clone(),
                    envelope: envelope.clone(),
                    sender_device: device_id.to_string(),
                    stored_by: HashSet::new(),
                    delivered: peer_has_conn,
                });
            }

            // Fan out to every device of the recipient: the message to ready
            // devices, a content-free Notify to not-yet-ready ones.
            if let Some(peer) = state.users.get(&to) {
                for conn in &peer.conns {
                    if conn.ready {
                        send_to(
                            conn,
                            &ServerFrame::Message {
                                from: username.to_string(),
                                envelope: envelope.clone(),
                            },
                        );
                    } else {
                        send_to(conn, &ServerFrame::Notify);
                    }
                }
            }

            // Echo to the sender's OTHER ready devices (self-sync).
            if let Some(user) = state.users.get(username) {
                for conn in user.conns.iter().filter(|c| c.device_id != device_id && c.ready) {
                    send_to(
                        conn,
                        &ServerFrame::Message {
                            from: username.to_string(),
                            envelope: envelope.clone(),
                        },
                    );
                }
            }

            // Acknowledge acceptance to the sending device.
            if let Some(conn) =
                state.users.get(username).and_then(|u| u.conns.iter().find(|c| c.id == conn_id))
            {
                send_to(conn, &ServerFrame::Receipt { id: envelope.id.clone() });
            }
            // Recipient has a terminal open right now => delivered. Tell every
            // one of the sender's devices so their ticks stay in sync.
            if peer_has_conn && !already_queued {
                send_delivered(&mut state, username, vec![envelope.id.clone()]);
            }
        }

        ClientFrame::ReadAck { to, ids } => {
            if to != peer_username || ids.is_empty() || ids.len() > 4096 {
                return Ok(());
            }
            send_read(&mut state, &to, ids, username);
        }

        ClientFrame::Stored { ids } => {
            // This device confirmed durable encrypted storage. Record it, then
            // delete any message that every target device has now stored.
            for m in state.messages.iter_mut() {
                if ids.contains(&m.envelope.id) {
                    m.stored_by.insert(device_id.to_string());
                }
            }
            prune_messages(&mut state, &hub.limits);
        }
    }
    Ok(())
}
