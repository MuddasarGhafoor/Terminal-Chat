// Encrypted local message store (SQLite via op-sqlite).
//
// A faithful port of desktop/src-tauri/src/db.rs: message plaintext is sealed
// with AES-256-GCM under the password-derived database key BEFORE it reaches
// SQLite (content BLOB = 12-byte nonce || ciphertext, AAD = message id), so the
// database never holds plaintext. The schema, conversation-id derivation, and
// status codes are identical to the desktop, and every device keeps its own
// independent encrypted database.

import {open, type DB} from '@op-engineering/op-sqlite';
import {isControl, parseChange} from '@shared/messageText';
import {STATUS, type Message, type MessageStatus} from '@shared/types';

import {aeadDecrypt, aeadEncrypt, dbAad} from './crypto';
import {bytesToUtf8, concatBytes, utf8ToBytes} from '../lib/encoding';

const SCHEMA = `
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
    content         BLOB NOT NULL,
    created_at      INTEGER NOT NULL,
    status          INTEGER NOT NULL DEFAULT 0,
    read_acked      INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_status  ON messages(status);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
`;

// Columns added after the first release: [name, definition].
const ADDED_COLUMNS = [
  ['kind', 'INTEGER NOT NULL DEFAULT 0'], // 1 = an edit or deletion, not shown
  ['target_id', 'TEXT'], // edits / deletions: the message they change
  ['edited_at', 'INTEGER'],
  ['deleted', 'INTEGER NOT NULL DEFAULT 0'],
  ['needs_send', 'INTEGER NOT NULL DEFAULT 0'], // outgoing: not on the relay yet
] as const;

const DELETED_FOR_ALL = 1;
// Deleted on this device only. The empty row stays, so a message the relay
// delivers again does not come back.
const DELETED_HERE = 2;

const MESSAGE_COLUMNS = 'id, sender, content, created_at, status, edited_at, deleted';

export interface NewMessage {
  id: string;
  sender: string;
  recipient: string;
  content: string;
  createdAt: number;
  status: MessageStatus;
  readAcked: boolean;
  needsSend: boolean;
}

function conversationId(userA: string, userB: string): string {
  const [lo, hi] = userA <= userB ? [userA, userB] : [userB, userA];
  return `${lo}:${hi}`;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  return bytes.slice().buffer;
}

/** Owns the encrypted database for one authenticated session. */
export class MessageStore {
  private db: DB;
  private dbKey: Uint8Array;
  private localUsername: string;

  private constructor(db: DB, dbKey: Uint8Array, localUsername: string) {
    this.db = db;
    this.dbKey = dbKey;
    this.localUsername = localUsername;
  }

  static async open(params: {
    dbKey: Uint8Array;
    localUsername: string;
    peerUsername: string;
    localPublic: string;
    peerPublic: string;
  }): Promise<MessageStore> {
    const db = open({name: `terminalchat-${params.localUsername}.db`});
    await db.execute('PRAGMA journal_mode = WAL;');
    await db.execute('PRAGMA foreign_keys = ON;');
    await db.execute('PRAGMA secure_delete = ON;');
    // Create schema (executed statement-by-statement for broad driver support).
    for (const stmt of SCHEMA.split(';')) {
      const trimmed = stmt.trim();
      if (trimmed.length > 0) {
        await db.execute(`${trimmed};`);
      }
    }
    const store = new MessageStore(db, params.dbKey, params.localUsername);
    await store.addMissingColumns();
    await store.seed(params.peerUsername, params.localPublic, params.peerPublic);
    return store;
  }

  private async addMissingColumns(): Promise<void> {
    const info = await this.db.execute('PRAGMA table_info(messages)');
    const existing = new Set((info.rows ?? []).map(row => row.name as string));
    for (const [name, definition] of ADDED_COLUMNS) {
      if (existing.has(name)) continue;
      await this.db.execute(`ALTER TABLE messages ADD COLUMN ${name} ${definition}`);
      if (name === 'needs_send') {
        await this.db.execute('UPDATE messages SET needs_send = 1 WHERE sender = ? AND status = ?', [
          this.localUsername,
          STATUS.PENDING,
        ]);
      }
    }
    await this.db.execute('CREATE INDEX IF NOT EXISTS idx_messages_target ON messages(target_id)');
  }

