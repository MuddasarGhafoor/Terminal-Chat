//! Changing the password.
//!
//! The password protects three things: the login check, the private key and the
//! key of the local database. A new password replaces all three, so the old one
//! opens nothing on this computer any more.
//!
//! The result goes into `account.json` in the per-user config directory and is
//! used instead of what the original configuration says. That one may sit inside
//! the installed app, where it cannot be changed.
//!
//! The database and the file have to change together, also when the computer
//! stops halfway:
//! 1. The new file is written under a temporary name.
//! 2. The database is sealed under the new key. The salt of that key is saved in
//!    the same transaction. This is the moment the new password counts.
//! 3. The file gets its real name.
//!
//! A temporary file found at startup belongs to an unfinished change. The salt
//! in the database tells whether step 2 happened.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tracing::{info, warn};

use terminalchat_provision as provision;

use crate::config::{self, EncryptedBlob, IdentityFile, LoadedConfig};
use crate::crypto;
use crate::db::{self, Store};
use crate::error::{AppError, AppResult};

const FILE: &str = "account.json";
const NEW_FILE: &str = "account.new.json";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    password_hash: String,
    identity: IdentityFile,
}

/// Where the local database of a user is.
pub fn db_path(app: &AppHandle, username: &str) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(format!("{username}.db")))
        .map_err(|e| AppError::Internal(format!("cannot resolve data directory: {e}")))
}

fn read(path: &Path) -> Option<Account> {
    let text = std::fs::read_to_string(path).ok()?;
    match serde_json::from_str(&text) {
        Ok(account) => Some(account),
        Err(e) => {
            warn!("ignoring {}: {e}", path.display());
            None
        }
    }
}

