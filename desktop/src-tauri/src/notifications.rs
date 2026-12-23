//! Content-free desktop notifications.
//!
//! Notifications NEVER contain usernames or message previews. Each incoming
//! message triggers one randomly chosen terminal-style line from the pool
//! below, so a bystander glancing at the screen learns nothing.
//!
//! A per-DEVICE on/off preference gates whether any notification is shown. It
//! is a plain (non-secret) local setting persisted next to the databases, so it
//! is honoured even in terminal mode and before login (when no encrypted
//! session exists). It is device-specific and never synchronized.

use std::path::PathBuf;

use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use tracing::warn;

/// The device-local settings file (currently just the notification toggle).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceSettings {
    notifications_enabled: bool,
}

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("device-settings.json"))
}

/// Read the persisted notification preference. Defaults to enabled when the
/// file is missing or unreadable, so notifications are on out of the box.
pub fn load_enabled(app: &AppHandle) -> bool {
    let Some(path) = settings_path(app) else { return true };
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str::<DeviceSettings>(&text)
            .map(|s| s.notifications_enabled)
            .unwrap_or(true),
        Err(_) => true,
    }
}

/// Persist the notification preference for this device. Failures are logged and
/// swallowed: the in-memory value (AppState) is the source of truth at runtime.
pub fn persist_enabled(app: &AppHandle, enabled: bool) {
    let Some(path) = settings_path(app) else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    match serde_json::to_string_pretty(&DeviceSettings { notifications_enabled: enabled }) {
        Ok(json) => {
            if let Err(e) = std::fs::write(&path, json) {
                warn!("failed to persist device notification setting: {e}");
            }
        }
        Err(e) => warn!("failed to serialize device notification setting: {e}"),
    }
}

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
    "Message digest verification finished.",
    "Local vault synchronization event.",
    "Incoming datagram authenticated.",
    "Relay window advanced.",
    "Background task completed successfully.",
    "Runtime queue updated.",
];

/// Titles are equally non-identifying.
const TITLE_POOL: &[&str] = &[
    "terminalchat",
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
    let title = TITLE_POOL.choose(&mut rng).copied().unwrap_or("terminalchat");

    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        warn!("failed to show desktop notification: {e}");
    }
}
