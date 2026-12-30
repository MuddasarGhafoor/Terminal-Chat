//! Configuration loading for the desktop app.
//!
//! Two files live side by side in the config directory:
//! * `app.config.json` - relay URL, relay token, and the two predefined
//!   users (usernames, Argon2id password hashes, X25519 public keys).
//! * `identity.json`   - the local user's password-encrypted X25519 private
//!   key plus the Argon2id salts for the key-encryption key and the local
//!   database key.
//!
//! Resolution order for the directory:
//! 1. `$TERMINALCHAT_CONFIG_DIR` (tried verbatim, relative to the working
//!    directory, and relative to its parent - so `config/alpha` works from
//!    both the repository root and `src-tauri/` during `tauri dev`).
//! 2. `<resource_dir>/bundled-config` - the per-user config baked into the
//!    installer at build time by `scripts/build-all.mjs`. This is what makes a
//!    distributed app "just work": the user (alpha or beta) is decided when the
//!    installer is built, so nothing has to be copied after installation.
//! 3. The OS per-app config directory (e.g. `%APPDATA%/com.terminalchat.desktop`)
//!    - written by the first-run setup screen.
//!
//! A password that was changed in the app replaces the one in these files (see
//! account.rs).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::account;
use crate::error::{AppError, AppResult};

