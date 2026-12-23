//! Local encrypted storage (SQLite via rusqlite, bundled build).
//!
//! Message plaintext is sealed with AES-256-GCM under the password-derived
//! database key BEFORE insertion, so SQLite never sees message content. All
//! statements use bound parameters exclusively (no string interpolation), so
//! SQL injection is structurally impossible. `secure_delete=ON` makes the
//! "Delete chat" feature overwrite freed pages.
//!
//! Corruption handling: if the database file is damaged, it is moved aside
//! (`*.corrupt-<timestamp>`) and a fresh database is created; messaging
//! continues with an empty local history rather than crashing. Any other error
//! (a locked or read-only file) is reported and leaves the file alone.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, ErrorCode, OpenFlags, OptionalExtension, Row};
use serde::Serialize;
use tracing::{error, warn};

use crate::control::{self, Control};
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

/// `messages.deleted` values.
const NOT_DELETED: i64 = 0;
/// Deleted for everyone; shown as "Message deleted".
const DELETED_FOR_ALL: i64 = 1;
/// Deleted on this device only. The empty row stays, so a message the relay
/// delivers again does not come back.
const DELETED_HERE: i64 = 2;

/// `messages.kind` values: a message people see, or an edit / deletion.
const KIND_TEXT: i64 = 0;
const KIND_CONTROL: i64 = 1;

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

/// Columns added after the first release: (name, definition).
const ADDED_COLUMNS: &[(&str, &str)] = &[
    ("kind", "INTEGER NOT NULL DEFAULT 0"),
    ("target_id", "TEXT"), // edits / deletions: the message they change
    ("edited_at", "INTEGER"),
    ("deleted", "INTEGER NOT NULL DEFAULT 0"),
    ("needs_send", "INTEGER NOT NULL DEFAULT 0"), // outgoing: not on the relay yet
];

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
    pub edited: bool,
    /// Deleted for everyone; `content` is empty.
    pub deleted: bool,
}

/// One page of history, oldest first.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePage {
    pub messages: Vec<MessageDto>,
    pub has_more: bool,
}

/// A message about to be stored.
pub struct NewMessage<'a> {
    pub id: &'a str,
    pub sender: &'a str,
    pub recipient: &'a str,
    pub content: &'a str,
    pub created_at: i64,
    pub status: i64,
    pub read_acked: bool,
    /// Outgoing only: still has to be handed to the relay.
    pub needs_send: bool,
}

/// A message (or edit) waiting to be handed to the relay.
pub struct Outgoing {
    pub id: String,
    pub content: String,
    pub created_at: i64,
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
    add_missing_columns(&conn)?;
    Ok(conn)
}

fn add_missing_columns(conn: &Connection) -> AppResult<()> {
    let existing: Vec<String> = conn
        .prepare("SELECT name FROM pragma_table_info('messages')")?
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for (name, definition) in ADDED_COLUMNS {
        if existing.iter().any(|c| c == name) {
            continue;
        }
        conn.execute_batch(&format!("ALTER TABLE messages ADD COLUMN {name} {definition}"))?;
        if *name == "needs_send" {
            // Messages an older version had not handed to the relay yet.
            conn.execute(
                "UPDATE messages SET needs_send = 1 WHERE status = 0
                 AND sender IN (SELECT username FROM users WHERE is_local = 1)",
                [],
            )?;
        }
    }
    conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_messages_target ON messages(target_id)")?;
    Ok(())
}

fn is_damaged(err: &AppError) -> bool {
    matches!(err, AppError::Damaged(_))
}

/// Open (or create) the local database, recovering from corruption by
/// moving the damaged file aside and starting fresh.
pub fn open(path: &Path, local_username: &str, peer_username: &str, local_pub: &str, peer_pub: &str) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = match open_raw(path) {
        Ok(conn) => conn,
        Err(first_err) if !is_damaged(&first_err) => return Err(first_err),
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
/// Edits and deletions are stored too, so they can be re-sent and can still be
/// applied when the message they change arrives later; they never show up in
/// the history.
pub fn insert_message(conn: &Connection, db_key: &[u8; 32], m: &NewMessage<'_>) -> AppResult<bool> {
    let blob = seal(db_key, m.id, m.content)?;
    let kind = if control::is_control(m.content) { KIND_CONTROL } else { KIND_TEXT };
    let target = control::parse(m.content).map(|c| c.target().to_string());
    let inserted = conn.execute(
        "INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content,
                                        created_at, status, read_acked, needs_send, kind, target_id)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            m.id,
            conversation_id(m.sender, m.recipient),
            m.sender,
            m.recipient,
            blob,
            m.created_at,
            m.status,
            m.read_acked,
            m.needs_send,
            kind,
            target
        ],
    )?;
    if inserted == 0 {
        return Ok(false);
    }
    if kind == KIND_CONTROL {
        apply_control(conn, db_key, m.sender, m.created_at, m.content)?;
    } else {
        apply_waiting_controls(conn, db_key, m.id)?;
    }
    Ok(true)
}

