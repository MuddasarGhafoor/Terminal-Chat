//! Waiting times after wrong passwords.
//!
//! The first few mistakes only cost a moment. After that every wrong password
//! means a longer wait, also when the app is started again in between.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tracing::warn;

use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// Wrong passwords in a row that are allowed without a longer wait.
const FREE: u32 = 4;
/// Seconds to wait after each further one; the last value stays.
const WAITS: &[i64] = &[30, 60, 300, 900];

#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Attempts {
    failures: u32,
    /// Milliseconds since the epoch.
    blocked_until: i64,
}

impl Attempts {
    fn fail(&mut self, now: i64) {
        self.failures = self.failures.saturating_add(1);
        if self.failures > FREE {
            let step = (self.failures - FREE - 1) as usize;
            self.blocked_until = now + WAITS[step.min(WAITS.len() - 1)] * 1000;
        }
    }

    /// Whole seconds left to wait. Never more than the longest wait, in case the
    /// clock was set back.
    fn wait(&self, now: i64) -> i64 {
        let left = (self.blocked_until - now + 999) / 1000;
        left.clamp(0, WAITS[WAITS.len() - 1])
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("login-attempts.json"))
}

pub fn load(app: &AppHandle) -> Attempts {
    path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn change(app: &AppHandle, change: impl FnOnce(&mut Attempts)) {
    let state = app.state::<AppState>();
    let updated = {
        let mut attempts = state.attempts.lock().expect("state lock");
        change(&mut attempts);
        *attempts
    };
    let Some(path) = path(app) else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let text = serde_json::to_string(&updated).unwrap_or_default();
    if let Err(e) = std::fs::write(&path, text) {
        warn!("cannot save the login attempts: {e}");
    }
}

/// Seconds until the next password can be tried.
pub fn wait(app: &AppHandle) -> i64 {
    app.state::<AppState>().attempts.lock().expect("state lock").wait(now_ms())
}

/// Fails while a wait is running.
pub fn check(app: &AppHandle) -> AppResult<()> {
    match wait(app) {
        0 => Ok(()),
        seconds if seconds < 60 => {
            Err(AppError::InvalidInput(format!("Too many attempts. Try again in {seconds} seconds.")))
        }
        seconds => Err(AppError::InvalidInput(format!(
            "Too many attempts. Try again in {} minutes.",
            (seconds + 59) / 60
        ))),
    }
}

pub fn failed(app: &AppHandle) {
    change(app, |a| a.fail(now_ms()));
}

pub fn succeeded(app: &AppHandle) {
    if app.state::<AppState>().attempts.lock().expect("state lock").failures > 0 {
        change(app, |a| *a = Attempts::default());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_grow_after_a_few_mistakes() {
        let mut a = Attempts::default();
        for _ in 0..FREE {
            a.fail(0);
        }
        assert_eq!(a.wait(0), 0);
        let waits: Vec<i64> = (0..6)
            .map(|_| {
                a.fail(0);
                a.wait(0)
            })
            .collect();
        assert_eq!(waits, [30, 60, 300, 900, 900, 900]);
        assert_eq!(a.wait(899_500), 1);
        assert_eq!(a.wait(900_000), 0);
        // A clock that was set back does not lock the app for days.
        assert_eq!(a.wait(-9_000_000), 900);
    }
}