  private async seed(peer: string, localPublic: string, peerPublic: string): Promise<void> {
    await this.db.execute(
      `INSERT INTO users(username, x25519_public, is_local) VALUES(?, ?, 1)
       ON CONFLICT(username) DO UPDATE SET x25519_public = excluded.x25519_public, is_local = 1`,
      [this.localUsername, localPublic],
    );
    await this.db.execute(
      `INSERT INTO users(username, x25519_public, is_local) VALUES(?, ?, 0)
       ON CONFLICT(username) DO UPDATE SET x25519_public = excluded.x25519_public, is_local = 0`,
      [peer, peerPublic],
    );
    await this.db.execute(
      'INSERT OR IGNORE INTO conversations(id, user_a, user_b, created_at) VALUES(?, ?, ?, ?)',
      [conversationId(this.localUsername, peer), this.localUsername, peer, Date.now()],
    );
  }

  private seal(id: string, plaintext: string): Uint8Array {
    const {nonce, ciphertext} = aeadEncrypt(this.dbKey, utf8ToBytes(plaintext), dbAad(id));
    return concatBytes(nonce, ciphertext);
  }

  private unseal(id: string, blob: Uint8Array): string {
    if (blob.length < 13) {
      throw new Error('stored message blob is truncated');
    }
    const nonce = blob.subarray(0, 12);
    const ciphertext = blob.subarray(12);
    return bytesToUtf8(aeadDecrypt(this.dbKey, nonce, ciphertext, dbAad(id)));
  }

  private sealed(id: string, plaintext: string): ArrayBuffer {
    return toArrayBuffer(this.seal(id, plaintext));
  }

  /**
   * Insert a message (idempotent by id) and apply it if it is an edit or a
   * deletion. Returns false if it already existed.
   */
  async insertMessage(m: NewMessage): Promise<boolean> {
    const control = isControl(m.content);
    const result = await this.db.execute(
      `INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content, created_at, status,
                                      read_acked, needs_send, kind, target_id)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        conversationId(m.sender, m.recipient),
        m.sender,
        m.recipient,
        this.sealed(m.id, m.content),
        m.createdAt,
        m.status,
        m.readAcked ? 1 : 0,
        m.needsSend ? 1 : 0,
        control ? 1 : 0,
        parseChange(m.content)?.targetId ?? null,
      ],
    );
    if ((result.rowsAffected ?? 0) === 0) return false;
    if (control) {
      await this.applyChange(m.sender, m.createdAt, m.content);
    } else {
      await this.applyWaitingChanges(m.id);
    }
    return true;
  }

  /** Apply one edit or deletion. Only the author of a message can change it. */
  private async applyChange(sender: string, createdAt: number, content: string): Promise<void> {
    const change = parseChange(content);
    if (!change) return;
    const {targetId} = change;
    if (change.content !== null) {
      await this.db.execute(
        `UPDATE messages SET content = ?, edited_at = ?
         WHERE id = ? AND sender = ? AND kind = 0 AND deleted = 0 AND COALESCE(edited_at, 0) <= ?`,
        [this.sealed(targetId, change.content), createdAt, targetId, sender, createdAt],
      );
      return;
    }
    await this.db.execute(
      `UPDATE messages SET content = ?, deleted = ?, edited_at = NULL
       WHERE id = ? AND sender = ? AND kind = 0 AND deleted = 0`,
      [this.sealed(targetId, ''), DELETED_FOR_ALL, targetId, sender],
    );
    // The old text also lives in earlier edits of this message.
    await this.db.execute(
      'DELETE FROM messages WHERE target_id = ? AND sender = ? AND kind = 1 AND created_at < ?',
      [targetId, sender, createdAt],
    );
  }

  /** Apply edits and deletions that arrived before the message itself. */
  private async applyWaitingChanges(id: string): Promise<void> {
    const result = await this.db.execute(
      `SELECT id, sender, content, created_at FROM messages
       WHERE target_id = ? AND kind = 1 ORDER BY created_at ASC, id ASC`,
      [id],
    );
    for (const row of result.rows ?? []) {
      const content = this.unseal(row.id as string, new Uint8Array(row.content as ArrayBuffer));
      await this.applyChange(row.sender as string, row.created_at as number, content);
    }
  }

  /** Hide a message on this device only. */
  async deleteHere(id: string): Promise<void> {
    await this.db.execute(
      `UPDATE messages SET content = ?, deleted = ?, edited_at = NULL, needs_send = 0, read_acked = 1
       WHERE id = ? AND kind = 0`,
      [this.sealed(id, ''), DELETED_HERE, id],
    );
    await this.db.execute('DELETE FROM messages WHERE target_id = ? AND kind = 1 AND needs_send = 0', [id]);
  }

  /** Decrypt rows for display. One damaged row must not sink the history. */
  private toMessages(rows: Array<Record<string, unknown>>): Message[] {
    const messages: Message[] = [];
    for (const row of rows) {
      const id = row.id as string;
      try {
        messages.push({
          id,
          direction: row.sender === this.localUsername ? 'out' : 'in',
          content: this.unseal(id, new Uint8Array(row.content as ArrayBuffer)),
          timestamp: row.created_at as number,
          status: row.status as MessageStatus,
          edited: row.edited_at != null,
          deleted: row.deleted === DELETED_FOR_ALL,
        });
      } catch {
        // skip undecryptable
      }
    }
    return messages;
  }

  /** Full decrypted history, oldest first. */
  async listMessages(): Promise<Message[]> {
    const result = await this.db.execute(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE kind = 0 AND deleted <> ${DELETED_HERE}
       ORDER BY created_at ASC, id ASC`,
    );
    // op-sqlite v9 already flattens native rows into a plain array on `rows`.
    return this.toMessages(result.rows ?? []);
  }