/// Apply one edit or deletion. Only the author of a message can change it.
fn apply_control(
    conn: &Connection,
    db_key: &[u8; 32],
    sender: &str,
    created_at: i64,
    content: &str,
) -> AppResult<()> {
    match control::parse(content) {
        Some(Control::Edit { target, content }) => {
            conn.execute(
                "UPDATE messages SET content = ?1, edited_at = ?2
                 WHERE id = ?3 AND sender = ?4 AND kind = 0 AND deleted = 0
                   AND COALESCE(edited_at, 0) <= ?2",
                params![seal(db_key, target, content)?, created_at, target, sender],
            )?;
        }
        Some(Control::Delete { target }) => {
            conn.execute(
                "UPDATE messages SET content = ?1, deleted = ?2, edited_at = NULL
                 WHERE id = ?3 AND sender = ?4 AND kind = 0 AND deleted = 0",
                params![seal(db_key, target, "")?, DELETED_FOR_ALL, target, sender],
            )?;
            // The old text also lives in earlier edits of this message.
            conn.execute(
                "DELETE FROM messages WHERE target_id = ?1 AND sender = ?2 AND kind = 1
                   AND created_at < ?3",
                params![target, sender, created_at],
            )?;
        }
        None => warn!("ignoring a malformed edit or deletion"),
    }
    Ok(())
}

/// Apply edits and deletions that arrived before the message itself.
fn apply_waiting_controls(conn: &Connection, db_key: &[u8; 32], id: &str) -> AppResult<()> {
    let waiting: Vec<(String, String, Vec<u8>, i64)> = conn
        .prepare(
            "SELECT id, sender, content, created_at FROM messages
             WHERE target_id = ?1 AND kind = 1 ORDER BY created_at ASC, id ASC",
        )?
        .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<_, _>>()?;
    for (control_id, sender, blob, created_at) in waiting {
        let content = unseal(db_key, &control_id, &blob)?;
        apply_control(conn, db_key, &sender, created_at, &content)?;
    }
    Ok(())
}

/// Hide a message on this device only.
pub fn delete_here(conn: &Connection, db_key: &[u8; 32], id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE messages SET content = ?1, deleted = ?2, edited_at = NULL, needs_send = 0,
                             read_acked = 1
         WHERE id = ?3 AND kind = 0",
        params![seal(db_key, id, "")?, DELETED_HERE, id],
    )?;
    conn.execute("DELETE FROM messages WHERE target_id = ?1 AND kind = 1 AND needs_send = 0", params![id])?;
    Ok(())
}

const DTO_COLUMNS: &str = "id, sender, content, created_at, status, edited_at, deleted";

/// A row as stored; decrypted by [`RawRow::open`].
struct RawRow {
    id: String,
    sender: String,
    blob: Vec<u8>,
    created_at: i64,
    status: i64,
    edited_at: Option<i64>,
    deleted: i64,
}

impl RawRow {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(RawRow {
            id: row.get(0)?,
            sender: row.get(1)?,
            blob: row.get(2)?,
            created_at: row.get(3)?,
            status: row.get(4)?,
            edited_at: row.get(5)?,
            deleted: row.get(6)?,
        })
    }

    /// A single undecryptable row (e.g. bit rot) must not take down the whole
    /// history, so it is logged and skipped.
    fn open(self, db_key: &[u8; 32], local_username: &str) -> Option<MessageDto> {
        match unseal(db_key, &self.id, &self.blob) {
            Ok(content) => Some(MessageDto {
                direction: if self.sender == local_username { "out" } else { "in" }.to_string(),
                id: self.id,
                content,
                timestamp: self.created_at,
                status: self.status,
                edited: self.edited_at.is_some(),
                deleted: self.deleted == DELETED_FOR_ALL,
            }),
            Err(e) => {
                warn!("skipping undecryptable message {}: {e}", self.id);
                None
            }
        }
    }
}

