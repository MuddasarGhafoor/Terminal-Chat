// Encrypted local message store (SQLite via op-sqlite).
//
// A faithful port of desktop/src-tauri/src/db.rs: message plaintext is sealed
// with AES-256-GCM under the password-derived database key BEFORE it reaches
// SQLite (content BLOB = 12-byte nonce || ciphertext, AAD = message id), so the
// database never holds plaintext. The schema, conversation-id derivation, and
// status codes are identical to the desktop, and every device keeps its own
// independent encrypted database.

import {open, type DB} from '@op-engineering/op-sqlite';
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
    await store.seed(params.peerUsername, params.localPublic, params.peerPublic);
    return store;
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

  /** Insert a message (idempotent by id). Returns false if it already existed. */
  async insertMessage(params: {
    id: string;
    sender: string;
    recipient: string;
    content: string;
    createdAt: number;
    status: MessageStatus;
    readAcked: boolean;
  }): Promise<boolean> {
    const blob = this.seal(params.id, params.content);
    const result = await this.db.execute(
      `INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content, created_at, status, read_acked)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.id,
        conversationId(params.sender, params.recipient),
        params.sender,
        params.recipient,
        toArrayBuffer(blob),
        params.createdAt,
        params.status,
        params.readAcked ? 1 : 0,
      ],
    );
    return (result.rowsAffected ?? 0) > 0;
  }

  /** Full decrypted history, oldest first. Undecryptable rows are skipped. */
  async listMessages(): Promise<Message[]> {
    const result = await this.db.execute(
      'SELECT id, sender, content, created_at, status FROM messages ORDER BY created_at ASC, id ASC',
    );
    // op-sqlite v9 already flattens native rows into a plain array on `rows`.
    const rows = result.rows ?? [];
    const messages: Message[] = [];
    for (const row of rows) {
      const id = row.id as string;
      const sender = row.sender as string;
      const blob = new Uint8Array(row.content as ArrayBuffer);
      try {
        messages.push({
          id,
          direction: sender === this.localUsername ? 'out' : 'in',
          content: this.unseal(id, blob),
          timestamp: row.created_at as number,
          status: (row.status as number) as MessageStatus,
        });
      } catch {
        // A single undecryptable row must not sink the whole history.
      }
    }
    return messages;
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

  /** Outgoing messages the relay has not yet accepted (for resend). */
  async pendingOutgoing(): Promise<Array<{id: string; content: string; createdAt: number}>> {
    const result = await this.db.execute(
      'SELECT id, content, created_at FROM messages WHERE sender = ? AND status = ? ORDER BY created_at ASC',
      [this.localUsername, STATUS.PENDING],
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

  /** Incoming messages that have not had a read receipt sent yet. */
  async unackedIncomingIds(): Promise<string[]> {
    const result = await this.db.execute(
      'SELECT id FROM messages WHERE recipient = ? AND read_acked = 0 ORDER BY created_at ASC',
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
