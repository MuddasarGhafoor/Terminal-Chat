//! End-to-end relay integration test.
//!
//! Boots the real hub on an ephemeral port and drives two WebSocket clients
//! through the complete flow: authenticate, exchange presence, queue a
//! message for an offline peer, deliver it when the peer connects and goes
//! ready, observe the delivery + read receipts, and confirm the relay drops
//! its queued copy after `Stored`.

use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use terminalchat_proto::{ClientFrame, Envelope, PresenceState, ServerFrame};
use terminalchat_relay::config::{RelayConfig, RelayUser};
use terminalchat_relay::hub::{self, Hub, Limits};

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

fn token_digest(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

async fn boot_relay() -> String {
    boot_relay_with(Limits::default()).await
}

async fn boot_relay_with(limits: Limits) -> String {
    let config = RelayConfig {
        bind: "127.0.0.1:0".into(),
        users: vec![
            RelayUser { username: "alpha".into(), token_sha256: token_digest("token-alpha") },
            RelayUser { username: "beta".into(), token_sha256: token_digest("token-beta") },
        ],
    };
    let hub = Arc::new(Hub::with_limits(config, limits));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let (stream, peer) = listener.accept().await.unwrap();
            let hub = Arc::clone(&hub);
            tokio::spawn(async move {
                let _ = hub::handle_connection(hub, stream, peer).await;
            });
        }
    });
    format!("ws://{addr}")
}

async fn connect(url: &str) -> Socket {
    let (socket, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    socket
}

async fn send(sock: &mut Socket, frame: ClientFrame) {
    sock.send(WsMessage::Text(terminalchat_proto::to_json(&frame))).await.unwrap();
}

/// Read frames until one satisfies `pred`, with an overall timeout.
async fn recv_until<F: Fn(&ServerFrame) -> bool>(sock: &mut Socket, pred: F) -> ServerFrame {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        let msg = tokio::time::timeout_at(deadline, sock.next())
            .await
            .expect("timed out waiting for frame")
            .expect("socket closed")
            .expect("read error");
        if let WsMessage::Text(text) = msg {
            let frame: ServerFrame = serde_json::from_str(&text).unwrap();
            if pred(&frame) {
                return frame;
            }
        }
    }
}

#[tokio::test]
async fn full_message_flow() {
    let url = boot_relay().await;

    // --- Alpha connects and authenticates ---
    let mut alpha = connect(&url).await;
    send(&mut alpha, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "alpha".into(),
        token: "token-alpha".into(),
        device_id: "alpha-1".into(),
    }).await;
    let welcome = recv_until(&mut alpha, |f| matches!(f, ServerFrame::Welcome { .. })).await;
    match welcome {
        ServerFrame::Welcome { peer_username, peer_presence, .. } => {
            assert_eq!(peer_username, "beta");
            assert_eq!(peer_presence, PresenceState::Offline);
        }
        _ => unreachable!(),
    }
    send(&mut alpha, ClientFrame::Ready).await;
    send(&mut alpha, ClientFrame::Presence { state: PresenceState::ChatActive }).await;

    // --- Alpha sends to (still offline) Beta: expect Receipt, status SENT ---
    let envelope = Envelope {
        id: "msg-1".into(),
        nonce: "bm9uY2U=".into(),
        ciphertext: "Y2lwaGVy".into(),
        sent_at: 1000,
    };
    send(&mut alpha, ClientFrame::Send { to: "beta".into(), envelope: envelope.clone() }).await;
    let receipt = recv_until(&mut alpha, |f| matches!(f, ServerFrame::Receipt { .. })).await;
    assert!(matches!(receipt, ServerFrame::Receipt { id } if id == "msg-1"));

    // --- Beta connects: Alpha should see peer presence + delivery receipt ---
    let mut beta = connect(&url).await;
    send(&mut beta, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "beta".into(),
        token: "token-beta".into(),
        device_id: "beta-1".into(),
    }).await;
    recv_until(&mut beta, |f| matches!(f, ServerFrame::Welcome { .. })).await;

    // Alpha observes Beta's terminal opening -> Delivered for msg-1.
    let delivered = recv_until(&mut alpha, |f| matches!(f, ServerFrame::Delivered { .. })).await;
    assert!(matches!(delivered, ServerFrame::Delivered { ids } if ids.contains(&"msg-1".to_string())));

    // Beta is not ready yet: they get a content-free Notify, not the message.
    let notify = recv_until(&mut beta, |f| matches!(f, ServerFrame::Notify | ServerFrame::Message { .. })).await;
    assert!(matches!(notify, ServerFrame::Notify));

    // --- Beta authenticates locally (Ready): the queued message arrives ---
    send(&mut beta, ClientFrame::Ready).await;
    let msg = recv_until(&mut beta, |f| matches!(f, ServerFrame::Message { .. })).await;
    match msg {
        ServerFrame::Message { from, envelope } => {
            assert_eq!(from, "alpha");
            assert_eq!(envelope.id, "msg-1");
            assert_eq!(envelope.ciphertext, "Y2lwaGVy"); // relay never decrypts
        }
        _ => unreachable!(),
    }

    // --- Beta confirms storage + reads: Alpha sees Read (status READ) ---
    send(&mut beta, ClientFrame::Stored { ids: vec!["msg-1".into()] }).await;
    send(&mut beta, ClientFrame::Presence { state: PresenceState::ChatActive }).await;
    send(&mut beta, ClientFrame::ReadAck { to: "alpha".into(), ids: vec!["msg-1".into()] }).await;
    let read = recv_until(&mut alpha, |f| matches!(f, ServerFrame::Read { .. })).await;
    assert!(matches!(read, ServerFrame::Read { ids, from } if ids.contains(&"msg-1".to_string()) && from == "beta"));

    // --- After Stored, a duplicate resend of msg-1 must NOT be re-queued ---
    // (idempotency): Beta reconnects fresh and should receive nothing queued.
    drop(beta);
    tokio::time::sleep(Duration::from_millis(100)).await;
    let mut beta2 = connect(&url).await;
    send(&mut beta2, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "beta".into(),
        token: "token-beta".into(),
        device_id: "beta-1".into(),
    }).await;
    recv_until(&mut beta2, |f| matches!(f, ServerFrame::Welcome { .. })).await;
    send(&mut beta2, ClientFrame::Ready).await;
    // Ping/Pong round-trips; if a stale Message were queued it would arrive first.
    send(&mut beta2, ClientFrame::Ping).await;
    let frame = recv_until(&mut beta2, |f| matches!(f, ServerFrame::Pong | ServerFrame::Message { .. })).await;
    assert!(matches!(frame, ServerFrame::Pong), "queued copy should have been deleted after Stored");
}