/// The newest `limit` messages, or the newest ones older than `before`
/// (timestamp and id of the oldest message already shown).
pub fn list_page(
    conn: &Connection,
    db_key: &[u8; 32],
    local_username: &str,
    before: Option<(i64, &str)>,
    limit: usize,
) -> AppResult<MessagePage> {
    let (ts, id) = before.unwrap_or((i64::MAX, ""));
    let mut rows: Vec<RawRow> = conn
        .prepare(&format!(
            "SELECT {DTO_COLUMNS} FROM messages
             WHERE kind = 0 AND deleted <> 2 AND (created_at, id) < (?1, ?2)
             ORDER BY created_at DESC, id DESC LIMIT ?3"
        ))?
        .query_map(params![ts, id, (limit + 1) as i64], RawRow::read)?
        .collect::<Result<_, _>>()?;
    let has_more = rows.len() > limit;
    rows.truncate(limit);
    rows.reverse();
    let messages = rows.into_iter().filter_map(|r| r.open(db_key, local_username)).collect();
    Ok(MessagePage { messages, has_more })
}

/// One visible message, if it is stored here.
pub fn get_message(
    conn: &Connection,
    db_key: &[u8; 32],
    local_username: &str,
    id: &str,
) -> AppResult<Option<MessageDto>> {
    let row = conn
        .prepare(&format!(
            "SELECT {DTO_COLUMNS} FROM messages WHERE id = ?1 AND kind = 0 AND deleted <> 2"
        ))?
        .query_row(params![id], RawRow::read)
        .optional()?;
    Ok(row.and_then(|r| r.open(db_key, local_username)))
}

/// Search the whole history, newest matches first in the scan, returned oldest
/// first. Contents are encrypted, so every message is opened and compared here.
pub fn search(
    conn: &Connection,
    db_key: &[u8; 32],
    local_username: &str,
    query: &str,
    limit: usize,
) -> AppResult<Vec<MessageDto>> {
    let needle = query.trim().to_lowercase();
    let mut stmt = conn.prepare(&format!(
        "SELECT {DTO_COLUMNS} FROM messages WHERE kind = 0 AND deleted = 0
         ORDER BY created_at DESC, id DESC"
    ))?;
    let mut found = Vec::new();
    for row in stmt.query_map([], RawRow::read)? {
        let Some(message) = row?.open(db_key, local_username) else { continue };
        if control::visible_body(&message.content).to_lowercase().contains(&needle) {
            found.push(message);
            if found.len() == limit {
                break;
            }
        }
    }
    found.reverse();
    Ok(found)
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

/// The relay has accepted this message.
pub fn mark_sent(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("UPDATE messages SET needs_send = 0 WHERE id = ?1", params![id])?;
    Ok(())
}

/// The relay lost its queue: everything the other person has not read may have
/// to be sent again. Their app ignores what it already has.
pub fn resend_unread(conn: &Connection, local_username: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE messages SET needs_send = 1 WHERE sender = ?1 AND status < ?2 AND deleted = 0",
        params![local_username, STATUS_READ],
    )?;
    Ok(())
}

/// Everything that still has to be handed to the relay, oldest first. A
/// message deleted for everyone is skipped; its deletion is a row of its own.
pub fn unsent(conn: &Connection, db_key: &[u8; 32], local_username: &str) -> AppResult<Vec<Outgoing>> {
    let rows: Vec<(String, Vec<u8>, i64)> = conn
        .prepare(
            "SELECT id, content, created_at FROM messages
             WHERE sender = ?1 AND needs_send = 1 AND deleted = 0 ORDER BY created_at ASC, id ASC",
        )?
        .query_map(params![local_username], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut result = Vec::new();
    for (id, blob, created_at) in rows {
        match unseal(db_key, &id, &blob) {
            Ok(content) => result.push(Outgoing { id, content, created_at }),
            Err(e) => warn!("skipping undecryptable unsent message {id}: {e}"),
        }
    }
    Ok(result)
}

/// Whether a read receipt was already sent for this incoming message.
pub fn is_read_acked(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn
        .query_row("SELECT read_acked FROM messages WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?
        .unwrap_or(false))
}

/// Local wall-clock time for a file name, e.g. "2026-12-24-2130".
pub fn file_stamp() -> AppResult<String> {
    let conn = Connection::open_in_memory()?;
    Ok(conn.query_row("SELECT strftime('%Y-%m-%d-%H%M%S', 'now', 'localtime')", [], |r| r.get(0))?)
}

/// A message as written to a backup file (inside the encrypted part).
#[derive(Debug, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupMessage {
    pub id: String,
    pub sender: String,
    pub recipient: String,
    pub content: String,
    pub created_at: i64,
    pub status: i64,
    pub edited_at: Option<i64>,
    pub deleted: bool,
}

