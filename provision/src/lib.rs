//! Account provisioning for TerminalChat.
//!
//! There is no sign-up on a server: both accounts are created together, on one
//! computer, and each person receives only their own files.
//!
//! Security properties:
//! * Login passwords are hashed with Argon2id (PHC string format).
//! * X25519 private keys are encrypted with AES-256-GCM under a key derived
//!   from the user's password with Argon2id and a dedicated random salt.
//! * The local database key uses a second, independent Argon2id salt.
//! * Relay tokens are 32 random bytes; the relay stores only SHA-256 digests.

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, Key, KeyInit, Nonce};
use anyhow::{bail, Result};
use argon2::password_hash::{rand_core::OsRng as PhOsRng, PasswordHasher, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::RngCore;
use serde::Serialize;
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

/// Shortest password accepted for a new account.
pub const MIN_PASSWORD_CHARS: usize = 10;

/// Argon2id parameters shared with the application (64 MiB, 3 passes).
fn argon2() -> Argon2<'static> {
    let params = Params::new(64 * 1024, 3, 1, Some(32)).expect("static argon2 params are valid");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

/// Serialized identity.json layout (matches src-tauri/src/config.rs).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityFile {
    pub username: String,
    pub x25519_public: String,
    /// Salt (base64) for deriving the private-key encryption key.
    pub key_salt: String,
    /// Salt (base64) for deriving the local database key.
    pub db_salt: String,
    /// AES-256-GCM encrypted X25519 private key.
    pub encrypted_private_key: EncryptedBlob,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedBlob {
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUserEntry {
    pub username: String,
    /// Only populated for the LOCAL user: the peer's login hash is never
    /// distributed, since only the local hash is ever verified.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password_hash: Option<String>,
    pub x25519_public: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfigFile {
    pub relay_url: String,
    pub local_username: String,
    pub relay_token: String,
    pub users: Vec<AppUserEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayUserEntry {
    pub username: String,
    pub token_sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayConfigFile {
    pub bind: String,
    pub users: Vec<RelayUserEntry>,
}

/// A fully provisioned user, in memory, before serialization.
pub struct ProvisionedUser {
    pub username: String,
    pub password_hash: String,
    pub x25519_public_b64: String,
    pub relay_token_hex: String,
    pub relay_token_sha256_hex: String,
    pub identity: IdentityFile,
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    buf
}

/// A fresh relay token and its SHA-256 digest, both hex.
pub fn new_relay_token() -> (String, String) {
    let token_hex = hex::encode(random_bytes::<32>());
    let digest = hex::encode(Sha256::digest(token_hex.as_bytes()));
    (token_hex, digest)
}

pub fn hash_login_password(password: &str) -> Result<String> {
    let salt = SaltString::generate(&mut PhOsRng);
    let hash = argon2()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|e| anyhow::anyhow!("argon2 hashing failed: {e}"))?;
    Ok(hash.to_string())
}

fn derive_key32(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    let mut key = Zeroizing::new([0u8; 32]);
    argon2()
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|e| anyhow::anyhow!("argon2 key derivation failed: {e}"))?;
    Ok(key)
}

/// Check a username and password before doing any slow work.
pub fn validate_credentials(username: &str, password: &str) -> Result<()> {
    if username.is_empty()
        || username.len() > 32
        || !username.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        bail!("usernames can have up to 32 letters, digits, \"_\" or \"-\"");
    }
    if password.chars().count() < MIN_PASSWORD_CHARS {
        bail!("the password for {username} needs at least {MIN_PASSWORD_CHARS} characters");
    }
    Ok(())
}

pub fn provision_user(username: &str, password: &str) -> Result<ProvisionedUser> {
    validate_credentials(username, password)?;

    // Identity keypair.
    let secret = StaticSecret::random_from_rng(rand::rngs::OsRng);
    let public = PublicKey::from(&secret);

    // Encrypt the private key under an Argon2id-derived key.
    let key_salt = random_bytes::<16>();
    let db_salt = random_bytes::<16>();
    let kek = derive_key32(password, &key_salt)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(kek.as_ref()));
    let nonce_bytes = random_bytes::<12>();
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, Payload { msg: secret.as_bytes(), aad: username.as_bytes() })
        .map_err(|_| anyhow::anyhow!("private key encryption failed"))?;

    let (relay_token_hex, relay_token_sha256_hex) = new_relay_token();

    Ok(ProvisionedUser {
        username: username.to_string(),
        password_hash: hash_login_password(password)?,
        x25519_public_b64: B64.encode(public.as_bytes()),
        relay_token_hex,
        relay_token_sha256_hex,
        identity: IdentityFile {
            username: username.to_string(),
            x25519_public: B64.encode(public.as_bytes()),
            key_salt: B64.encode(key_salt),
            db_salt: B64.encode(db_salt),
            encrypted_private_key: EncryptedBlob {
                nonce: B64.encode(nonce_bytes),
                ciphertext: B64.encode(&ciphertext),
            },
        },
    })
}

/// The app.config.json for `local`, who talks to `peer`.
pub fn app_config_for(
    local: &ProvisionedUser,
    peer: &ProvisionedUser,
    relay_url: &str,
) -> AppConfigFile {
    AppConfigFile {
        relay_url: relay_url.to_string(),
        local_username: local.username.clone(),
        relay_token: local.relay_token_hex.clone(),
        users: vec![
            AppUserEntry {
                username: local.username.clone(),
                password_hash: Some(local.password_hash.clone()),
                x25519_public: local.x25519_public_b64.clone(),
            },
            AppUserEntry {
                username: peer.username.clone(),
                password_hash: None,
                x25519_public: peer.x25519_public_b64.clone(),
            },
        ],
    }
}

/// The relay.config.json that lets both users connect.
pub fn relay_config_for(a: &ProvisionedUser, b: &ProvisionedUser, bind: &str) -> RelayConfigFile {
    let entry = |u: &ProvisionedUser| RelayUserEntry {
        username: u.username.clone(),
        token_sha256: u.relay_token_sha256_hex.clone(),
    };
    RelayConfigFile { bind: bind.to_string(), users: vec![entry(a), entry(b)] }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_usernames_and_short_passwords() {
        assert!(validate_credentials("alpha", "long enough password").is_ok());
        assert!(validate_credentials("", "long enough password").is_err());
        assert!(validate_credentials("al pha", "long enough password").is_err());
        assert!(validate_credentials("alpha", "short").is_err());
    }

    #[test]
    fn each_config_holds_only_its_own_secrets() {
        let a = provision_user("alpha", "alpha password 1").unwrap();
        let b = provision_user("beta", "beta password 1").unwrap();
        let text = serde_json::to_string(&app_config_for(&a, &b, "ws://127.0.0.1:1")).unwrap();
        assert!(text.contains(&a.relay_token_hex));
        assert!(!text.contains(&b.relay_token_hex));
        assert!(!text.contains(&b.password_hash));

        let relay = serde_json::to_string(&relay_config_for(&a, &b, "127.0.0.1:1")).unwrap();
        assert!(relay.contains(&b.relay_token_sha256_hex));
        assert!(!relay.contains(&b.relay_token_hex));
    }
}