/// Authenticate a socket as `username`/`device` and drive it to a ready state.
async fn connect_ready(url: &str, username: &str, token: &str, device: &str) -> Socket {
    let mut sock = connect(url).await;
    send(&mut sock, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: username.into(),
        token: token.into(),
        device_id: device.into(),
    }).await;
    recv_until(&mut sock, |f| matches!(f, ServerFrame::Welcome { .. })).await;
    send(&mut sock, ClientFrame::Ready).await;
    send(&mut sock, ClientFrame::Presence { state: PresenceState::ChatActive }).await;
    sock
}

/// A message sent from one device must reach every device of the recipient AND
/// the sender's OTHER devices (self-sync). Presence is the union of devices.
#[tokio::test]
async fn multi_device_fanout_and_presence() {
    let url = boot_relay().await;

    // Alpha on two devices, Beta on two devices - all signed in and ready.
    let mut alpha_desktop = connect_ready(&url, "alpha", "token-alpha", "alpha-desktop").await;
    let mut alpha_phone = connect_ready(&url, "alpha", "token-alpha", "alpha-phone").await;
    let mut beta_desktop = connect_ready(&url, "beta", "token-beta", "beta-desktop").await;
    let mut beta_phone = connect_ready(&url, "beta", "token-beta", "beta-phone").await;

    // Alpha's desktop sends one message to Beta.
    let envelope = Envelope {
        id: "m-1".into(),
        nonce: "bm9uY2U=".into(),
        ciphertext: "Y2lwaGVy".into(),
        sent_at: 1000,
    };
    send(&mut alpha_desktop, ClientFrame::Send { to: "beta".into(), envelope: envelope.clone() }).await;

    // The sending device is acknowledged.
    let receipt = recv_until(&mut alpha_desktop, |f| matches!(f, ServerFrame::Receipt { .. })).await;
    assert!(matches!(receipt, ServerFrame::Receipt { id } if id == "m-1"));

    // Both of Beta's devices receive it.
    for beta in [&mut beta_desktop, &mut beta_phone] {
        let msg = recv_until(beta, |f| matches!(f, ServerFrame::Message { .. })).await;
        assert!(matches!(msg, ServerFrame::Message { from, envelope } if from == "alpha" && envelope.id == "m-1"));
    }

    // Alpha's OTHER device (the phone) receives the same message as an echo.
    let echo = recv_until(&mut alpha_phone, |f| matches!(f, ServerFrame::Message { .. })).await;
    assert!(matches!(echo, ServerFrame::Message { from, envelope } if from == "alpha" && envelope.id == "m-1"));

    // --- Union presence: dropping ONE of Beta's devices keeps them online ---
    drop(beta_phone);
    tokio::time::sleep(Duration::from_millis(100)).await;

    // Beta is still reachable, so a second message is still Delivered to Alpha.
    let envelope2 = Envelope { id: "m-2".into(), sent_at: 2000, ..envelope.clone() };
    send(&mut alpha_desktop, ClientFrame::Send { to: "beta".into(), envelope: envelope2 }).await;
    let delivered = recv_until(&mut alpha_desktop, |f| matches!(f, ServerFrame::Delivered { ids } if ids.contains(&"m-2".to_string()))).await;
    assert!(matches!(delivered, ServerFrame::Delivered { ids } if ids.contains(&"m-2".to_string())));
    // The surviving Beta device gets it.
    let msg2 = recv_until(&mut beta_desktop, |f| matches!(f, ServerFrame::Message { envelope, .. } if envelope.id == "m-2")).await;
    assert!(matches!(msg2, ServerFrame::Message { .. }));

    // --- Dropping the LAST device flips Alpha's view of Beta to Offline ---
    drop(beta_desktop);
    let offline = recv_until(&mut alpha_desktop, |f| matches!(f, ServerFrame::PeerPresence { state } if *state == PresenceState::Offline)).await;
    assert!(matches!(offline, ServerFrame::PeerPresence { state } if state == PresenceState::Offline));
}

