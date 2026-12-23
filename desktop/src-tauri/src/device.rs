//! Stable per-install device identifier.
//!
//! The relay uses this (sent in `Hello`) to hold a message until every one of a
//! user's devices has stored it. It is a random UUID, NOT secret, persisted in
//! a plain file next to the databases so it survives restarts. A user running
//! the app on two machines gets two distinct ids — exactly what multi-device
//! store-and-forward needs.

use std::path::PathBuf;

use tauri::{AppHandle, Manager};
use tracing::warn;

fn device_id_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("device-id"))
}

/// Return this install's stable device id, creating and persisting one on first
/// run. Falls back to an ephemeral id if the data directory is unavailable.
pub fn load_or_create(app: &AppHandle) -> String {
    let Some(path) = device_id_path(app) else {
        return uuid::Uuid::new_v4().to_string();
    };
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Err(e) = std::fs::write(&path, &id) {
        warn!("could not persist device id (using ephemeral): {e}");
    }
    id
}
