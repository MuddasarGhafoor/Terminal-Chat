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

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, ErrorCode, OpenFlags, OptionalExtension, Row};
use serde::Serialize;
use tracing::{error, warn};
use zeroize::Zeroizing;

use crate::control::{self, Control, FileHeader};
use crate::crypto;
use crate::error::{AppError, AppResult};
use crate::files;
use crate::keys;
use crate::pin;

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

/// `messages.kind` values: a message people see, or a change to one.
const KIND_TEXT: i64 = 0;
const KIND_CONTROL: i64 = 1;
/// What this app tells the others about its keys. Only kept until it has arrived.
const KIND_SERVICE: i64 = 2;
/// Whoever has not been there for this long will ask by themselves.
const KEEP_SERVICE_MS: i64 = 40 * 24 * 60 * 60 * 1000;

/// `messages.file_state` values, for messages that announce a file. Whether its
/// contents are on this device is a column of its own, `file_here`.
///
/// It moves as soon as both people are online.
pub const FILE_GO: i64 = 0;
/// It waits for a click on this device: it is big, or it was paused.
pub const FILE_HOLD: i64 = 1;
/// Outgoing only: the other person has it.
pub const FILE_ARRIVED: i64 = 2;
/// It will never move: the sender has it no longer, or the receiver removed it.
pub const FILE_GONE: i64 = 3;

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

/// Which salt the key of this database was made with. Written together with the
/// newly sealed rows when the password changes (see account.rs).
pub const KEY_SALT_SETTING: &str = "db_salt";

/// Columns added after the first release: (name, definition).
const ADDED_COLUMNS: &[(&str, &str)] = &[
    ("kind", "INTEGER NOT NULL DEFAULT 0"),
    ("target_id", "TEXT"), // changes: the message they are about
    ("edited_at", "INTEGER"),
    ("deleted", "INTEGER NOT NULL DEFAULT 0"),
    ("needs_send", "INTEGER NOT NULL DEFAULT 0"), // outgoing: not on the relay yet
    ("reactions", "BLOB"), // sealed like `content`, see `Reactions`
    ("pinned", "INTEGER NOT NULL DEFAULT 0"),
    ("pin_changed_at", "INTEGER NOT NULL DEFAULT 0"),
    ("starred", "INTEGER NOT NULL DEFAULT 0"), // only on this device
    ("file_size", "INTEGER"), // set for messages that announce a file
    ("file_here", "INTEGER NOT NULL DEFAULT 0"),
    ("file_state", "INTEGER NOT NULL DEFAULT 0"),
];

/// The open database and the key its contents are sealed with. They sit behind
/// one lock, because changing the password replaces the key.
pub struct Store {
    pub conn: Connection,
    pub key: Zeroizing<[u8; 32]>,
}

/// Who reacted with what, and when. Taking a reaction back leaves an empty one,
/// so an older reaction that arrives late cannot bring it back.
type Reactions = BTreeMap<String, (String, i64)>;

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
    pub my_reaction: Option<String>,
    pub peer_reaction: Option<String>,
    pub pinned: bool,
    /// Only on this device.
    pub starred: bool,
    /// The file it announces is on this device.
    pub file_here: bool,
    pub file_state: i64,
}

