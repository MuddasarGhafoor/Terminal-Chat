//! Local encrypted storage (SQLite via rusqlite, bundled build).
//!
//! Message plaintext is sealed with AES-256-GCM under the password-derived
//! database key BEFORE insertion, so SQLite never sees message content. All
//! statements use bound parameters exclusively (no string interpolation), so
//! SQL injection is structurally impossible. `secure_delete=ON` makes the
//! "Delete chat" feature overwrite freed pages.
//!
//! Corruption handling: if the database fails to open or migrate, the file
//! is moved aside (`*.corrupt-<timestamp>`) and a fresh database is created;
//! messaging continues with an empty local history rather than crashing.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use tracing::{error, warn};

use crate::crypto;
use crate::error::{AppError, AppResult};

/// Message status progression for OUTGOING messages.
/// 0 = pending (not yet accepted by relay)
/// 1 = sent      (relay accepted; receiver offline)        -> displayed "✓"
/// 2 = delivered (receiver has the terminal open)          -> displayed "✓✓"
/// 3 = read      (receiver is inside the chat interface)   -> displayed "✓✓✓"
pub const STATUS_PENDING: i64 = 0;
pub const STATUS_SENT: i64 = 1;
pub const STATUS_DELIVERED: i64 = 2;
pub const STATUS_READ: i64 = 3;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS users (
    username      TEXT PRIMARY KEY,
    x25519_public TEXT NOT NULL,
    is_local      INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    user_a     TEXT NOT NULL REFERENCES users(username),
    user_b     TEXT NOT NULL REFERENCES users(username),
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    sender          TEXT NOT NULL,
    recipient       TEXT NOT NULL,
    content         BLOB NOT NULL,      -- 12-byte nonce || AES-256-GCM ciphertext
    created_at      INTEGER NOT NULL,   -- sender clock, ms since epoch
    status          INTEGER NOT NULL DEFAULT 0,
    read_acked      INTEGER NOT NULL DEFAULT 0  -- incoming only: read receipt sent
) STRICT;

CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_status  ON messages(status);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
";

/// Wire/UI representation of a message with decrypted content.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageDto {
    pub id: String,
    /// "in" for received, "out" for sent.
    pub direction: String,
    pub content: String,
    pub timestamp: i64,
    pub status: i64,
}

fn conversation_id(user_a: &str, user_b: &str) -> String {
    let (lo, hi) = if user_a <= user_b { (user_a, user_b) } else { (user_b, user_a) };
    format!("{lo}:{hi}")
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn open_raw(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    )?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "secure_delete", "ON")?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    conn.execute_batch(SCHEMA)?;
    Ok(conn)
}

/// Open (or create) the local database, recovering from corruption by
/// moving the damaged file aside and starting fresh.
pub fn open(path: &Path, local_username: &str, peer_username: &str, local_pub: &str, peer_pub: &str) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = match open_raw(path) {
        Ok(conn) => conn,
        Err(first_err) => {
            error!("database open failed ({first_err}); attempting recovery");
            quarantine(path);
            open_raw(path).map_err(|e| {
                AppError::Database(format!("database unrecoverable: {e}"))
            })?
        }
    };
    seed(&conn, local_username, peer_username, local_pub, peer_pub)?;
    Ok(conn)
}

/// Move a corrupt database (and its WAL/SHM sidecars) out of the way.
fn quarantine(path: &Path) {
    let stamp = now_ms();
    for suffix in ["", "-wal", "-shm"] {
        let src = PathBuf::from(format!("{}{}", path.display(), suffix));
        if src.exists() {
            let dst = PathBuf::from(format!("{}.corrupt-{stamp}{}", path.display(), suffix));
            if let Err(e) = std::fs::rename(&src, &dst) {
                warn!("could not quarantine {}: {e}", src.display());
            }
        }
    }
}

/// Ensure the fixed users + single conversation rows exist.
fn seed(conn: &Connection, local: &str, peer: &str, local_pub: &str, peer_pub: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO users(username, x25519_public, is_local) VALUES(?1, ?2, 1)
         ON CONFLICT(username) DO UPDATE SET x25519_public = excluded.x25519_public, is_local = 1",
        params![local, local_pub],
    )?;
    conn.execute(
        "INSERT INTO users(username, x25519_public, is_local) VALUES(?1, ?2, 0)
         ON CONFLICT(username) DO UPDATE SET x25519_public = excluded.x25519_public, is_local = 0",
        params![peer, peer_pub],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO conversations(id, user_a, user_b, created_at) VALUES(?1, ?2, ?3, ?4)",
        params![conversation_id(local, peer), local, peer, now_ms()],
    )?;
    Ok(())
}

