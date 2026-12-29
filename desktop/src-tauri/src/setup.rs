//! First-run setup: create the two accounts, or load a setup file.
//!
//! One person creates both accounts. Their own goes straight into this app; the
//! other person's goes into a setup file, and the relay gets its own file with
//! token digests only.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};
use terminalchat_provision as provision;

use crate::config::{self, LoadedConfig};
use crate::db;
use crate::error::{AppError, AppResult};

const FORMAT: &str = "terminalchat-setup";
const VERSION: u32 = 1;
/// Setup files are far smaller than this.
const MAX_FILE: u64 = 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAccounts {
    username: String,
    password: String,
    peer_username: String,
    peer_password: String,
    relay_url: String,
}

/// The file the other person opens on their computer.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupFile {
    format: String,
    version: u32,
    app_config: Value,
    identity: Value,
}

struct Created {
    config: String,
    identity: String,
    peer_file: String,
    relay_file: String,
}

fn invalid(e: impl std::fmt::Display) -> AppError {
    let text = e.to_string();
    let mut chars = text.chars();
    let sentence: String = chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default();
    AppError::InvalidInput(format!("{sentence}."))
}

/// Where the relay should listen, taken from the address the apps will use. A
/// `wss://` address has a host in front that handles TLS, so the port behind it
/// is a common default.
fn relay_bind(relay_url: &str) -> String {
    let port = relay_url
        .strip_prefix("ws://")
        .and_then(|rest| rest.split('/').next())
        .and_then(|host| host.rsplit_once(':'))
        .and_then(|(_, port)| port.parse::<u16>().ok())
        .unwrap_or(8080);
    format!("0.0.0.0:{port}")
}

fn check_relay_url(url: &str) -> AppResult<()> {
    let host = url.strip_prefix("wss://").or_else(|| url.strip_prefix("ws://"));
    match host {
        Some(host) if !host.is_empty() && !host.contains(char::is_whitespace) => Ok(()),
        _ => Err(AppError::InvalidInput("The relay address must start with ws:// or wss://.".into())),
    }
}

fn create(new: &NewAccounts) -> AppResult<Created> {
    let (username, peer_username) = (new.username.trim(), new.peer_username.trim());
    let relay_url = new.relay_url.trim();
    check_relay_url(relay_url)?;
    provision::validate_credentials(username, &new.password).map_err(invalid)?;
    provision::validate_credentials(peer_username, &new.peer_password).map_err(invalid)?;
    if username.eq_ignore_ascii_case(peer_username) {
        return Err(AppError::InvalidInput("The two usernames must be different.".into()));
    }

    let me = provision::provision_user(username, &new.password).map_err(invalid)?;
    let peer = provision::provision_user(peer_username, &new.peer_password).map_err(invalid)?;
    Ok(Created {
        config: serde_json::to_string_pretty(&provision::app_config_for(&me, &peer, relay_url))?,
        identity: serde_json::to_string_pretty(&me.identity)?,
        peer_file: serde_json::to_string_pretty(&SetupFile {
            format: FORMAT.into(),
            version: VERSION,
            app_config: serde_json::to_value(provision::app_config_for(&peer, &me, relay_url))?,
            identity: serde_json::to_value(&peer.identity)?,
        })?,
        relay_file: serde_json::to_string_pretty(&provision::relay_config_for(
            &me,
            &peer,
            &relay_bind(relay_url),
        ))?,
    })
}

/// Folder for files the app saves: Downloads, or the home folder without one.
pub fn save_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| AppError::Internal(format!("cannot find the Downloads folder: {e}")))
}

fn write_files(dir: &Path, created: &Created, peer: &str) -> AppResult<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(format!("setup-{}.json", peer.trim())), &created.peer_file)?;
    std::fs::write(dir.join("relay.config.json"), &created.relay_file)?;
    Ok(())
}

/// Create both accounts. Returns the new configuration and the folder holding
/// the other person's setup file and the relay file.
pub fn create_accounts(app: &AppHandle, new: &NewAccounts) -> AppResult<(LoadedConfig, PathBuf)> {
    if !config::needs_setup(app) {
        return Err(AppError::Config("this app already has an account".into()));
    }
    let created = create(new)?;
    // The files come first: if they cannot be saved, nothing is set up and the
    // person can simply try again.
    let dir = save_dir(app)?.join(format!("terminal-setup-{}", db::file_stamp()?));
    write_files(&dir, &created, &new.peer_username)?;
    let loaded = config::install(app, &created.config, &created.identity)?;
    Ok((loaded, dir))
}