/// Store-and-forward across devices: a message is kept until EVERY known
/// device of both users (except the sender's) has stored it. One recipient
/// device being online is not enough to drop it while others are offline.
#[tokio::test]
async fn retains_until_all_devices_store() {
    let url = boot_relay().await;

    // Make all four devices "known" (each logs in once), then take the two
    // phones offline. Alpha's desktop and Beta's desktop stay online.
    let mut alpha_desktop = connect_ready(&url, "alpha", "token-alpha", "alpha-desktop").await;
    let mut beta_desktop = connect_ready(&url, "beta", "token-beta", "beta-desktop").await;
    drop(connect_ready(&url, "alpha", "token-alpha", "alpha-phone").await);
    drop(connect_ready(&url, "beta", "token-beta", "beta-phone").await);
    tokio::time::sleep(Duration::from_millis(100)).await;

    // Alpha's desktop sends one message.
    let envelope = Envelope {
        id: "keep-1".into(),
        nonce: "bm9uY2U=".into(),
        ciphertext: "Y2lwaGVy".into(),
        sent_at: 1000,
    };
    send(&mut alpha_desktop, ClientFrame::Send { to: "beta".into(), envelope }).await;

    // Beta's desktop receives it and confirms storage - but that is only ONE of
    // the three devices that still need it (beta-phone + alpha-phone are known
    // but offline), so the relay must keep the message.
    recv_until(&mut beta_desktop, |f| matches!(f, ServerFrame::Message { envelope, .. } if envelope.id == "keep-1")).await;
    send(&mut beta_desktop, ClientFrame::Stored { ids: vec!["keep-1".into()] }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    // Alpha's phone comes back: it still receives the message (as an echo of
    // Alpha's own send). It stores it - still one device (beta-phone) missing.
    let mut alpha_phone = connect(&url).await;
    send(&mut alpha_phone, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "alpha".into(),
        token: "token-alpha".into(),
        device_id: "alpha-phone".into(),
    }).await;
    recv_until(&mut alpha_phone, |f| matches!(f, ServerFrame::Welcome { .. })).await;
    send(&mut alpha_phone, ClientFrame::Ready).await;
    recv_until(&mut alpha_phone, |f| matches!(f, ServerFrame::Message { envelope, .. } if envelope.id == "keep-1")).await;
    send(&mut alpha_phone, ClientFrame::Stored { ids: vec!["keep-1".into()] }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    // Beta's phone comes back: still gets the retained message.
    let mut beta_phone = connect(&url).await;
    send(&mut beta_phone, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "beta".into(),
        token: "token-beta".into(),
        device_id: "beta-phone".into(),
    }).await;
    recv_until(&mut beta_phone, |f| matches!(f, ServerFrame::Welcome { .. })).await;
    send(&mut beta_phone, ClientFrame::Ready).await;
    recv_until(&mut beta_phone, |f| matches!(f, ServerFrame::Message { envelope, .. } if envelope.id == "keep-1")).await;
    // The LAST outstanding device stores it -> the relay may now drop its copy.
    send(&mut beta_phone, ClientFrame::Stored { ids: vec!["keep-1".into()] }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    // Prove deletion: a brand-new Beta device gets nothing queued.
    let mut beta_fresh = connect(&url).await;
    send(&mut beta_fresh, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "beta".into(),
        token: "token-beta".into(),
        device_id: "beta-tablet".into(),
    }).await;
    recv_until(&mut beta_fresh, |f| matches!(f, ServerFrame::Welcome { .. })).await;
    send(&mut beta_fresh, ClientFrame::Ready).await;
    send(&mut beta_fresh, ClientFrame::Ping).await;
    let frame = recv_until(&mut beta_fresh, |f| matches!(f, ServerFrame::Pong | ServerFrame::Message { .. })).await;
    assert!(matches!(frame, ServerFrame::Pong), "message should have been deleted after every device stored it");
}

