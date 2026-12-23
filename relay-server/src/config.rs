//! Relay configuration: bind address and the exactly-two authorized users.
//! The relay never stores raw tokens — only SHA-256 digests.

use std::path::PathBuf;

use anyhow::{bail, Context, Result};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RelayUser {
    pub username: String,
    /// Hex-encoded SHA-256 digest of the user's relay token.
    pub token_sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RelayConfig {
    /// Bind address, e.g. "0.0.0.0:9443". Overridable with
    /// $TERMINALCHAT_RELAY_BIND.
    pub bind: String,
    pub users: Vec<RelayUser>,
}

impl RelayConfig {
    pub fn load(explicit: Option<PathBuf>) -> Result<Self> {
        let path = explicit
            .or_else(|| std::env::var_os("TERMINALCHAT_RELAY_CONFIG").map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("relay.config.json"));
        let raw = std::fs::read_to_string(&path)
            .with_context(|| format!("cannot read relay config {}", path.display()))?;
        let mut config: RelayConfig = serde_json::from_str(&raw)
            .with_context(|| format!("invalid relay config {}", path.display()))?;

        if let Ok(bind) = std::env::var("TERMINALCHAT_RELAY_BIND") {
            if !bind.trim().is_empty() {
                config.bind = bind;
            }
        }
        config.validate()?;
        Ok(config)
    }

    fn validate(&self) -> Result<()> {
        if self.users.len() != 2 {
            bail!("relay config must declare exactly 2 users, found {}", self.users.len());
        }
        if self.users[0].username == self.users[1].username {
            bail!("relay users must have distinct usernames");
        }
        for user in &self.users {
            if user.username.trim().is_empty() {
                bail!("relay user with empty username");
            }
            if user.token_sha256.len() != 64 || hex::decode(&user.token_sha256).is_err() {
                bail!("user {:?} has an invalid tokenSha256 (expect 64 hex chars)", user.username);
            }
        }
        Ok(())
    }

    /// The peer of a given username (the relay serves exactly two users).
    pub fn peer_of(&self, username: &str) -> Option<&RelayUser> {
        self.users.iter().find(|u| u.username != username)
    }

    pub fn find_user(&self, username: &str) -> Option<&RelayUser> {
        self.users.iter().find(|u| u.username == username)
    }
}
