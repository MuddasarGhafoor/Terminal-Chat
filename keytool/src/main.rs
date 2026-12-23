//! TerminalChat keytool: the developer-facing CLI that provisions the two
//! predefined users. There is no in-app registration by design, so every
//! credential and key is produced here and copied into configuration files.
//!
//! Security properties:
//! * Login passwords are hashed with Argon2id (PHC string format).
//! * X25519 private keys are encrypted with AES-256-GCM under a key derived
//!   from the user's password with Argon2id and a dedicated random salt.
//! * The local database key uses a second, independent Argon2id salt.
//! * Relay tokens are 32 random bytes; the relay stores only SHA-256 digests.

use std::fs;
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, Key, KeyInit, Nonce};
use anyhow::{bail, Context, Result};
use argon2::password_hash::{rand_core::OsRng as PhOsRng, PasswordHasher, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use clap::{Parser, Subcommand};
use rand::RngCore;
use serde::Serialize;
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

/// Argon2id parameters shared with the application (64 MiB, 3 passes).
fn argon2() -> Argon2<'static> {
    let params = Params::new(64 * 1024, 3, 1, Some(32)).expect("static argon2 params are valid");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

#[derive(Parser)]
#[command(
    name = "terminalchat-keytool",
    about = "Provision TerminalChat users, identities and relay credentials",
    version
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Hash a password with Argon2id for use in app.config.json.
    HashPassword {
        /// Read the password from this argument instead of prompting (unsafe
        /// for real secrets: it lands in shell history).
        #[arg(long)]
        password: Option<String>,
    },
    /// Generate a user identity: X25519 keypair (private key encrypted with
    /// the user's password), login hash, and salts.
    GenIdentity {
        /// Username of the identity owner.
        #[arg(short, long)]
        username: String,
        /// Output directory for identity.json (defaults to current dir).
        #[arg(short, long, default_value = ".")]
        out: PathBuf,
        /// Read the password from this argument instead of prompting.
        #[arg(long)]
        password: Option<String>,
    },
    /// Generate a relay auth token and its SHA-256 digest.
    Token,
    /// Generate a complete runnable demo: two users + relay configuration.
    Demo {
        /// Output directory (created if missing).
        #[arg(short, long, default_value = "config")]
        out: PathBuf,
        /// Username of the first user.
        #[arg(long, default_value = "alpha")]
        user_a: String,
        /// Username of the second user.
        #[arg(long, default_value = "beta")]
        user_b: String,
        /// Password for the first user. Prompted for when omitted.
        #[arg(long)]
        pass_a: Option<String>,
        /// Password for the second user. Prompted for when omitted.
        #[arg(long)]
        pass_b: Option<String>,
        /// Relay URL written into both app configs.
        #[arg(long, default_value = "ws://127.0.0.1:9443")]
        relay_url: String,
        /// Relay bind address written into relay.config.json.
        #[arg(long, default_value = "127.0.0.1:9443")]
        relay_bind: String,
    },
}