fn read_setup_file(text: &str) -> AppResult<(String, String)> {
    let not_setup = || AppError::InvalidInput("This is not a setup file.".into());
    let file: SetupFile = serde_json::from_str(text).map_err(|_| not_setup())?;
    if file.format != FORMAT {
        return Err(not_setup());
    }
    if file.version != VERSION {
        return Err(AppError::InvalidInput("This file was made by a newer version of the app.".into()));
    }
    Ok((serde_json::to_string_pretty(&file.app_config)?, serde_json::to_string_pretty(&file.identity)?))
}

pub fn import_file(app: &AppHandle, text: &str) -> AppResult<LoadedConfig> {
    let (config, identity) = read_setup_file(text)?;
    config::install(app, &config, &identity)
}

/// Read the file at a path that was typed or pasted. Windows puts quotes around
/// a path that is copied.
fn read_typed_path(path: &str) -> AppResult<String> {
    let path = path.trim().trim_matches('"');
    let missing = || AppError::InvalidInput("There is no file at this path.".into());
    let info = std::fs::metadata(path).map_err(|_| missing())?;
    if !info.is_file() {
        return Err(missing());
    }
    if info.len() > MAX_FILE {
        return Err(AppError::InvalidInput("This is not a setup file.".into()));
    }
    std::fs::read_to_string(path).map_err(|_| AppError::InvalidInput("This is not a setup file.".into()))
}

pub fn import_path(app: &AppHandle, path: &str) -> AppResult<LoadedConfig> {
    import_file(app, &read_typed_path(path)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::IdentityFile;
    use crate::crypto;

    fn accounts() -> NewAccounts {
        NewAccounts {
            username: "alpha".into(),
            password: "alpha password".into(),
            peer_username: " beta ".into(),
            peer_password: "beta password".into(),
            relay_url: "ws://127.0.0.1:9555".into(),
        }
    }

    #[test]
    fn both_people_end_up_with_the_same_chat_key() {
        let created = create(&accounts()).unwrap();
        let (peer_config, peer_identity) = read_setup_file(&created.peer_file).unwrap();
        let key = |config: &str, identity: &str, password: &str| {
            let loaded = config::parse_for_test(config, identity).unwrap();
            let identity: IdentityFile = serde_json::from_str(identity).unwrap();
            let secret = crypto::decrypt_identity(&identity, password).unwrap();
            let peer = loaded.config.peer_user();
            crypto::conversation_key(&secret, &peer.x25519_public, &loaded.config.local_username, &peer.username)
                .unwrap()
        };
        let mine = key(&created.config, &created.identity, "alpha password");
        let theirs = key(&peer_config, &peer_identity, "beta password");
        assert_eq!(mine.as_ref(), theirs.as_ref());
        assert!(created.relay_file.contains("0.0.0.0:9555"));
    }

    #[test]
    fn explains_what_is_wrong() {
        let error = |change: fn(&mut NewAccounts)| {
            let mut new = accounts();
            change(&mut new);
            create(&new).err().expect("must fail").to_string()
        };
        assert!(error(|n| n.peer_username = "Alpha".into()).contains("different"));
        assert!(error(|n| n.password = "short".into()).contains("at least 10"));
        assert!(error(|n| n.relay_url = "http://x".into()).contains("ws://"));
        assert!(read_setup_file("{}").is_err());
    }

    #[test]
    fn a_pasted_path_can_have_quotes() {
        let file = std::env::temp_dir().join(format!("tc-setup-{}.json", std::process::id()));
        std::fs::write(&file, "text").unwrap();
        assert_eq!(read_typed_path(&format!(" \"{}\" ", file.display())).unwrap(), "text");
        std::fs::remove_file(&file).unwrap();
        assert!(read_typed_path(&file.display().to_string()).is_err());
        assert!(read_typed_path(&std::env::temp_dir().display().to_string()).is_err());
    }

    #[test]
    fn relay_port_comes_from_the_address() {
        assert_eq!(relay_bind("ws://10.0.0.5:9443/x"), "0.0.0.0:9443");
        assert_eq!(relay_bind("wss://relay.example.com"), "0.0.0.0:8080");
    }
}