/// Seal plaintext under the database key; AAD binds the ciphertext to the
/// message id so rows cannot be swapped.
fn seal(db_key: &[u8; 32], id: &str, plaintext: &str) -> AppResult<Vec<u8>> {
    let (nonce, ct) = crypto::aead_encrypt(db_key, plaintext.as_bytes(), id.as_bytes())?;
    let mut blob = nonce;
    blob.extend_from_slice(&ct);
    Ok(blob)
}

fn unseal(db_key: &[u8; 32], id: &str, blob: &[u8]) -> AppResult<String> {
    if blob.len() < 13 {
        return Err(AppError::Crypto("stored message blob is truncated".into()));
    }
    let (nonce, ct) = blob.split_at(12);
    let plaintext = crypto::aead_decrypt(db_key, nonce, ct, id.as_bytes())?;
    String::from_utf8(plaintext).map_err(|_| AppError::Crypto("stored message is not valid UTF-8".into()))
}

/// Insert a message (idempotent by id). Returns false if it already existed.
#[allow(clippy::too_many_arguments)]
pub fn insert_message(
    conn: &Connection,
    db_key: &[u8; 32],
    id: &str,
    sender: &str,
    recipient: &str,
    content: &str,
    created_at: i64,
    status: i64,
    read_acked: bool,
) -> AppResult<bool> {
    let blob = seal(db_key, id, content)?;
    let inserted = conn.execute(
        "INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content, created_at, status, read_acked)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            id,
            conversation_id(sender, recipient),
            sender,
            recipient,
            blob,
            created_at,
            status,
            read_acked as i64
        ],
    )?;
    Ok(inserted > 0)
}

/// Full decrypted history, oldest first.
pub fn list_messages(conn: &Connection, db_key: &[u8; 32], local_username: &str) -> AppResult<Vec<MessageDto>> {
    let mut stmt = conn.prepare(
        "SELECT id, sender, content, created_at, status FROM messages ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Vec<u8>>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, i64>(4)?,
        ))
    })?;

    let mut messages = Vec::new();
    for row in rows {
        let (id, sender, blob, created_at, status) = row?;
        // A single undecryptable row (e.g. bit rot) must not take down the
        // whole history; skip it and log.
        match unseal(db_key, &id, &blob) {
            Ok(content) => messages.push(MessageDto {
                direction: if sender == local_username { "out" } else { "in" }.to_string(),
                id,
                content,
                timestamp: created_at,
                status,
            }),
            Err(e) => warn!("skipping undecryptable message {id}: {e}"),
        }
    }
    Ok(messages)
}

/// Upgrade-only status transition for outgoing messages.
/// Returns the ids that actually changed.
pub fn upgrade_status(conn: &Connection, ids: &[String], status: i64) -> AppResult<Vec<String>> {
    let mut changed = Vec::new();
    for id in ids {
        let n = conn.execute(
            "UPDATE messages SET status = ?1 WHERE id = ?2 AND status < ?1",
            params![status, id],
        )?;
        if n > 0 {
            changed.push(id.clone());
        }
    }
    Ok(changed)
}

/// Outgoing messages the relay has not yet accepted (for resend).
pub fn pending_outgoing(
    conn: &Connection,
    db_key: &[u8; 32],
    local_username: &str,
) -> AppResult<Vec<(String, String, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT id, content, created_at FROM messages
         WHERE sender = ?1 AND status = 0 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![local_username], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Vec<u8>>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    let mut result = Vec::new();
    for row in rows {
        let (id, blob, created_at) = row?;
        match unseal(db_key, &id, &blob) {
            Ok(content) => result.push((id, content, created_at)),
            Err(e) => warn!("skipping undecryptable pending message {id}: {e}"),
        }
    }
    Ok(result)
}

/// Incoming messages that have not had a read receipt sent yet.
pub fn unacked_incoming_ids(conn: &Connection, local_username: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM messages WHERE recipient = ?1 AND read_acked = 0 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![local_username], |row| row.get::<_, String>(0))?;
    let mut ids = Vec::new();
    for row in rows {
        ids.push(row?);
    }
    Ok(ids)
}

pub fn mark_read_acked(conn: &Connection, ids: &[String]) -> AppResult<()> {
    for id in ids {
        conn.execute("UPDATE messages SET read_acked = 1 WHERE id = ?1", params![id])?;
    }
    Ok(())
}

/// Delete the entire local conversation (secure_delete=ON overwrites pages).
pub fn delete_all_messages(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM messages", [])?;
    // Reclaim and overwrite freed space.
    conn.execute_batch("VACUUM;")?;
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
    let mut rows = stmt.query(params![key])?;
    match rows.next()? {
        Some(row) => Ok(Some(row.get(0)?)),
        None => Ok(None),
    }
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings(key, value) VALUES(?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}