/// A stored message that announces a file.
pub struct FileRow {
    pub outgoing: bool,
    pub here: bool,
    pub state: i64,
    pub header: FileHeader,
    pub name: String,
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
    conn.execute_batch(keys::SCHEMA)?;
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

/// Reactions are sealed like the text, but cannot be mistaken for it.
fn reactions_aad(id: &str) -> String {
    format!("{id}|reactions")
}

fn seal_reactions(db_key: &[u8; 32], id: &str, reactions: &Reactions) -> AppResult<Vec<u8>> {
    seal(db_key, &reactions_aad(id), &serde_json::to_string(reactions)?)
}

fn unseal_reactions(db_key: &[u8; 32], id: &str, blob: Option<&[u8]>) -> AppResult<Reactions> {
    match blob {
        Some(blob) => Ok(serde_json::from_str(&unseal(db_key, &reactions_aad(id), blob)?)?),
        None => Ok(Reactions::new()),
    }
}

/// Seal everything under a new key. `salt` is what the key was made with; it is
/// saved in the same step, so key and rows can never disagree.
pub fn change_key(store: &mut Store, new_key: Zeroizing<[u8; 32]>, salt: &str) -> AppResult<()> {
    let tx = store.conn.transaction()?;
    {
        let rows: Vec<(String, Vec<u8>, Option<Vec<u8>>)> = tx
            .prepare("SELECT id, content, reactions FROM messages")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        let mut update = tx.prepare("UPDATE messages SET content = ?1, reactions = ?2 WHERE id = ?3")?;
        for (id, content, reactions) in rows {
            let content = match unseal(&store.key, &id, &content) {
                Ok(text) => seal(&new_key, &id, &text)?,
                Err(e) => {
                    // It could not be shown before either.
                    warn!("leaving undecryptable message {id} as it is: {e}");
                    continue;
                }
            };
            let reactions = match unseal_reactions(&store.key, &id, reactions.as_deref()) {
                Ok(r) if !r.is_empty() => Some(seal_reactions(&new_key, &id, &r)?),
                _ => None,
            };
            update.execute(params![content, reactions, id])?;
        }
    }
    keys::reseal(&tx, &store.key, &new_key)?;
    pin::reseal(&tx, &store.key, &new_key)?;
    set_setting(&tx, KEY_SALT_SETTING, salt)?;
    tx.commit()?;
    store.key = new_key;
    // Overwrite what is left of the old rows. The change itself is done.
    if let Err(e) = store.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;") {
        warn!("cannot tidy up after changing the key: {e}");
    }
    Ok(())
}

/// The salt saved by [`change_key`], read without a password. None when the
/// password was never changed, or there is no readable database.
pub fn key_salt(path: &Path) -> Option<String> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE).ok()?;
    get_setting(&conn, KEY_SALT_SETTING).ok().flatten()
}

/// The size of the file a message announces, if it announces one.
fn stored_size(content: &str) -> Option<i64> {
    control::parse_file(content).map(|(header, _)| i64::try_from(header.size).unwrap_or(i64::MAX))
}

/// Insert a message (idempotent by id). Returns false if it already existed.
/// Changes to a message are stored too, so they can be re-sent and can still be
/// applied when the message they change arrives later; they never show up in
/// the history.
pub fn insert_message(conn: &Connection, db_key: &[u8; 32], m: &NewMessage<'_>) -> AppResult<bool> {
    let blob = seal(db_key, m.id, m.content)?;
    let change = control::parse(m.content);
    let kind = match &change {
        Some(change) if change.is_service() => KIND_SERVICE,
        _ if control::is_control(m.content) => KIND_CONTROL,
        _ => KIND_TEXT,
    };
    let target = change.map(|c| c.target().to_string());
    let file_size = stored_size(m.content);
    let inserted = conn.execute(
        "INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content,
                                        created_at, status, read_acked, needs_send, kind, target_id,
                                        file_size, file_state)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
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
            target,
            file_size,
            // Big files ask first. For the sender that is not a state of its own.
            if !m.needs_send && file_size.is_some_and(|size| size > files::ASK_ABOVE as i64) { FILE_HOLD } else { FILE_GO },
        ],
    )?;
    if inserted == 0 {
        return Ok(false);
    }
    match kind {
        KIND_CONTROL => apply_control(conn, db_key, m.sender, m.created_at, m.content)?,
        KIND_TEXT => apply_waiting_controls(conn, db_key, m.id)?,
        _ => {}
    }
    Ok(true)
}