pub const APP_CONFIG_FILE: &str = "app.config.json";
pub const IDENTITY_FILE: &str = "identity.json";
/// In the resources of an installer that was made for one person.
const BUNDLED_DIR: &str = "bundled-config";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UserEntry {
    pub username: String,
    /// Argon2id PHC-format hash of the login password. Present only for the
    /// local user; the peer's hash is never distributed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_hash: Option<String>,
    /// Base64-encoded X25519 public key.
    pub x25519_public: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppConfig {
    /// e.g. "ws://relay.example.com:9443" or "wss://relay.example.com".
    pub relay_url: String,
    /// Which of the two users this installation belongs to.
    pub local_username: String,
    /// Relay authentication token (hex). Grants presence + ciphertext
    /// transport only; never grants access to plaintext.
    pub relay_token: String,
    pub users: Vec<UserEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EncryptedBlob {
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IdentityFile {
    pub username: String,
    pub x25519_public: String,
    /// Base64 salt for the private-key encryption key (Argon2id).
    pub key_salt: String,
    /// Base64 salt for the local database key (Argon2id).
    pub db_salt: String,
    pub encrypted_private_key: EncryptedBlob,
}

#[derive(Debug, Clone)]
pub struct LoadedConfig {
    pub config: AppConfig,
    pub identity: IdentityFile,
    pub dir: PathBuf,
}

impl LoadedConfig {
    /// The account came with the installer.
    pub fn is_built_in(&self) -> bool {
        self.dir.ends_with(BUNDLED_DIR)
    }
}

impl AppConfig {
    fn validate(&self) -> AppResult<()> {
        if self.users.len() != 2 {
            return Err(AppError::Config(format!(
                "app.config.json must declare exactly 2 users, found {}",
                self.users.len()
            )));
        }
        if self.users[0].username == self.users[1].username {
            return Err(AppError::Config("the two users must have distinct usernames".into()));
        }
        if !self.users.iter().any(|u| u.username == self.local_username) {
            return Err(AppError::Config(format!(
                "localUsername {:?} is not one of the configured users",
                self.local_username
            )));
        }
        if self.relay_url.trim().is_empty()
            || !(self.relay_url.starts_with("ws://") || self.relay_url.starts_with("wss://"))
        {
            return Err(AppError::Config("relayUrl must start with ws:// or wss://".into()));
        }
        if self.relay_token.trim().is_empty() {
            return Err(AppError::Config("relayToken must not be empty".into()));
        }
        match &self.local_user_opt().and_then(|u| u.password_hash.as_ref()) {
            Some(hash) if hash.starts_with("$argon2id$") => {}
            _ => {
                return Err(AppError::Config(
                    "the local user must have an Argon2id passwordHash".into(),
                ))
            }
        }
        Ok(())
    }

    fn local_user_opt(&self) -> Option<&UserEntry> {
        self.users.iter().find(|u| u.username == self.local_username)
    }

    pub fn local_user(&self) -> &UserEntry {
        self.local_user_opt().expect("validated: local user exists")
    }

    /// The local user's Argon2id login hash (guaranteed present post-validation).
    pub fn local_password_hash(&self) -> &str {
        self.local_user()
            .password_hash
            .as_deref()
            .expect("validated: local user has a password hash")
    }

    pub fn set_local_password_hash(&mut self, hash: String) {
        let local = self.local_username.clone();
        if let Some(user) = self.users.iter_mut().find(|u| u.username == local) {
            user.password_hash = Some(hash);
        }
    }

    pub fn peer_user(&self) -> &UserEntry {
        self.users
            .iter()
            .find(|u| u.username != self.local_username)
            .expect("validated: exactly two users")
    }
}

/// Find the configuration directory (see module docs for the order).
fn resolve_config_dir(app: &AppHandle) -> AppResult<PathBuf> {
    if let Some(raw) = std::env::var_os("TERMINALCHAT_CONFIG_DIR") {
        let raw = PathBuf::from(raw);
        let mut candidates = vec![raw.clone()];
        if raw.is_relative() {
            if let Ok(cwd) = std::env::current_dir() {
                candidates.push(cwd.join(&raw));
                if let Some(parent) = cwd.parent() {
                    candidates.push(parent.join(&raw));
                }
            }
        }
        for candidate in candidates {
            if candidate.join(APP_CONFIG_FILE).is_file() {
                return Ok(candidate);
            }
        }
        return Err(AppError::Config(format!(
            "TERMINALCHAT_CONFIG_DIR is set but {APP_CONFIG_FILE} was not found under {}",
            raw.display()
        )));
    }

    // Config baked into the installer at build time (per user). Present in a
    // distributed build; absent in a plain `tauri build`, where we fall through
    // to the OS config directory below.
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join(BUNDLED_DIR);
        if bundled.join(APP_CONFIG_FILE).is_file() {
            return Ok(bundled);
        }
    }

    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Config(format!("cannot resolve app config directory: {e}")))?;
    Ok(dir)
}

/// Parse and cross-check the two files.
fn parse(raw_config: &str, raw_identity: &str, dir: PathBuf) -> AppResult<LoadedConfig> {
    let config: AppConfig = serde_json::from_str(raw_config)
        .map_err(|e| AppError::Config(format!("invalid {APP_CONFIG_FILE}: {e}")))?;
    config.validate()?;
    let identity: IdentityFile = serde_json::from_str(raw_identity)
        .map_err(|e| AppError::Config(format!("invalid {IDENTITY_FILE}: {e}")))?;

    if identity.username != config.local_username {
        return Err(AppError::Config(format!(
            "identity.json belongs to {:?} but localUsername is {:?}",
            identity.username, config.local_username
        )));
    }
    if identity.x25519_public != config.local_user().x25519_public {
        return Err(AppError::Config(
            "identity.json public key does not match the local user's key in app.config.json".into(),
        ));
    }
    Ok(LoadedConfig { config, identity, dir })
}

/// Load and validate both configuration files.
pub fn load(app: &AppHandle) -> AppResult<LoadedConfig> {
    let dir = resolve_config_dir(app)?;
    let read = |name: &str| {
        let path = dir.join(name);
        std::fs::read_to_string(&path)
            .map_err(|e| AppError::Config(format!("cannot read {} ({e})", path.display())))
    };
    let (raw_config, raw_identity) = (read(APP_CONFIG_FILE)?, read(IDENTITY_FILE)?);
    let mut loaded = parse(&raw_config, &raw_identity, dir)?;
    account::apply(app, &mut loaded);
    Ok(loaded)
}

/// True for a fresh install: no account anywhere, so the setup screen is shown.
/// A broken or half-present configuration is an error instead, never something
/// to overwrite.
pub fn needs_setup(app: &AppHandle) -> bool {
    std::env::var_os("TERMINALCHAT_CONFIG_DIR").is_none()
        && resolve_config_dir(app)
            .map(|dir| !dir.join(APP_CONFIG_FILE).exists() && !dir.join(IDENTITY_FILE).exists())
            .unwrap_or(false)
}

/// Check a new account and write it to the per-user config directory.
pub fn install(app: &AppHandle, raw_config: &str, raw_identity: &str) -> AppResult<LoadedConfig> {
    if !needs_setup(app) {
        return Err(AppError::Config("this app already has an account".into()));
    }
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Config(format!("cannot resolve app config directory: {e}")))?;
    let loaded = parse(raw_config, raw_identity, dir.clone())?;
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join(IDENTITY_FILE), raw_identity)?;
    std::fs::write(dir.join(APP_CONFIG_FILE), raw_config)?;
    Ok(loaded)
}

#[cfg(test)]
pub fn parse_for_test(raw_config: &str, raw_identity: &str) -> AppResult<LoadedConfig> {
    parse(raw_config, raw_identity, PathBuf::new())
}