/// Every visible message, for a backup.
pub fn export_messages(conn: &Connection, db_key: &[u8; 32]) -> AppResult<Vec<BackupMessage>> {
    let mut stmt = conn.prepare(
        "SELECT id, sender, recipient, content, created_at, status, edited_at, deleted
         FROM messages WHERE kind = 0 AND deleted <> 2 ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            BackupMessage {
                id: r.get(0)?,
                sender: r.get(1)?,
                recipient: r.get(2)?,
                content: String::new(),
                created_at: r.get(4)?,
                status: r.get(5)?,
                edited_at: r.get(6)?,
                deleted: r.get::<_, i64>(7)? == DELETED_FOR_ALL,
            },
            r.get::<_, Vec<u8>>(3)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (mut message, blob) = row?;
        match unseal(db_key, &message.id, &blob) {
            Ok(content) => {
                message.content = content;
                out.push(message);
            }
            Err(e) => warn!("leaving undecryptable message {} out of the backup: {e}", message.id),
        }
    }
    Ok(out)
}

/// Add the messages of a backup that are not here yet. Returns how many.
pub fn import_messages(
    conn: &mut Connection,
    db_key: &[u8; 32],
    local: &str,
    peer: &str,
    messages: &[BackupMessage],
) -> AppResult<usize> {
    let tx = conn.transaction()?;
    let mut added = 0;
    for m in messages {
        let ours = m.sender == local && m.recipient == peer;
        let theirs = m.sender == peer && m.recipient == local;
        if !(ours || theirs) || control::is_control(&m.content) || m.id.is_empty() || m.id.len() > 64 {
            return Err(AppError::InvalidInput("this backup belongs to a different chat".into()));
        }
        added += tx.execute(
            "INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content,
                    created_at, status, read_acked, edited_at, deleted, needs_send)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10)",
            params![
                m.id,
                conversation_id(local, peer),
                m.sender,
                m.recipient,
                seal(db_key, &m.id, &m.content)?,
                m.created_at,
                m.status.clamp(STATUS_PENDING, STATUS_READ),
                m.edited_at,
                if m.deleted { DELETED_FOR_ALL } else { NOT_DELETED },
                ours && m.status == STATUS_PENDING && !m.deleted,
            ],
        )?;
    }
    tx.commit()?;
    Ok(added)
}