  async getMessage(id: string): Promise<Message | null> {
    const result = await this.db.execute(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ? AND kind = 0 AND deleted <> ${DELETED_HERE}`,
      [id],
    );
    return this.toMessages(result.rows ?? [])[0] ?? null;
  }

  /** Upgrade-only status transition for outgoing messages. Returns changed ids. */
  async upgradeStatus(ids: string[], status: MessageStatus): Promise<string[]> {
    const changed: string[] = [];
    for (const id of ids) {
      const result = await this.db.execute(
        'UPDATE messages SET status = ? WHERE id = ? AND status < ?',
        [status, id, status],
      );
      if ((result.rowsAffected ?? 0) > 0) {
        changed.push(id);
      }
    }
    return changed;
  }

  /** The relay has accepted this message. */
  async markSent(id: string): Promise<void> {
    await this.db.execute('UPDATE messages SET needs_send = 0 WHERE id = ?', [id]);
  }

  /**
   * The relay lost its queue: everything the other person has not read may have
   * to be sent again. Their app ignores what it already has.
   */
  async resendUnread(): Promise<void> {
    await this.db.execute(
      'UPDATE messages SET needs_send = 1 WHERE sender = ? AND status < ? AND deleted = 0',
      [this.localUsername, STATUS.READ],
    );
  }

  /** Everything that still has to be handed to the relay, oldest first. */
  async unsent(): Promise<Array<{id: string; content: string; createdAt: number}>> {
    const result = await this.db.execute(
      `SELECT id, content, created_at FROM messages
       WHERE sender = ? AND needs_send = 1 AND deleted = 0 ORDER BY created_at ASC, id ASC`,
      [this.localUsername],
    );
    const rows = result.rows ?? [];
    const out: Array<{id: string; content: string; createdAt: number}> = [];
    for (const row of rows) {
      const id = row.id as string;
      try {
        out.push({
          id,
          content: this.unseal(id, new Uint8Array(row.content as ArrayBuffer)),
          createdAt: row.created_at as number,
        });
      } catch {
        // skip undecryptable
      }
    }
    return out;
  }

  /** Whether a read receipt was already sent for this incoming message. */
  async isReadAcked(id: string): Promise<boolean> {
    const result = await this.db.execute('SELECT read_acked FROM messages WHERE id = ?', [id]);
    return result.rows?.[0]?.read_acked === 1;
  }

  /** Incoming messages that have not had a read receipt sent yet. */
  async unackedIncomingIds(): Promise<string[]> {
    const result = await this.db.execute(
      'SELECT id FROM messages WHERE recipient = ? AND read_acked = 0 AND kind = 0 ORDER BY created_at ASC',
      [this.localUsername],
    );
    return (result.rows ?? []).map((row: any) => row.id as string);
  }

  async markReadAcked(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.db.execute('UPDATE messages SET read_acked = 1 WHERE id = ?', [id]);
    }
  }

  /** Delete the entire local conversation (secure_delete=ON overwrites pages). */
  async deleteAllMessages(): Promise<void> {
    await this.db.execute('DELETE FROM messages;');
    await this.db.execute('VACUUM;');
  }

  async getSetting(key: string): Promise<string | null> {
    const result = await this.db.execute('SELECT value FROM settings WHERE key = ?', [key]);
    const rows = result.rows ?? [];
    return rows.length > 0 ? (rows[0].value as string) : null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.db.execute(
      'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  }

  close(): void {
    this.db.close();
  }
}
