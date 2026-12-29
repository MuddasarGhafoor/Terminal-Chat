//! Automatic backups: every night at 12, and when the app closes.
//!
//! There is one file for each day; a later backup of the same day replaces the
//! one before. The files are the same as the ones saved by hand and open with the
//! password. They are sealed with the key of the database, which is made from that
//! password, so the password itself is not kept anywhere.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use tracing::{info, warn};

use crate::backup;
use crate::db::{self, Store};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// This many days are kept.
const KEEP: usize = 7;
/// Closing the app waits this long for the backup.
const CLOSING_LIMIT: Duration = Duration::from_secs(1);
const DAY: &str = "%Y-%m-%d";

fn dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("backups"))
        .map_err(|e| AppError::Internal(format!("cannot resolve data directory: {e}")))
}

/// The backups of this user, the oldest first.
fn files(dir: &Path, username: &str) -> Vec<PathBuf> {
    let (start, length) = (format!("backup-{username}-"), "2026-12-31.json".len());
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| {
            let name = entry.file_name();
            let day = name.to_str().and_then(|name| name.strip_prefix(&start));
            day.is_some_and(|day| day.len() == length && day.ends_with(".json"))
        })
        .map(|entry| entry.path())
        .collect();
    found.sort();
    found
}

/// Write the backup of a day. False when there is nothing to save.
fn make_in(dir: &Path, username: &str, store: &Store, salt: &str, day: &str) -> AppResult<bool> {
    let messages = db::export_messages(&store.conn, &store.key)?;
    if messages.is_empty() {
        return Ok(false);
    }
    // After a change of the password the database knows the salt first.
    let changed = db::get_setting(&store.conn, db::KEY_SALT_SETTING)?;
    let text = backup::seal_with(&store.key, changed.as_deref().unwrap_or(salt), &messages)?;
    std::fs::create_dir_all(dir)?;
    // An interrupted backup must not replace a good one.
    let unfinished = dir.join("unfinished.tmp");
    std::fs::write(&unfinished, text)?;
    std::fs::rename(&unfinished, dir.join(format!("backup-{username}-{day}.json")))?;
    let all = files(dir, username);
    for old in &all[..all.len().saturating_sub(KEEP)] {
        std::fs::remove_file(old)?;
    }
    Ok(true)
}

/// Make the backup of a day, unless they are switched off or nobody has logged
/// in, in which case nothing can have changed.
fn make(app: &AppHandle, day: &str) {
    let state = app.state::<AppState>();
    if !state.device_settings().auto_backup {
        return;
    }
    let Ok(session) = state.current_session() else { return };
    let started = Instant::now();
    let result = state.loaded_config().and_then(|loaded| {
        let store = session.db.lock().expect("db lock");
        make_in(&dir(app)?, &session.username, &store, &loaded.identity.db_salt, day)
    });
    match result {
        Ok(true) => info!("automatic backup saved in {} ms", started.elapsed().as_millis()),
        Ok(false) => {}
        Err(e) => warn!("the automatic backup failed: {e}"),
    }
}

/// Make a backup whenever a day ends. If the computer sleeps at midnight, that
/// happens when it wakes up.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let today = || db::local_time(DAY).unwrap_or_default();
        let mut day = today();
        loop {
            let clock = db::local_time("%H %M %S").unwrap_or_default();
            let passed = clock.split(' ').fold(0, |sum, part| sum * 60 + part.parse::<u64>().unwrap_or(0));
            let left = 86_400_u64.saturating_sub(passed).clamp(1, 60);
            tokio::time::sleep(Duration::from_secs(left)).await;
            let now = today();
            if now != day {
                let ended = std::mem::replace(&mut day, now);
                let app = app.clone();
                let _ = tauri::async_runtime::spawn_blocking(move || make(&app, &ended)).await;
            }
        }
    });
}

/// Make a backup while the app closes, as long as that takes no more than a
/// moment.
pub fn on_exit(app: &AppHandle) {
    let (done, finished) = mpsc::channel();
    let handle = app.clone();
    std::thread::spawn(move || {
        match db::local_time(DAY) {
            Ok(day) => make(&handle, &day),
            Err(e) => warn!("the automatic backup failed: {e}"),
        }
        let _ = done.send(());
    });
    if finished.recv_timeout(CLOSING_LIMIT).is_err() {
        warn!("no backup on closing: it takes too long");
    }
}

/// The newest automatic backup.
pub fn newest(app: &AppHandle) -> Option<PathBuf> {
    let loaded = app.state::<AppState>().loaded_config().ok()?;
    files(&dir(app).ok()?, &loaded.config.local_username).pop()
}

/// Whoever deletes the chat does not want to find it here.
pub fn delete_all(app: &AppHandle, username: &str) -> AppResult<()> {
    for file in files(&dir(app)?, username) {
        std::fs::remove_file(file)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto;

    #[test]
    fn keeps_seven_days_that_open_with_the_password() {
        let dir = std::env::temp_dir().join(format!("tc-auto-backup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let conn = db::open(&dir.join("t.db"), "alpha", "beta", "a", "b").unwrap();
        let salt = crypto::random_salt();
        let mut store = Store { conn, key: crypto::derive_key32("the password", &salt).unwrap() };
        let salt = crypto::b64_encode(&salt);
        let backups = dir.join("backups");
        assert!(!make_in(&backups, "alpha", &store, &salt, "2026-12-01").unwrap());

        db::insert_message(
            &store.conn,
            &store.key,
            &db::NewMessage {
                id: "m1",
                sender: "alpha",
                recipient: "beta",
                content: "hello",
                created_at: 1,
                status: 1,
                read_acked: true,
                needs_send: false,
            },
        )
        .unwrap();
        for day in 1..=9 {
            assert!(make_in(&backups, "alpha", &store, &salt, &format!("2026-12-0{day}")).unwrap());
        }
        assert!(make_in(&backups, "alpha", &store, &salt, "2026-12-09").unwrap());
        std::fs::write(backups.join("backup-alpha-mine.json"), "saved by hand").unwrap();
        let kept = files(&backups, "alpha");
        assert_eq!(kept.len(), KEEP);
        assert!(kept[0].ends_with("backup-alpha-2026-12-03.json"));

        let read = |password: &str| {
            let text = std::fs::read_to_string(&files(&backups, "alpha")[KEEP - 1]).unwrap();
            backup::open(password, &text)
        };
        assert_eq!(read("the password").unwrap()[0].content, "hello");
        assert!(read("another password").is_err());

        let new_salt = crypto::random_salt();
        let new_key = crypto::derive_key32("a new password", &new_salt).unwrap();
        db::change_key(&mut store, new_key, &crypto::b64_encode(&new_salt)).unwrap();
        assert!(make_in(&backups, "alpha", &store, &salt, "2026-12-09").unwrap());
        assert_eq!(read("a new password").unwrap()[0].content, "hello");
        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
