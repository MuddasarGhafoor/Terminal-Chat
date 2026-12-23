//! Content-free desktop notifications.
//!
//! Notifications NEVER contain usernames or message previews. Each incoming
//! message triggers one randomly chosen terminal-style line from the pool
//! below, so a bystander glancing at the screen learns nothing.

use rand::seq::SliceRandom;
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use tracing::warn;

/// Large pool of realistic, content-free notification bodies.
const NOTIFICATION_POOL: &[&str] = &[
    "Secure packet received.",
    "Encrypted transmission received.",
    "Communication event detected.",
    "Incoming encrypted payload.",
    "Communication queue synchronized.",
    "Remote endpoint transmitted data.",
    "New secure session activity detected.",
    "Background synchronization complete.",
    "Relay checkpoint updated.",
    "Encrypted frame accepted by local queue.",
    "Inbound cipher block verified.",
    "Session keepalive exchanged.",
    "Transport checksum validated.",
    "Secure channel activity logged.",
    "Payload integrity check passed.",
    "Remote synchronization event completed.",
    "Encrypted buffer flushed to storage.",
    "Network handshake refreshed.",
    "Queued transmission processed.",
    "Cipher stream segment received.",
    "Endpoint state delta applied.",
    "Secure tunnel traffic observed.",
    "Digest verification finished.",
    "Local vault synchronization event.",
    "Incoming datagram authenticated.",
    "Relay window advanced.",
    "Background task completed successfully.",
    "Runtime queue updated.",
];

/// Titles are equally non-identifying.
const TITLE_POOL: &[&str] = &[
    "systemd",
    "secure-runtime",
    "sync-daemon",
    "relay-agent",
    "net-monitor",
];

/// Show one random, content-free notification. Failures are logged and
/// swallowed: a notification must never break message handling.
pub fn notify_activity(app: &AppHandle) {
    let mut rng = rand::thread_rng();
    let body = NOTIFICATION_POOL
        .choose(&mut rng)
        .copied()
        .unwrap_or("Communication event detected.");
    let title = TITLE_POOL.choose(&mut rng).copied().unwrap_or("systemd");

    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        warn!("failed to show desktop notification: {e}");
    }
}