/// Serialized identity.json layout (matches src-tauri/src/config.rs).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IdentityFile {
    username: String,
    x25519_public: String,
    /// Salt (base64) for deriving the private-key encryption key.
    key_salt: String,
    /// Salt (base64) for deriving the local database key.
    db_salt: String,
    /// AES-256-GCM encrypted X25519 private key.
    encrypted_private_key: EncryptedBlob,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EncryptedBlob {
    nonce: String,
    ciphertext: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppUserEntry {
    username: String,
    /// Only populated for the LOCAL user: the peer's login hash is never
    /// distributed, since only the local hash is ever verified.
    #[serde(skip_serializing_if = "Option::is_none")]
    password_hash: Option<String>,
    x25519_public: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppConfigFile {
    relay_url: String,
    local_username: String,
    relay_token: String,
    users: Vec<AppUserEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RelayUserEntry {
    username: String,
    token_sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RelayConfigFile {
    bind: String,
    users: Vec<RelayUserEntry>,
}

/// A fully provisioned user, in memory, before serialization.
struct ProvisionedUser {
    username: String,
    password_hash: String,
    x25519_public_b64: String,
    relay_token_hex: String,
    relay_token_sha256_hex: String,
    identity: IdentityFile,
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    buf
}

fn hash_login_password(password: &str) -> Result<String> {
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

fn provision_user(username: &str, password: &str) -> Result<ProvisionedUser> {
    if username.trim().is_empty() || !username.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        bail!("username must be non-empty and contain only [a-zA-Z0-9_-]: {username:?}");
    }
    if password.len() < 10 {
        bail!("refusing to provision {username:?}: password must be at least 10 characters");
    }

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
        .encrypt(
            nonce,
            Payload {
                msg: secret.as_bytes(),
                aad: username.as_bytes(),
            },
        )
        .map_err(|_| anyhow::anyhow!("private key encryption failed"))?;

    // Relay token.
    let token = random_bytes::<32>();
    let token_hex = hex::encode(token);
    let token_sha256_hex = hex::encode(Sha256::digest(token_hex.as_bytes()));

    Ok(ProvisionedUser {
        username: username.to_string(),
        password_hash: hash_login_password(password)?,
        x25519_public_b64: B64.encode(public.as_bytes()),
        relay_token_hex: token_hex,
        relay_token_sha256_hex: token_sha256_hex,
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

fn prompt_password(confirm: bool) -> Result<String> {
    let pw = rpassword::prompt_password("Password: ").context("failed to read password")?;
    if confirm {
        let again = rpassword::prompt_password("Confirm password: ")?;
        if pw != again {
            bail!("passwords do not match");
        }
    }
    Ok(pw)
}

/// Use the password given on the command line, or ask for one.
fn password_for(username: &str, given: Option<String>) -> Result<String> {
    match given {
        Some(password) => Ok(password),
        None => {
            eprintln!("Choose a password for {username} (at least 10 characters).");
            prompt_password(true)
        }
    }
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("creating directory {}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(value)?;
    fs::write(path, json).with_context(|| format!("writing {}", path.display()))?;
    Ok(())
}

fn app_config_for(local: &ProvisionedUser, peer: &ProvisionedUser, relay_url: &str) -> AppConfigFile {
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

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::HashPassword { password } => {
            let pw = match password {
                Some(p) => p,
                None => prompt_password(true)?,
            };
            println!("{}", hash_login_password(&pw)?);
        }
        Command::GenIdentity { username, out, password } => {
            let pw = match password {
                Some(p) => p,
                None => prompt_password(true)?,
            };
            let user = provision_user(&username, &pw)?;
            let path = out.join("identity.json");
            write_json(&path, &user.identity)?;
            println!("Identity written to {}", path.display());
            println!();
            println!("Paste into app.config.json (both machines):");
            println!("  \"username\":      \"{}\"", user.username);
            println!("  \"passwordHash\":  \"{}\"", user.password_hash);
            println!("  \"x25519Public\":  \"{}\"", user.x25519_public_b64);
            println!();
            println!("Relay token (this user's app.config.json, keep private):");
            println!("  \"relayToken\":    \"{}\"", user.relay_token_hex);
            println!();
            println!("Paste into relay.config.json:");
            println!("  {{ \"username\": \"{}\", \"tokenSha256\": \"{}\" }}", user.username, user.relay_token_sha256_hex);
        }
        Command::Token => {
            let token = random_bytes::<32>();
            let token_hex = hex::encode(token);
            println!("token:       {token_hex}");
            println!("tokenSha256: {}", hex::encode(Sha256::digest(token_hex.as_bytes())));
        }
        Command::Demo {
            out,
            user_a,
            user_b,
            pass_a,
            pass_b,
            relay_url,
            relay_bind,
        } => {
            if user_a == user_b {
                bail!("the two usernames must be different");
            }
            let pass_a = password_for(&user_a, pass_a)?;
            let pass_b = password_for(&user_b, pass_b)?;
            eprintln!("Provisioning {user_a}...");
            let a = provision_user(&user_a, &pass_a)?;
            eprintln!("Provisioning {user_b}...");
            let b = provision_user(&user_b, &pass_b)?;

            write_json(&out.join(&user_a).join("app.config.json"), &app_config_for(&a, &b, &relay_url))?;
            write_json(&out.join(&user_a).join("identity.json"), &a.identity)?;
            write_json(&out.join(&user_b).join("app.config.json"), &app_config_for(&b, &a, &relay_url))?;
            write_json(&out.join(&user_b).join("identity.json"), &b.identity)?;
            write_json(
                &out.join("relay.config.json"),
                &RelayConfigFile {
                    bind: relay_bind,
                    users: vec![
                        RelayUserEntry {
                            username: a.username.clone(),
                            token_sha256: a.relay_token_sha256_hex.clone(),
                        },
                        RelayUserEntry {
                            username: b.username.clone(),
                            token_sha256: b.relay_token_sha256_hex.clone(),
                        },
                    ],
                },
            )?;

            println!("Demo configuration written to {}", out.display());
            println!();
            println!("  {user_a}: {}/{user_a}/", out.display());
            println!("  {user_b}: {}/{user_b}/", out.display());
            println!("  relay:  {}/relay.config.json (bind + token digests)", out.display());
            println!();
            println!("Run the relay:   npm run relay");
            println!("Run app as {user_a}: npm run dev:user-a");
            println!("Run app as {user_b}: npm run dev:user-b");
        }
    }
    Ok(())
}