/// Apply one change. Only the author of a message can edit or delete it; both
/// people can react and pin.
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
                "UPDATE messages SET content = ?1, deleted = ?2, edited_at = NULL,
                                     reactions = NULL, pinned = 0, starred = 0, file_size = NULL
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
        Some(Control::React { target, emoji }) => {
            let stored: Option<Option<Vec<u8>>> = conn
                .query_row(
                    "SELECT reactions FROM messages WHERE id = ?1 AND kind = 0 AND deleted = 0",
                    params![target],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(blob) = stored else { return Ok(()) };
            let mut reactions = unseal_reactions(db_key, target, blob.as_deref())?;
            if reactions.get(sender).is_some_and(|(_, at)| *at > created_at) {
                return Ok(());
            }
            reactions.insert(sender.to_string(), (emoji.to_string(), created_at));
            conn.execute(
                "UPDATE messages SET reactions = ?1 WHERE id = ?2",
                params![seal_reactions(db_key, target, &reactions)?, target],
            )?;
        }
        Some(Control::Pin { target, pinned }) => {
            conn.execute(
                "UPDATE messages SET pinned = ?1, pin_changed_at = ?2
                 WHERE id = ?3 AND kind = 0 AND deleted = 0 AND pin_changed_at <= ?2",
                params![pinned, created_at, target],
            )?;
        }
        Some(Control::File { target, arrived }) => {
            // Once it has arrived somewhere it stays that way.
            conn.execute(
                "UPDATE messages SET file_state = ?1
                 WHERE id = ?2 AND recipient = ?3 AND file_size IS NOT NULL AND file_state <> ?4",
                params![if arrived { FILE_ARRIVED } else { FILE_GONE }, target, sender, FILE_ARRIVED],
            )?;
        }
        Some(Control::Key { .. } | Control::AskAgain { .. } | Control::Again { .. }) => {}
        None => warn!("ignoring a change this version does not know"),
    }
    Ok(())
}

/// Apply changes that arrived before the message itself.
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
                             read_acked = 1, reactions = NULL, pinned = 0, starred = 0, file_size = NULL
         WHERE id = ?3 AND kind = 0",
        params![seal(db_key, id, "")?, DELETED_HERE, id],
    )?;
    conn.execute("DELETE FROM messages WHERE target_id = ?1 AND kind = 1 AND needs_send = 0", params![id])?;
    Ok(())
}

/// Everything about the file of one message, or None when it announces none.
pub fn get_file(conn: &Connection, db_key: &[u8; 32], local_username: &str, id: &str) -> AppResult<Option<FileRow>> {
    let row = conn
        .query_row(
            "SELECT sender, file_here, file_state, content FROM messages WHERE id = ?1 AND file_size IS NOT NULL",
            params![id],
            |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?, r.get::<_, Vec<u8>>(3)?)),
        )
        .optional()?;
    let Some((sender, here, state, blob)) = row else { return Ok(None) };
    let content = unseal(db_key, id, &blob)?;
    Ok(control::parse_file(&content).map(|(header, name)| FileRow {
        outgoing: sender == local_username,
        here,
        state,
        header,
        name: name.to_string(),
    }))
}