/// Write a file and wait until it is on the disk.
fn write(path: &Path, text: &str) -> AppResult<()> {
    let mut file = std::fs::File::create(path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

/// Replace a file in one step.
fn replace(path: &Path, text: &str) -> AppResult<()> {
    let temporary = path.with_extension("tmp");
    write(&temporary, text)?;
    std::fs::rename(&temporary, path)?;
    Ok(())
}

/// Finish or drop a password change that was interrupted.
fn recover(dir: &Path, db: &Path) {
    let pending = dir.join(NEW_FILE);
    if !pending.exists() {
        return;
    }
    let done = read(&pending).is_some_and(|new| db::key_salt(db) == Some(new.identity.db_salt));
    let result = if done {
        info!("finishing an interrupted password change");
        std::fs::rename(&pending, dir.join(FILE))
    } else {
        std::fs::remove_file(&pending)
    };
    if let Err(e) = result {
        warn!("cannot clean up an interrupted password change: {e}");
    }
}

fn apply_in(dir: &Path, db: &Path, loaded: &mut LoadedConfig) {
    recover(dir, db);
    let Some(account) = read(&dir.join(FILE)) else { return };
    // It may be left over from another account.
    if account.identity.x25519_public == loaded.identity.x25519_public
        && account.identity.username == loaded.identity.username
    {
        loaded.config.set_local_password_hash(account.password_hash);
        loaded.identity = account.identity;
    }
}

/// Use the changed password, if there is one.
pub fn apply(app: &AppHandle, loaded: &mut LoadedConfig) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let Ok(db) = db_path(app, &loaded.config.local_username) else { return };
    apply_in(&dir, &db, loaded);
}

fn change_in(
    dir: &Path,
    loaded: &LoadedConfig,
    store: &mut Store,
    old: &str,
    new: &str,
) -> AppResult<LoadedConfig> {
    let username = &loaded.identity.username;
    provision::validate_credentials(username, new).map_err(|_| {
        AppError::InvalidInput(format!(
            "The new password needs at least {} characters.",
            provision::MIN_PASSWORD_CHARS
        ))
    })?;
    let secret = crypto::decrypt_identity(&loaded.identity, old)?;

    let (key_salt, db_salt) = (crypto::random_salt(), crypto::random_salt());
    let key = crypto::derive_key32(new, &key_salt)?;
    let (nonce, ciphertext) = crypto::aead_encrypt(&key, secret.as_bytes(), username.as_bytes())?;
    let db_key = crypto::derive_key32(new, &db_salt)?;
    let account = Account {
        password_hash: provision::hash_login_password(new)
            .map_err(|e| AppError::Crypto(e.to_string()))?,
        identity: IdentityFile {
            username: username.clone(),
            x25519_public: loaded.identity.x25519_public.clone(),
            key_salt: crypto::b64_encode(&key_salt),
            db_salt: crypto::b64_encode(&db_salt),
            encrypted_private_key: EncryptedBlob {
                nonce: crypto::b64_encode(&nonce),
                ciphertext: crypto::b64_encode(&ciphertext),
            },
        },
    };

    std::fs::create_dir_all(dir)?;
    let pending = dir.join(NEW_FILE);
    write(&pending, &serde_json::to_string_pretty(&account)?)?;
    if let Err(e) = db::change_key(store, db_key, &account.identity.db_salt) {
        let _ = std::fs::remove_file(&pending);
        return Err(e);
    }
    // From here on the new password counts. If renaming fails, the next start
    // does it.
    if let Err(e) = std::fs::rename(&pending, dir.join(FILE)) {
        warn!("cannot finish the password change yet: {e}");
    }

    let mut changed = loaded.clone();
    changed.config.set_local_password_hash(account.password_hash);
    changed.identity = account.identity;
    // The original files would still open with the old password. Those of the
    // setup screen are ours to replace.
    if loaded.dir == dir {
        let result = serde_json::to_string_pretty(&changed.identity)
            .map_err(AppError::from)
            .and_then(|text| replace(&dir.join(config::IDENTITY_FILE), &text))
            .and_then(|_| Ok(serde_json::to_string_pretty(&changed.config)?))
            .and_then(|text| replace(&dir.join(config::APP_CONFIG_FILE), &text));
        if let Err(e) = result {
            warn!("cannot replace the original account files: {e}");
        }
    }
    Ok(changed)
}

/// Change the password of this computer. Returns the configuration to use from
/// now on.
pub fn change(
    app: &AppHandle,
    loaded: &LoadedConfig,
    store: &mut Store,
    old: &str,
    new: &str,
) -> AppResult<LoadedConfig> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Config(format!("cannot resolve app config directory: {e}")))?;
    change_in(&dir, loaded, store, old, new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::NewMessage;

    const OLD: &str = "the old password";
    const NEW: &str = "the new password";

    fn setup(name: &str) -> (PathBuf, PathBuf, LoadedConfig, Store) {
        let dir = std::env::temp_dir().join(format!("tc-account-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let me = provision::provision_user("alpha", OLD).unwrap();
        let peer = provision::provision_user("beta", "another password").unwrap();
        let raw_config =
            serde_json::to_string(&provision::app_config_for(&me, &peer, "ws://127.0.0.1:1")).unwrap();
        let raw_identity = serde_json::to_string(&me.identity).unwrap();
        std::fs::write(dir.join(config::APP_CONFIG_FILE), &raw_config).unwrap();
        std::fs::write(dir.join(config::IDENTITY_FILE), &raw_identity).unwrap();
        let mut loaded = config::parse_for_test(&raw_config, &raw_identity).unwrap();
        loaded.dir = dir.clone();
        let db = dir.join("alpha.db");
        let key = key_of(&loaded, OLD);
        let conn = db::open(&db, "alpha", "beta", "pa", "pb").unwrap();
        let message = NewMessage {
            id: "m1",
            sender: "alpha",
            recipient: "beta",
            content: "hello",
            created_at: 1,
            status: 0,
            read_acked: true,
            needs_send: true,
        };
        db::insert_message(&conn, &key, &message).unwrap();
        (dir, db, loaded, Store { conn, key })
    }

    fn key_of(loaded: &LoadedConfig, password: &str) -> zeroize::Zeroizing<[u8; 32]> {
        let salt = crypto::b64_decode(&loaded.identity.db_salt).unwrap();
        crypto::derive_key32(password, &salt).unwrap()
    }

    fn opens(loaded: &LoadedConfig, db: &Path, password: &str) -> bool {
        let conn = db::open(db, "alpha", "beta", "pa", "pb").unwrap();
        crypto::verify_password(loaded.config.local_password_hash(), password)
            && crypto::decrypt_identity(&loaded.identity, password).is_ok()
            && db::get_message(&conn, &key_of(loaded, password), "alpha", "m1").unwrap().is_some()
    }

    fn reload(dir: &Path, db: &Path) -> LoadedConfig {
        let read = |name: &str| std::fs::read_to_string(dir.join(name)).unwrap();
        let mut loaded =
            config::parse_for_test(&read(config::APP_CONFIG_FILE), &read(config::IDENTITY_FILE)).unwrap();
        apply_in(dir, db, &mut loaded);
        loaded
    }

    #[test]
    fn only_the_new_password_opens_anything_afterwards() {
        let (dir, db, loaded, mut store) = setup("change");
        assert!(change_in(&dir, &loaded, &mut store, "wrong password", NEW).is_err());
        assert!(change_in(&dir, &loaded, &mut store, OLD, "short").is_err());
        let changed = change_in(&dir, &loaded, &mut store, OLD, NEW).unwrap();
        drop(store);
        assert!(opens(&changed, &db, NEW) && !opens(&changed, &db, OLD));
        let after_restart = reload(&dir, &db);
        assert!(opens(&after_restart, &db, NEW));
        // Nothing left on the disk still belongs to the old password.
        std::fs::remove_file(dir.join(FILE)).unwrap();
        assert!(opens(&reload(&dir, &db), &db, NEW));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_configuration_inside_the_app_is_not_touched() {
        let (dir, db, mut loaded, mut store) = setup("bundled");
        loaded.dir = PathBuf::from("elsewhere");
        change_in(&dir, &loaded, &mut store, OLD, NEW).unwrap();
        drop(store);
        let original = std::fs::read_to_string(dir.join(config::IDENTITY_FILE)).unwrap();
        assert!(original.contains(&loaded.identity.db_salt));
        assert!(opens(&reload(&dir, &db), &db, NEW));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_change_that_was_cut_off_ends_up_on_one_side() {
        // Stopped before the database changed: the old password stays.
        let (dir, db, mut loaded, mut store) = setup("cut");
        loaded.dir = PathBuf::from("elsewhere");
        std::fs::write(
            dir.join(NEW_FILE),
            serde_json::to_string(&Account {
                password_hash: provision::hash_login_password(NEW).unwrap(),
                identity: loaded.identity.clone(),
            })
            .unwrap(),
        )
        .unwrap();
        assert!(opens(&reload(&dir, &db), &db, OLD));
        assert!(!dir.join(NEW_FILE).exists());

        // Stopped right after the database changed: the new one counts.
        change_in(&dir, &loaded, &mut store, OLD, NEW).unwrap();
        drop(store);
        std::fs::rename(dir.join(FILE), dir.join(NEW_FILE)).unwrap();
        assert!(opens(&reload(&dir, &db), &db, NEW));
        assert!(dir.join(FILE).exists() && !dir.join(NEW_FILE).exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
