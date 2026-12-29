//! Settings of this device: notifications, what closing the window does, what
//! locks and hides the chat, and automatic backups.
//!
//! They are plain (non-secret) values in a small file next to the databases, so
//! they also apply before login. They are never synchronized.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tracing::warn;

/// The key that locks the chat at once.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PanicKey {
    Off,
    F6,
    F7,
    F8,
    #[default]
    F9,
    Pause,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DeviceSettings {
    pub notifications_enabled: bool,
    /// Closing the window keeps the app running in the tray.
    pub close_to_tray: bool,
    /// Locking Windows locks the chat too.
    pub lock_with_system: bool,
    /// Keep the window out of screenshots, recordings and screen sharing.
    pub hide_from_capture: bool,
    /// Show made-up console output instead of the start screen.
    pub decoy_terminal: bool,
    pub auto_backup: bool,
    pub panic_key: PanicKey,
}

impl Default for DeviceSettings {
    fn default() -> Self {
        DeviceSettings {
            notifications_enabled: true,
            close_to_tray: true,
            lock_with_system: true,
            hide_from_capture: false,
            decoy_terminal: false,
            auto_backup: true,
            panic_key: PanicKey::default(),
        }
    }
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("device-settings.json"))
}

/// Read the settings; anything missing or unreadable gets its default.
pub fn load(app: &AppHandle) -> DeviceSettings {
    path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Write the settings. A failure is logged only: the value in memory stays the
/// one in use until the app closes.
pub fn save(app: &AppHandle, settings: DeviceSettings) {
    let Some(path) = path(app) else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let result = serde_json::to_string_pretty(&settings)
        .map_err(std::io::Error::from)
        .and_then(|json| std::fs::write(&path, json));
    if let Err(e) = result {
        warn!("failed to save the device settings: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_from_the_first_version_keeps_its_value() {
        let s: DeviceSettings = serde_json::from_str(r#"{"notificationsEnabled": false}"#).unwrap();
        assert_eq!(s, DeviceSettings { notifications_enabled: false, ..Default::default() });
    }
}