/// Files of the other person that should come here now, the oldest first, with
/// their size.
pub fn wanted_files(conn: &Connection, local_username: &str) -> AppResult<Vec<(String, i64)>> {
    Ok(conn
        .prepare(
            "SELECT id, file_size FROM messages
             WHERE recipient = ?1 AND file_size IS NOT NULL AND file_here = 0 AND file_state = ?2
             ORDER BY created_at ASC, id ASC",
        )?
        .query_map(params![local_username, FILE_GO], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

/// The messages that announce a file, the newest first.
pub fn list_files(conn: &Connection, db_key: &[u8; 32], local_username: &str) -> AppResult<Vec<MessageDto>> {
    let rows: Vec<RawRow> = conn
        .prepare(&format!(
            "SELECT {DTO_COLUMNS} FROM messages WHERE file_size IS NOT NULL AND kind = 0 AND deleted = 0
             ORDER BY created_at DESC, id DESC"
        ))?
        .query_map([], RawRow::read)?
        .collect::<Result<_, _>>()?;
    Ok(rows.into_iter().filter_map(|r| r.open(db_key, local_username)).collect())
}

/// Every message that announces a file, and whether that is supposed to be here.
pub fn all_files(conn: &Connection) -> AppResult<Vec<(String, bool)>> {
    Ok(conn
        .prepare("SELECT id, file_here FROM messages WHERE file_size IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

pub fn set_file_here(conn: &Connection, id: &str, here: bool) -> AppResult<()> {
    conn.execute(
        "UPDATE messages SET file_here = ?1 WHERE id = ?2 AND file_size IS NOT NULL",
        params![here, id],
    )?;
    Ok(())
}

/// The person removed a file from this device. One from the other person can be fetched
/// again, with a click.
pub fn file_removed(conn: &Connection, local_username: &str, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE messages SET file_here = 0, file_state = CASE WHEN recipient = ?1 THEN ?2 ELSE file_state END
         WHERE id = ?3 AND file_size IS NOT NULL",
        params![local_username, FILE_HOLD, id],
    )?;
    Ok(())
}

pub fn set_file_state(conn: &Connection, id: &str, state: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE messages SET file_state = ?1 WHERE id = ?2 AND file_size IS NOT NULL AND file_state <> ?3",
        params![state, id, FILE_ARRIVED],
    )?;
    Ok(())
}

const DTO_COLUMNS: &str = "id, sender, content, created_at, status, edited_at, deleted, reactions, pinned,
     starred, file_here, file_state";

/// A row as stored; decrypted by [`RawRow::open`].
struct RawRow {
    id: String,
    sender: String,
    blob: Vec<u8>,
    created_at: i64,
    status: i64,
    edited_at: Option<i64>,
    deleted: i64,
    reactions: Option<Vec<u8>>,
    pinned: bool,
    starred: bool,
    file_here: bool,
    file_state: i64,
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
            reactions: row.get(7)?,
            pinned: row.get(8)?,
            starred: row.get(9)?,
            file_here: row.get(10)?,
            file_state: row.get(11)?,
        })
    }

    /// A single undecryptable row (e.g. bit rot) must not take down the whole
    /// history, so it is logged and skipped.
    fn open(self, db_key: &[u8; 32], local_username: &str) -> Option<MessageDto> {
        let content = match unseal(db_key, &self.id, &self.blob) {
            Ok(content) => content,
            Err(e) => {
                warn!("skipping undecryptable message {}: {e}", self.id);
                return None;
            }
        };
        let mut reactions = unseal_reactions(db_key, &self.id, self.reactions.as_deref())
            .unwrap_or_else(|e| {
                warn!("skipping unreadable reactions of {}: {e}", self.id);
                Reactions::new()
            });
        reactions.retain(|_, (emoji, _)| !emoji.is_empty());
        let my_reaction = reactions.remove(local_username).map(|(emoji, _)| emoji);
        Some(MessageDto {
            direction: if self.sender == local_username { "out" } else { "in" }.to_string(),
            id: self.id,
            content,
            timestamp: self.created_at,
            status: self.status,
            edited: self.edited_at.is_some(),
            deleted: self.deleted == DELETED_FOR_ALL,
            my_reaction,
            peer_reaction: reactions.into_values().next().map(|(emoji, _)| emoji),
            pinned: self.pinned,
            starred: self.starred,
            file_here: self.file_here,
            file_state: self.file_state,
        })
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

/// Star a message, or take the star away. Nobody else sees it.
pub fn set_starred(conn: &Connection, id: &str, starred: bool) -> AppResult<()> {
    conn.execute(
        "UPDATE messages SET starred = ?1 WHERE id = ?2 AND kind = 0 AND deleted = 0",
        params![starred, id],
    )?;
    Ok(())
}

/// The pinned messages (the last one pinned first) or the starred ones (the
/// newest first).
pub fn list_marked(
    conn: &Connection,
    db_key: &[u8; 32],
    local_username: &str,
    pinned: bool,
) -> AppResult<Vec<MessageDto>> {
    let (column, order) = if pinned { ("pinned", "pin_changed_at") } else { ("starred", "created_at") };
    let rows: Vec<RawRow> = conn
        .prepare(&format!(
            "SELECT {DTO_COLUMNS} FROM messages WHERE kind = 0 AND deleted = 0 AND {column} = 1
             ORDER BY {order} DESC, id DESC"
        ))?
        .query_map([], RawRow::read)?
        .collect::<Result<_, _>>()?;
    Ok(rows.into_iter().filter_map(|r| r.open(db_key, local_username)).collect())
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

/// What still has to be handed to the relay, oldest first, at most `limit` of
/// it. A message deleted for everyone is skipped; its deletion is a row of its own.
pub fn unsent(
    conn: &Connection,
    db_key: &[u8; 32],
    local_username: &str,
    limit: Option<u32>,
) -> AppResult<Vec<Outgoing>> {
    let rows: Vec<(String, Vec<u8>, i64)> = conn
        .prepare(
            "SELECT id, content, created_at FROM messages
             WHERE sender = ?1 AND needs_send = 1 AND deleted = 0
             ORDER BY created_at ASC, id ASC LIMIT ?2",
        )?
        // SQLite reads -1 as "no limit".
        .query_map(params![local_username, limit.map_or(-1, i64::from)], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })?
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

/// One of our own messages or changes, for a device that could not open it.
pub fn own_message(conn: &Connection, db_key: &[u8; 32], local_username: &str, id: &str) -> AppResult<Option<Outgoing>> {
    let row: Option<(Vec<u8>, i64)> = conn
        .query_row(
            "SELECT content, created_at FROM messages WHERE id = ?1 AND sender = ?2 AND kind <> 2 AND deleted = 0",
            params![id, local_username],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    row.map(|(blob, created_at)| Ok(Outgoing { id: id.to_string(), content: unseal(db_key, id, &blob)?, created_at }))
        .transpose()
}

pub fn is_stored(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn.query_row("SELECT COUNT(*) > 0 FROM messages WHERE id = ?1", params![id], |r| r.get(0))?)
}

/// Remove what was only for the other apps and has arrived. `replaced` is a device
/// whose older announcements are no longer needed either.
pub fn tidy_service(conn: &Connection, replaced: Option<&str>, now: i64) -> AppResult<()> {
    conn.execute(
        "DELETE FROM messages WHERE kind = 2 AND (status = ?1 OR created_at < ?2 OR target_id = ?3)",
        params![STATUS_READ, now - KEEP_SERVICE_MS, replaced],
    )?;
    Ok(())
}

/// How many messages and changes still have to be handed to the relay.
pub fn unsent_count(conn: &Connection, local_username: &str) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM messages WHERE sender = ?1 AND needs_send = 1 AND deleted = 0 AND kind <> 2",
        params![local_username],
        |r| r.get(0),
    )?)
}

/// Whether a read receipt was already sent for this incoming message.
pub fn is_read_acked(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn
        .query_row("SELECT read_acked FROM messages WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?
        .unwrap_or(false))
}

/// The wall-clock time on this computer, which SQLite knows on every system.
pub fn local_time(format: &str) -> AppResult<String> {
    let conn = Connection::open_in_memory()?;
    Ok(conn.query_row("SELECT strftime(?1, 'now', 'localtime')", [format], |r| r.get(0))?)
}

/// The time as part of a file name, e.g. "2026-12-24-213059".
pub fn file_stamp() -> AppResult<String> {
    local_time("%Y-%m-%d-%H%M%S")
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
    // Not in backups of the first version.
    #[serde(default)]
    pub reactions: BTreeMap<String, (String, i64)>,
    /// When it was pinned; None when it is not.
    #[serde(default)]
    pub pinned_at: Option<i64>,
    #[serde(default)]
    pub starred: bool,
}

/// Every visible message, for a backup.
pub fn export_messages(conn: &Connection, db_key: &[u8; 32]) -> AppResult<Vec<BackupMessage>> {
    let mut stmt = conn.prepare(
        "SELECT id, sender, recipient, content, created_at, status, edited_at, deleted,
                CASE WHEN pinned = 1 THEN pin_changed_at END, starred, reactions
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
                reactions: Reactions::new(),
                pinned_at: r.get(8)?,
                starred: r.get(9)?,
            },
            r.get::<_, Vec<u8>>(3)?,
            r.get::<_, Option<Vec<u8>>>(10)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (mut message, blob, reactions) = row?;
        message.reactions = unseal_reactions(db_key, &message.id, reactions.as_deref()).unwrap_or_default();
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
        let mut reactions = m.reactions.clone();
        reactions.retain(|who, (emoji, _)| (who == local || who == peer) && control::is_reaction(emoji));
        let reactions = if reactions.is_empty() || m.deleted {
            None
        } else {
            Some(seal_reactions(db_key, &m.id, &reactions)?)
        };
        let file_size = stored_size(&m.content);
        added += tx.execute(
            "INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content,
                    created_at, status, read_acked, edited_at, deleted, needs_send,
                    reactions, pinned, pin_changed_at, starred, file_size, file_state)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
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
                reactions,
                m.pinned_at.is_some() && !m.deleted,
                m.pinned_at.unwrap_or(0),
                m.starred && !m.deleted,
                file_size,
                // Files are not in a backup. The other person may still have it.
                if file_size.is_some() { FILE_HOLD } else { FILE_GO },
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

/// How many incoming messages are unread, and the first of them.
pub fn first_unread(conn: &Connection, local_username: &str) -> AppResult<Option<(String, i64)>> {
    Ok(conn
        .query_row(
            "SELECT id, COUNT(*) OVER () FROM messages
             WHERE recipient = ?1 AND read_acked = 0 AND kind = 0 AND deleted <> 2
             ORDER BY created_at ASC, id ASC LIMIT 1",
            params![local_username],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// How many incoming messages are unread, asked without a password.
pub fn unread_count(path: &Path, local_username: &str) -> u32 {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .ok()
        .and_then(|conn| first_unread(&conn, local_username).ok().flatten())
        .map_or(0, |(_, count)| count as u32)
}

/// The relay has the read receipts for these messages.
pub fn mark_read_acked(conn: &Connection, ids: &[String]) -> AppResult<()> {
    // One step for all of them: each step on its own waits for the disk.
    let tx = conn.unchecked_transaction()?;
    for id in ids {
        tx.execute("UPDATE messages SET read_acked = 1 WHERE id = ?1", params![id])?;
    }
    tx.commit()?;
    Ok(())
}

/// Delete the entire local conversation (secure_delete=ON overwrites pages).
pub fn delete_all_messages(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM messages WHERE kind <> 2", [])?;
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
        assert!(unsent(&conn, &KEY, "alpha", None).unwrap().is_empty());
        resend_unread(&conn, "alpha").unwrap();
        let ids: Vec<_> = unsent(&conn, &KEY, "alpha", None).unwrap().into_iter().map(|m| m.id).collect();
        assert_eq!(ids, ["m2", "m3"]);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn waiting_messages_are_counted_and_offered_oldest_first() {
        let (dir, conn) = open_test("waiting");
        for (id, at) in [("m2", 2), ("m1", 1), ("m3", 3)] {
            add(&conn, id, "alpha", "hello", at);
        }
        add(&conn, "in", "beta", "hi", 0);
        let oldest = || unsent(&conn, &KEY, "alpha", Some(1)).unwrap().pop().map(|m| m.id);
        assert_eq!((unsent_count(&conn, "alpha").unwrap(), oldest().as_deref()), (3, Some("m1")));
        for id in ["m1", "m2", "m3"] {
            mark_sent(&conn, id).unwrap();
        }
        assert_eq!((unsent_count(&conn, "alpha").unwrap(), oldest()), (0, None));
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
        let ids: Vec<_> = unsent(&conn, &KEY, "alpha", None).unwrap().into_iter().map(|m| m.id).collect();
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

    fn get(conn: &Connection, id: &str) -> MessageDto {
        get_message(conn, &KEY, "alpha", id).unwrap().unwrap()
    }

    #[test]
    fn the_newest_reaction_of_each_person_counts() {
        let (dir, conn) = open_test("react");
        // A reaction that is here before its message waits for it.
        add(&conn, "r1", "beta", &control::encode_reaction("m1", "A"), 20);
        add(&conn, "m1", "alpha", "text", 10);
        assert_eq!(get(&conn, "m1").peer_reaction.as_deref(), Some("A"));
        add(&conn, "r2", "alpha", &control::encode_reaction("m1", "B"), 21);
        add(&conn, "r3", "beta", &control::encode_reaction("m1", ""), 30);
        add(&conn, "r4", "beta", &control::encode_reaction("m1", "late"), 25);
        let m = get(&conn, "m1");
        assert_eq!((m.my_reaction.as_deref(), m.peer_reaction), (Some("B"), None));
        // Deleting the message takes the reactions with it.
        add(&conn, "d1", "alpha", &control::encode_delete("m1"), 40);
        add(&conn, "r5", "beta", &control::encode_reaction("m1", "C"), 50);
        let m = get(&conn, "m1");
        assert!(m.deleted && m.my_reaction.is_none() && m.peer_reaction.is_none());
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn pins_and_stars_are_listed() {
        let (dir, conn) = open_test("marks");
        for (i, id) in ["m1", "m2", "m3"].into_iter().enumerate() {
            add(&conn, id, "alpha", id, 10 + i as i64);
        }
        add(&conn, "p1", "beta", &control::encode_pin("m3", true), 20);
        add(&conn, "p2", "alpha", &control::encode_pin("m1", true), 21);
        add(&conn, "p3", "alpha", &control::encode_pin("m2", true), 22);
        add(&conn, "p4", "beta", &control::encode_pin("m2", false), 23);
        set_starred(&conn, "m2", true).unwrap();
        let ids = |pinned| -> Vec<String> {
            list_marked(&conn, &KEY, "alpha", pinned).unwrap().into_iter().map(|m| m.id).collect()
        };
        assert_eq!(ids(true), ["m1", "m3"]);
        assert_eq!(ids(false), ["m2"]);
        delete_here(&conn, &KEY, "m1").unwrap();
        assert_eq!(ids(true), ["m3"]);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_new_key_opens_everything_and_the_old_one_nothing() {
        let (dir, conn) = open_test("rekey");
        add(&conn, "m1", "alpha", "text", 10);
        add(&conn, "r1", "beta", &control::encode_reaction("m1", "A"), 11);
        let mut store = Store { conn, key: Zeroizing::new(KEY) };
        change_key(&mut store, Zeroizing::new([7u8; 32]), "new salt").unwrap();
        let page = list_page(&store.conn, &store.key, "alpha", None, 10).unwrap();
        assert_eq!(page.messages[0].content, "text");
        assert_eq!(page.messages[0].peer_reaction.as_deref(), Some("A"));
        assert!(texts(&store.conn).is_empty());
        assert_eq!(key_salt(&dir.join("t.db")).as_deref(), Some("new salt"));
        drop(store);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_backup_keeps_reactions_pins_and_stars() {
        let (dir, conn) = open_test("backup-from");
        add(&conn, "m1", "beta", "text", 10);
        add(&conn, "r1", "alpha", &control::encode_reaction("m1", "A"), 11);
        add(&conn, "p1", "alpha", &control::encode_pin("m1", true), 12);
        set_starred(&conn, "m1", true).unwrap();
        let saved = export_messages(&conn, &KEY).unwrap();
        let (dir2, mut other) = open_test("backup-to");
        assert_eq!(import_messages(&mut other, &KEY, "alpha", "beta", &saved).unwrap(), 1);
        let m = get(&other, "m1");
        assert!(m.pinned && m.starred && m.my_reaction.as_deref() == Some("A"));
        drop((conn, other));
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(dir2);
    }

    #[test]
    fn files_wait_until_they_are_here_or_gone() {
        let (dir, mut conn) = open_test("files");
        let file = |size: u64| {
            let header = FileHeader { key: "a2V5".into(), size, width: None, height: None, voice: None };
            control::encode_file(None, &header, "photo.jpg").unwrap()
        };
        let wanted = |conn: &Connection| -> Vec<String> {
            wanted_files(conn, "alpha").unwrap().into_iter().map(|(id, _)| id).collect()
        };
        add(&conn, "text", "beta", "hello", 1);
        add(&conn, "small", "beta", &file(5), 2);
        add(&conn, "big", "beta", &file(files::ASK_ABOVE + 1), 3);
        add(&conn, "mine", "alpha", &file(files::ASK_ABOVE + 1), 4);
        assert_eq!(wanted(&conn), ["small"]);
        assert_eq!(get(&conn, "big").file_state, FILE_HOLD);
        set_file_state(&conn, "big", FILE_GO).unwrap();
        set_file_here(&conn, "small", true).unwrap();
        assert_eq!(wanted(&conn), ["big"]);
        let row = get_file(&conn, &KEY, "alpha", "small").unwrap().unwrap();
        assert!(!row.outgoing && row.here && row.name == "photo.jpg" && row.header.size == 5);
        assert!(get_file(&conn, &KEY, "alpha", "text").unwrap().is_none());

        // Only the person who gets a file can say that it has arrived.
        add(&conn, "f1", "alpha", &control::encode_file_state("mine", true), 5);
        assert_eq!(get(&conn, "mine").file_state, FILE_GO);
        add(&conn, "f2", "beta", &control::encode_file_state("mine", true), 6);
        add(&conn, "f3", "beta", &control::encode_file_state("mine", false), 7);
        assert_eq!(get(&conn, "mine").file_state, FILE_ARRIVED);

        // Removed from this device, it comes back only after a click.
        add(&conn, "f4", "alpha", &control::encode_file_state("small", true), 8);
        file_removed(&conn, "alpha", "small").unwrap();
        file_removed(&conn, "alpha", "mine").unwrap();
        assert!(!get(&conn, "small").file_here && get(&conn, "small").file_state == FILE_HOLD);
        assert_eq!(get(&conn, "mine").file_state, FILE_ARRIVED);
        set_file_state(&conn, "small", FILE_GO).unwrap();
        assert!(wanted(&conn).contains(&"small".to_string()));

        // From a backup it does not start by itself.
        let saved = export_messages(&conn, &KEY).unwrap();
        delete_all_messages(&conn).unwrap();
        import_messages(&mut conn, &KEY, "alpha", "beta", &saved).unwrap();
        let small = get(&conn, "small");
        assert!(!small.file_here && small.file_state == FILE_HOLD && wanted(&conn).is_empty());

        // A deleted message announces nothing any more.
        add(&conn, "d1", "beta", &control::encode_delete("small"), 8);
        delete_here(&conn, &KEY, "big").unwrap();
        let left: Vec<String> = all_files(&conn).unwrap().into_iter().map(|(id, _)| id).collect();
        assert_eq!(left, ["mine"]);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_first_unread_message_is_found() {
        let (dir, conn) = open_test("unread");
        assert_eq!(first_unread(&conn, "alpha").unwrap(), None);
        for (i, id) in ["m1", "m2", "m3"].into_iter().enumerate() {
            add(&conn, id, "beta", id, 10 + i as i64);
        }
        mark_read_acked(&conn, &["m1".into()]).unwrap();
        assert_eq!(first_unread(&conn, "alpha").unwrap(), Some(("m2".into(), 2)));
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