/// Incoming messages that have not had a read receipt sent yet.
pub fn unacked_incoming_ids(conn: &Connection, local_username: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM messages WHERE recipient = ?1 AND read_acked = 0 AND kind = 0 ORDER BY created_at ASC",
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

/// Turn a SQLite error into an app error, keeping "the file is damaged" apart
/// from every other failure.
impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        match e.sqlite_error_code() {
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => {
                AppError::Damaged(e.to_string())
            }
            _ => AppError::Database(e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [9u8; 32];

    fn open_test(name: &str) -> (PathBuf, Connection) {
        let dir = std::env::temp_dir().join(format!("tc-db-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let conn = open(&dir.join("t.db"), "alpha", "beta", "pa", "pb").unwrap();
        (dir, conn)
    }

    fn add(conn: &Connection, id: &str, sender: &str, content: &str, at: i64) -> bool {
        let recipient = if sender == "alpha" { "beta" } else { "alpha" };
        insert_message(
            conn,
            &KEY,
            &NewMessage {
                id,
                sender,
                recipient,
                content,
                created_at: at,
                status: STATUS_PENDING,
                read_acked: false,
                needs_send: sender == "alpha",
            },
        )
        .unwrap()
    }

    fn texts(conn: &Connection) -> Vec<String> {
        let page = list_page(conn, &KEY, "alpha", None, 100).unwrap();
        page.messages.into_iter().map(|m| m.content).collect()
    }

    #[test]
    fn pages_cover_the_history_without_gaps_or_repeats() {
        let (dir, conn) = open_test("pages");
        for i in 0..25 {
            // Pairs share a timestamp, so the id has to break the tie.
            add(&conn, &format!("m{i:02}"), "alpha", &format!("t{i}"), 1000 + i / 2);
        }
        let mut seen = Vec::new();
        let mut before: Option<(i64, String)> = None;
        loop {
            let cursor = before.as_ref().map(|(t, i)| (*t, i.as_str()));
            let page = list_page(&conn, &KEY, "alpha", cursor, 10).unwrap();
            before = Some((page.messages[0].timestamp, page.messages[0].id.clone()));
            seen.splice(0..0, page.messages.into_iter().map(|m| m.id));
            if !page.has_more {
                break;
            }
        }
        assert_eq!(seen, (0..25).map(|i| format!("m{i:02}")).collect::<Vec<_>>());
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_the_author_can_edit_or_delete() {
        let (dir, conn) = open_test("author");
        add(&conn, "m1", "beta", "original", 10);
        add(&conn, "c1", "alpha", &control::encode_edit("m1", "forged"), 11);
        add(&conn, "c2", "alpha", &control::encode_delete("m1"), 12);
        assert_eq!(texts(&conn), ["original"]);
        add(&conn, "c3", "beta", &control::encode_edit("m1", "fixed"), 13);
        assert_eq!(texts(&conn), ["fixed"]);
        add(&conn, "c4", "beta", &control::encode_delete("m1"), 14);
        let page = list_page(&conn, &KEY, "alpha", None, 10).unwrap();
        assert!(page.messages[0].deleted && page.messages[0].content.is_empty());
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn changes_that_arrive_early_or_late_still_end_right() {
        let (dir, conn) = open_test("order");
        // The newer edit arrives first, then the message, then the older edit.
        add(&conn, "c2", "beta", &control::encode_edit("m1", "second"), 30);
        add(&conn, "m1", "beta", "original", 10);
        assert_eq!(texts(&conn), ["second"]);
        add(&conn, "c1", "beta", &control::encode_edit("m1", "first"), 20);
        assert_eq!(texts(&conn), ["second"]);
        // A message deleted here stays gone when it is delivered again.
        delete_here(&conn, &KEY, "m1").unwrap();
        assert!(!add(&conn, "m1", "beta", "original", 10));
        assert!(texts(&conn).is_empty());
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn unread_messages_are_sent_again_after_a_relay_restart() {
        let (dir, conn) = open_test("resend");
        for id in ["m1", "m2", "m3"] {
            add(&conn, id, "alpha", id, 10);
            mark_sent(&conn, id).unwrap();
        }
        upgrade_status(&conn, &["m1".into()], STATUS_READ).unwrap();
        upgrade_status(&conn, &["m2".into()], STATUS_DELIVERED).unwrap();
        assert!(unsent(&conn, &KEY, "alpha").unwrap().is_empty());
        resend_unread(&conn, "alpha").unwrap();
        let ids: Vec<_> = unsent(&conn, &KEY, "alpha").unwrap().into_iter().map(|m| m.id).collect();
        assert_eq!(ids, ["m2", "m3"]);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn opens_a_database_from_the_first_version() {
        let dir = std::env::temp_dir().join(format!("tc-db-test-old-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.db");
        {
            let old = Connection::open(&path).unwrap();
            old.execute_batch(SCHEMA).unwrap();
            seed(&old, "alpha", "beta", "pa", "pb").unwrap();
            for (id, sender) in [("m1", "alpha"), ("m2", "beta")] {
                old.execute(
                    "INSERT INTO messages(id, conversation_id, sender, recipient, content, created_at, status)
                     VALUES(?1, 'alpha:beta', ?2, 'x', ?3, 5, 0)",
                    params![id, sender, seal(&KEY, id, id).unwrap()],
                )
                .unwrap();
            }
        }
        let conn = open(&path, "alpha", "beta", "pa", "pb").unwrap();
        assert_eq!(texts(&conn), ["m1", "m2"]);
        // Only our own unsent message is queued, not the incoming one.
        let ids: Vec<_> = unsent(&conn, &KEY, "alpha").unwrap().into_iter().map(|m| m.id).collect();
        assert_eq!(ids, ["m1"]);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_damaged_file_is_moved_aside() {
        let dir = std::env::temp_dir().join(format!("tc-db-test-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.db");
        std::fs::write(&path, vec![b'x'; 8192]).unwrap();
        let conn = open(&path, "alpha", "beta", "pa", "pb").unwrap();
        assert!(texts(&conn).is_empty());
        let moved = std::fs::read_dir(&dir).unwrap().flatten()
            .any(|f| f.file_name().to_string_lossy().contains(".corrupt-"));
        assert!(moved);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn search_ignores_case_and_reply_headers() {
        let (dir, conn) = open_test("search");
        add(&conn, "m1", "alpha", "Hello World", 1);
        add(&conn, "m2", "beta", "\u{1e}hello-id\u{1f}answer", 2);
        let found = search(&conn, &KEY, "alpha", "hello", 10).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, "m1");
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }
}