/// Send one message and tell whether the relay took it.
async fn accepts(sock: &mut Socket, id: &str) -> bool {
    let envelope = Envelope {
        id: id.into(),
        nonce: "bm9uY2U=".into(),
        ciphertext: "Y2lwaGVy".into(),
        sent_at: 1000,
    };
    send(sock, ClientFrame::Send { to: "beta".into(), envelope }).await;
    let answer = recv_until(sock, |f| matches!(f, ServerFrame::Receipt { .. } | ServerFrame::Error { .. })).await;
    match answer {
        ServerFrame::Error { code, .. } => {
            assert_eq!(code, "queue_full");
            false
        }
        _ => true,
    }
}

/// Receive the next messages, which must be these, and confirm they are stored.
async fn store(sock: &mut Socket, expected: &[&str]) {
    for id in expected {
        recv_until(sock, |f| matches!(f, ServerFrame::Message { envelope, .. } if envelope.id == *id)).await;
    }
    send(sock, ClientFrame::Stored { ids: expected.iter().map(|id| id.to_string()).collect() }).await;
    // The answer to a ping means the relay is done with everything before it.
    send(sock, ClientFrame::Ping).await;
    recv_until(sock, |f| matches!(f, ServerFrame::Pong)).await;
}

/// An old phone or a removed install must not fill the queue forever.
#[tokio::test]
async fn a_device_that_stays_away_is_forgotten() {
    let away = Duration::from_millis(600);
    let url = boot_relay_with(Limits { forget_device_after: away, queue_per_user: 2, ..Default::default() }).await;
    let mut alpha = connect_ready(&url, "alpha", "token-alpha", "alpha-1").await;
    let mut beta = connect_ready(&url, "beta", "token-beta", "beta-new").await;
    drop(connect_ready(&url, "beta", "token-beta", "beta-old").await);

    // The old device is still waited for, so the queue fills up.
    for id in ["m1", "m2"] {
        assert!(accepts(&mut alpha, id).await);
        store(&mut beta, &[id]).await;
    }
    assert!(!accepts(&mut alpha, "m3").await);

    // Later it is not. The new one was connected all along and still counts.
    tokio::time::sleep(away + Duration::from_millis(200)).await;
    for id in ["m3", "m4", "m5", "m6"] {
        assert!(accepts(&mut alpha, id).await, "{id} must be accepted");
        store(&mut beta, &[id]).await;
    }
}

/// Forgetting the only device of a person must not lose their messages.
#[tokio::test]
async fn messages_wait_for_a_person_who_was_away_for_long() {
    let away = Duration::from_millis(200);
    let url = boot_relay_with(Limits { forget_device_after: away, queue_per_user: 2, ..Default::default() }).await;
    let mut alpha = connect_ready(&url, "alpha", "token-alpha", "alpha-1").await;
    drop(connect_ready(&url, "beta", "token-beta", "beta-1").await);
    assert!(accepts(&mut alpha, "m1").await);
    tokio::time::sleep(away * 2).await;
    assert!(accepts(&mut alpha, "m2").await);
    assert!(!accepts(&mut alpha, "m3").await, "nothing may be dropped to make room");

    let mut beta = connect_ready(&url, "beta", "token-beta", "beta-1").await;
    store(&mut beta, &["m1", "m2"]).await;
    assert!(accepts(&mut alpha, "m3").await);
}

#[tokio::test]
async fn rejects_bad_token() {
    let url = boot_relay().await;
    let mut client = connect(&url).await;
    send(&mut client, ClientFrame::Hello {
        version: terminalchat_proto::PROTOCOL_VERSION,
        username: "alpha".into(),
        token: "wrong-token".into(),
        device_id: "alpha-1".into(),
    }).await;
    let err = recv_until(&mut client, |f| matches!(f, ServerFrame::Error { .. })).await;
    assert!(matches!(err, ServerFrame::Error { code, .. } if code == "auth_failed"));
}

#[tokio::test]
async fn a_silent_connection_is_pinged() {
    let url = boot_relay_with(Limits { ping_every: Duration::from_millis(50), ..Default::default() }).await;
    let mut alpha = connect(&url).await;
    send(
        &mut alpha,
        ClientFrame::Hello {
            version: terminalchat_proto::PROTOCOL_VERSION,
            username: "alpha".into(),
            token: "token-alpha".into(),
            device_id: "phone".into(),
        },
    )
    .await;
    let mut pings = 0;
    while pings < 3 {
        let message = tokio::time::timeout(Duration::from_secs(5), alpha.next()).await.expect("no ping");
        if matches!(message.unwrap().unwrap(), WsMessage::Ping(_)) {
            pings += 1;
        }
    }
}
