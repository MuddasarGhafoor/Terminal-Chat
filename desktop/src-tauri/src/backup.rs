//! Encrypted backup files.
//!
//! A backup is one small JSON file. Everything about the chat, usernames
//! included, sits in the encrypted part: AES-256-GCM under a key derived from
//! the login password with Argon2id and a salt made for this one file.

use serde::{Deserialize, Serialize};

use crate::crypto;
use crate::db::BackupMessage;
use crate::error::{AppError, AppResult};

const FORMAT: &str = "terminalchat-backup";
const VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
struct BackupFile {
    format: String,
    version: u32,
    salt: String,
    nonce: String,
    ciphertext: String,
}

fn aad() -> Vec<u8> {
    format!("{FORMAT}|{VERSION}").into_bytes()
}

pub fn seal(password: &str, messages: &[BackupMessage]) -> AppResult<String> {
    let salt = crypto::random_salt();
    let key = crypto::derive_key32(password, &salt)?;
    seal_with(&key, &crypto::b64_encode(&salt), messages)
}

/// The same with a key that was already made from the password and this salt.
pub fn seal_with(key: &[u8; 32], salt: &str, messages: &[BackupMessage]) -> AppResult<String> {
    let plaintext = serde_json::to_vec(messages)?;
    let (nonce, ciphertext) = crypto::aead_encrypt(key, &plaintext, &aad())?;
    Ok(serde_json::to_string(&BackupFile {
        format: FORMAT.into(),
        version: VERSION,
        salt: salt.into(),
        nonce: crypto::b64_encode(&nonce),
        ciphertext: crypto::b64_encode(&ciphertext),
    })?)
}

pub fn open(password: &str, text: &str) -> AppResult<Vec<BackupMessage>> {
    let not_a_backup = || AppError::InvalidInput("This file is not a chat backup.".into());
    let file: BackupFile = serde_json::from_str(text).map_err(|_| not_a_backup())?;
    if file.format != FORMAT {
        return Err(not_a_backup());
    }
    if file.version != VERSION {
        return Err(AppError::InvalidInput("This backup was made by a newer version of the app.".into()));
    }
    let key = crypto::derive_key32(password, &crypto::b64_decode(&file.salt)?)?;
    let plaintext = crypto::aead_decrypt(
        &key,
        &crypto::b64_decode(&file.nonce)?,
        &crypto::b64_decode(&file.ciphertext)?,
        &aad(),
    )
    .map_err(|_| AppError::InvalidInput("Wrong password, or the file is damaged.".into()))?;
    serde_json::from_slice(&plaintext).map_err(|_| not_a_backup())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message() -> BackupMessage {
        BackupMessage {
            id: "m1".into(),
            sender: "alpha".into(),
            recipient: "beta".into(),
            content: "secret text".into(),
            created_at: 1,
            status: 3,
            edited_at: None,
            deleted: false,
            reactions: Default::default(),
            pinned_at: None,
            starred: false,
        }
    }

    #[test]
    fn opens_only_with_the_right_password_and_shows_nothing() {
        let text = seal("right password", &[message()]).unwrap();
        assert!(!text.contains("alpha") && !text.contains("secret"));
        assert_eq!(open("right password", &text).unwrap()[0].content, "secret text");
        assert!(open("wrong password", &text).is_err());
        assert!(open("right password", "{}").is_err());
        assert!(open("right password", &text.replace("\"version\":1", "\"version\":2")).is_err());
    }
}
