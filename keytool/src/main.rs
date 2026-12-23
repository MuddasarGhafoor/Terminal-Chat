//! TerminalChat keytool: the developer-facing CLI that provisions the two
//! users from the command line. The desktop setup screen does the same job; both
//! use the `terminalchat-provision` crate, so the files are identical.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use serde::Serialize;
use terminalchat_provision::{
    app_config_for, hash_login_password, new_relay_token, provision_user, relay_config_for,
};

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
            let (token, digest) = new_relay_token();
            println!("token:       {token}");
            println!("tokenSha256: {digest}");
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
            write_json(&out.join("relay.config.json"), &relay_config_for(&a, &b, &relay_bind))?;

            println!("Demo configuration written to {}", out.display());
            println!();
            println!("  {user_a}: {}/{user_a}/", out.display());
            println!("  {user_b}: {}/{user_b}/", out.display());
            println!("  relay:  {}/relay.config.json (bind + token digests)", out.display());
            println!();
            println!("Run the relay:   pnpm relay");
            println!("Run app as {user_a}: pnpm dev:user-a");
            println!("Run app as {user_b}: pnpm dev:user-b");
        }
    }
    Ok(())
}
