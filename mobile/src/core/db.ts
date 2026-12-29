// Encrypted local message store (SQLite via op-sqlite).
//
// A faithful port of desktop/src-tauri/src/db.rs: message plaintext is sealed
// with AES-256-GCM under the password-derived database key BEFORE it reaches
// SQLite (content BLOB = 12-byte nonce || ciphertext, AAD = message id), so the
// database never holds plaintext. The schema, conversation-id derivation, and
// status codes are identical to the desktop, and every device keeps its own
// independent encrypted database.
//
// Everything here runs synchronously. The queries are small, and nothing can get in
// between two steps that belong together.

import {open, type DB} from '@op-engineering/op-sqlite';
import {ASK_ABOVE_BYTES} from '@shared/files';
import {isControl, isReaction, parseMessageContent} from '@shared/messageText';
import {FILE_STATE, STATUS, type FileState, type Message, type MessageStatus} from '@shared/types';

import {isService, parseControl, parseFileHeader, type FileHeader} from './control';
import {dbAad, openBlob, sealBlob} from './crypto';
import {KEYS_SCHEMA, reseal, toBuffer, toBytes, type KeyStore, type Row, type Value} from './keys';
import {bytesToUtf8, utf8ToBytes} from '../lib/encoding';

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
  ['kind', 'INTEGER NOT NULL DEFAULT 0'], // see KIND
  ['target_id', 'TEXT'], // changes: the message they are about
  ['edited_at', 'INTEGER'],
  ['deleted', 'INTEGER NOT NULL DEFAULT 0'],
  ['needs_send', 'INTEGER NOT NULL DEFAULT 0'], // outgoing: not on the relay yet
  ['reactions', 'BLOB'], // sealed like `content`, see `Reactions`
  ['pinned', 'INTEGER NOT NULL DEFAULT 0'],
  ['pin_changed_at', 'INTEGER NOT NULL DEFAULT 0'],
  ['starred', 'INTEGER NOT NULL DEFAULT 0'], // only on this device
  ['file_size', 'INTEGER'], // set for messages that announce a file
  ['file_here', 'INTEGER NOT NULL DEFAULT 0'],
  ['file_state', 'INTEGER NOT NULL DEFAULT 0'], // see FILE_STATE
] as const;

/** `messages.kind`: a message people see, a change to one, or only for the apps. */
const KIND = {TEXT: 0, CONTROL: 1, SERVICE: 2} as const;
/** Whoever has not been there for this long will ask by themselves. */
const KEEP_SERVICE_MS = 40 * 24 * 60 * 60 * 1000;

/**
 * Who reacted with what, and when. Taking a reaction back leaves an empty one,
 * so an older reaction that arrives late cannot bring it back.
 */
type Reactions = Record<string, [emoji: string, at: number]>;

const DELETED_FOR_ALL = 1;
// Deleted on this device only. The empty row stays, so a message the relay
// delivers again does not come back.
const DELETED_HERE = 2;

const MESSAGE_COLUMNS =
  'id, sender, content, created_at, status, edited_at, deleted, reactions, pinned, starred, file_here, file_state';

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

/** A message (or change) waiting to be handed to the relay. */
export interface Outgoing {
  id: string;
  content: string;
  createdAt: number;
}

/** A stored message that announces a file. */
export interface FileRow {
  outgoing: boolean;
  here: boolean;
  state: FileState;
  header: FileHeader;
  name: string;
}

/** A message as written to a backup, the same as on the desktop. */
export interface BackupMessage {
  id: string;
  sender: string;
  recipient: string;
  content: string;
  createdAt: number;
  status: number;
  editedAt: number | null;
  deleted: boolean;
  reactions?: Reactions;
  pinnedAt?: number | null;
  starred?: boolean;
}

function conversationId(userA: string, userB: string): string {
  const [lo, hi] = userA <= userB ? [userA, userB] : [userB, userA];
  return `${lo}:${hi}`;
}

/** Reactions are sealed like the text, but cannot be mistaken for it. */
const reactionsId = (id: string) => `${id}|reactions`;

/** Owns the encrypted database for one authenticated session. */
export class MessageStore implements KeyStore {
  private depth = 0;

  private constructor(
    private readonly db: DB,
    private readonly me: string,
    private readonly peer: string,
    /** Nothing can be read or written before `unlock`. */
    public key: Uint8Array = new Uint8Array(0),
  ) {}

  static open(params: {
    localUsername: string;
    peerUsername: string;
    localPublic: string;
    peerPublic: string;
  }): MessageStore {
    const db = open({name: `terminalchat-${params.localUsername}.db`});
    const store = new MessageStore(db, params.localUsername, params.peerUsername);
    for (const pragma of ['journal_mode = WAL', 'foreign_keys = ON', 'secure_delete = ON', 'synchronous = FULL']) {
      db.executeSync(`PRAGMA ${pragma};`);
    }
    // One statement at a time, for broad driver support.
    for (const statement of `${SCHEMA}${KEYS_SCHEMA}`.split(';')) {
      if (statement.trim()) db.executeSync(`${statement.trim()};`);
    }
    store.addMissingColumns();
    store.seed(params.localPublic, params.peerPublic);
    return store;
  }

  unlock(key: Uint8Array): void {
    this.key = key;
  }

  close(): void {
    this.db.close();
  }

  // --- the database itself --------------------------------------------------

  rows(sql: string, params: Value[] = []): Row[] {
    return this.db.executeSync(sql, params).rows ?? [];
  }

  run(sql: string, params: Value[] = []): number {
    return this.db.executeSync(sql, params).rowsAffected ?? 0;
  }

  transaction<T>(work: () => T): T {
    if (this.depth > 0) return work();
    this.db.executeSync('BEGIN IMMEDIATE;');
    this.depth++;
    try {
      const result = work();
      this.db.executeSync('COMMIT;');
      return result;
    } catch (err) {
      this.db.executeSync('ROLLBACK;');
      throw err;
    } finally {
      this.depth--;
    }
  }

  private addMissingColumns(): void {
    const existing = new Set(this.rows('PRAGMA table_info(messages)').map(row => row.name as string));
    for (const [name, definition] of ADDED_COLUMNS) {
      if (existing.has(name)) continue;
      this.run(`ALTER TABLE messages ADD COLUMN ${name} ${definition}`);
      if (name === 'needs_send') {
        this.run('UPDATE messages SET needs_send = 1 WHERE sender = ? AND status = ?', [this.me, STATUS.PENDING]);
      }
    }
    this.run('CREATE INDEX IF NOT EXISTS idx_messages_target ON messages(target_id)');
  }

  private seed(localPublic: string, peerPublic: string): void {
    for (const [name, key, local] of [
      [this.me, localPublic, 1],
      [this.peer, peerPublic, 0],
    ] as const) {
      this.run(
        `INSERT INTO users(username, x25519_public, is_local) VALUES(?, ?, ?)
         ON CONFLICT(username) DO UPDATE SET x25519_public = excluded.x25519_public, is_local = excluded.is_local`,
        [name, key, local],
      );
    }
    this.run('INSERT OR IGNORE INTO conversations(id, user_a, user_b, created_at) VALUES(?, ?, ?, ?)', [
      conversationId(this.me, this.peer),
      this.me,
      this.peer,
      Date.now(),
    ]);
  }

  // --- sealing ---------------------------------------------------------------

  private unseal(id: string, blob: unknown): string {
    return bytesToUtf8(openBlob(this.key, toBytes(blob), dbAad(id)));
  }

  private sealed(id: string, plaintext: string, key = this.key): ArrayBuffer {
    return toBuffer(sealBlob(key, utf8ToBytes(plaintext), dbAad(id)));
  }

  private openReactions(id: string, blob: unknown): Reactions {
    return blob == null ? {} : JSON.parse(this.unseal(reactionsId(id), blob));
  }

  private sealedReactions(id: string, reactions: Reactions, key = this.key): ArrayBuffer {
    return this.sealed(reactionsId(id), JSON.stringify(reactions), key);
  }

  /**
   * Seal everything under a new key. `and` saves what belongs to the new key in the
   * same step, so the two can never disagree.
   */
  changeKey(newKey: Uint8Array, and: () => void): void {
    this.transaction(() => {
      for (const {id, content, reactions} of this.rows('SELECT id, content, reactions FROM messages')) {
        let again: [ArrayBuffer, ArrayBuffer | null];
        try {
          again = [
            this.sealed(id, this.unseal(id, content), newKey),
            reactions == null ? null : this.sealedReactions(id, this.openReactions(id, reactions), newKey),
          ];
        } catch {
          continue; // it could not be shown before either
        }
        this.run('UPDATE messages SET content = ?, reactions = ? WHERE id = ?', [...again, id]);
      }
      reseal(this, newKey);
      and();
    });
    this.key = newKey;
    this.tidyUp();
  }

  /** Overwrite what is left of deleted rows. */
  private tidyUp(): void {
    try {
      this.db.executeSync('PRAGMA wal_checkpoint(TRUNCATE);');
      this.db.executeSync('VACUUM;');
    } catch {
      // What was asked for is done.
    }
  }

  // --- storing -----------------------------------------------------------------

  /**
   * Insert a message (idempotent by id) and apply it if it is a change to
   * another one. Returns false if it already existed.
   */
  insertMessage(m: NewMessage): boolean {
    const control = parseControl(m.content);
    const kind = isService(control) ? KIND.SERVICE : isControl(m.content) ? KIND.CONTROL : KIND.TEXT;
    const size = parseFileHeader(m.content)?.header.size ?? null;
    return this.transaction(() => {
      const inserted = this.run(
        `INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content, created_at, status,
                                        read_acked, needs_send, kind, target_id, file_size, file_state)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          kind,
          control?.targetId ?? null,
          size,
          // Big files ask first. For the sender that is not a state of its own.
          !m.needsSend && size !== null && size > ASK_ABOVE_BYTES ? FILE_STATE.HOLD : FILE_STATE.GO,
        ],
      );
      if (!inserted) return false;
      if (kind === KIND.CONTROL) this.applyChange(m.sender, m.createdAt, m.content);
      if (kind === KIND.TEXT) this.applyWaitingChanges(m.id);
      return true;
    });
  }

  /**
   * Apply one change. Only the author of a message can edit or delete it; both
   * people can react and pin.
   */
  private applyChange(sender: string, createdAt: number, content: string): void {
    const change = parseControl(content);
    if (!change) return;
    const {targetId} = change;
    switch (change.kind) {
      case 'edit':
        this.run(
          `UPDATE messages SET content = ?, edited_at = ?
           WHERE id = ? AND sender = ? AND kind = 0 AND deleted = 0 AND COALESCE(edited_at, 0) <= ?`,
          [this.sealed(targetId, change.content), createdAt, targetId, sender, createdAt],
        );
        return;
      case 'delete':
        this.run(
          `UPDATE messages SET content = ?, deleted = ?, edited_at = NULL,
                               reactions = NULL, pinned = 0, starred = 0, file_size = NULL
           WHERE id = ? AND sender = ? AND kind = 0 AND deleted = 0`,
          [this.sealed(targetId, ''), DELETED_FOR_ALL, targetId, sender],
        );
        // The old text also lives in earlier edits of this message.
        this.run('DELETE FROM messages WHERE target_id = ? AND sender = ? AND kind = 1 AND created_at < ?', [
          targetId,
          sender,
          createdAt,
        ]);
        return;
      case 'react': {
        const [row] = this.rows('SELECT reactions FROM messages WHERE id = ? AND kind = 0 AND deleted = 0', [
          targetId,
        ]);
        if (!row) return;
        const reactions = this.openReactions(targetId, row.reactions);
        if ((reactions[sender]?.[1] ?? 0) > createdAt) return;
        reactions[sender] = [change.emoji, createdAt];
        this.run('UPDATE messages SET reactions = ? WHERE id = ?', [
          this.sealedReactions(targetId, reactions),
          targetId,
        ]);
        return;
      }
      case 'pin':
        this.run(
          `UPDATE messages SET pinned = ?, pin_changed_at = ?
           WHERE id = ? AND kind = 0 AND deleted = 0 AND pin_changed_at <= ?`,
          [change.pinned ? 1 : 0, createdAt, targetId, createdAt],
        );
        return;
      case 'file':
        // Once it has arrived somewhere it stays that way.
        this.run(
          `UPDATE messages SET file_state = ?
           WHERE id = ? AND recipient = ? AND file_size IS NOT NULL AND file_state <> ?`,
          [change.arrived ? FILE_STATE.ARRIVED : FILE_STATE.GONE, targetId, sender, FILE_STATE.ARRIVED],
        );
    }
  }

  /** Apply changes that arrived before the message itself. */
  private applyWaitingChanges(id: string): void {
    const waiting = this.rows(
      `SELECT id, sender, content, created_at FROM messages
       WHERE target_id = ? AND kind = 1 ORDER BY created_at ASC, id ASC`,
      [id],
    );
    for (const row of waiting) {
      this.applyChange(row.sender, row.created_at, this.unseal(row.id, row.content));
    }
  }

  /** Hide a message on this device only. */
  deleteHere(id: string): void {
    this.transaction(() => {
      this.run(
        `UPDATE messages SET content = ?, deleted = ?, edited_at = NULL, needs_send = 0, read_acked = 1,
                             reactions = NULL, pinned = 0, starred = 0, file_size = NULL
         WHERE id = ? AND kind = 0`,
        [this.sealed(id, ''), DELETED_HERE, id],
      );
      this.run('DELETE FROM messages WHERE target_id = ? AND kind = 1 AND needs_send = 0', [id]);
    });
  }

  /** Star a message, or take the star away. Nobody else sees it. */
  setStarred(id: string, starred: boolean): void {
    this.run('UPDATE messages SET starred = ? WHERE id = ? AND kind = 0 AND deleted = 0', [starred ? 1 : 0, id]);
  }

  /** Delete the entire local conversation (secure_delete=ON overwrites pages). */
  deleteAllMessages(): void {
    this.run('DELETE FROM messages WHERE kind <> 2');
    this.tidyUp();
  }

  // --- reading --------------------------------------------------------------------

  /** Decrypt a row for display. One damaged row must not sink the history. */
  private toMessage(row: Row): Message | null {
    const id = row.id as string;
    try {
      const reactions = row.reactions == null ? {} : this.openReactions(id, row.reactions);
      const peer = Object.keys(reactions).find(who => who !== this.me);
      return {
        id,
        direction: row.sender === this.me ? 'out' : 'in',
        content: this.unseal(id, row.content),
        timestamp: row.created_at,
        status: row.status as MessageStatus,
        edited: row.edited_at != null,
        deleted: row.deleted === DELETED_FOR_ALL,
        myReaction: reactions[this.me]?.[0] || null,
        peerReaction: (peer && reactions[peer][0]) || null,
        pinned: row.pinned === 1,
        starred: row.starred === 1,
        fileHere: row.file_here === 1,
        fileState: row.file_state as FileState,
      };
    } catch {
      return null;
    }
  }

  private messages(where: string, params: Value[] = []): Message[] {
    return this.rows(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE kind = 0 AND ${where}`, params)
      .map(row => this.toMessage(row))
      .filter(message => message !== null);
  }

  /** The newest `limit` messages, or the newest ones older than `before`. The oldest first. */
  listPage(limit: number, before?: {timestamp: number; id: string}): {messages: Message[]; hasMore: boolean} {
    const rows = this.rows(
      `SELECT ${MESSAGE_COLUMNS} FROM messages
       WHERE kind = 0 AND deleted <> ${DELETED_HERE} AND (created_at, id) < (?, ?)
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [before?.timestamp ?? Number.MAX_SAFE_INTEGER, before?.id ?? '', limit + 1],
    );
    const shown = rows.slice(0, limit).reverse();
    return {
      messages: shown.map(row => this.toMessage(row)).filter(message => message !== null),
      hasMore: rows.length > limit,
    };
  }

  getMessage(id: string): Message | null {
    return this.messages(`id = ? AND deleted <> ${DELETED_HERE}`, [id])[0] ?? null;
  }

  /** The pinned messages, the last one pinned first, or the starred ones, the newest first. */
  listMarked(pinned: boolean): Message[] {
    return pinned
      ? this.messages('deleted = 0 AND pinned = 1 ORDER BY pin_changed_at DESC, id DESC')
      : this.messages('deleted = 0 AND starred = 1 ORDER BY created_at DESC, id DESC');
  }

  /**
   * Search the whole history. Contents are encrypted, so every message is opened and
   * compared here. The newest matches are kept, and returned oldest first.
   */
  search(query: string, limit: number): Message[] {
    const needle = query.trim().toLowerCase();
    const found: Message[] = [];
    for (const row of this.rows(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE kind = 0 AND deleted = 0 ORDER BY created_at DESC, id DESC`,
    )) {
      const message = this.toMessage(row);
      if (!message || !parseMessageContent(message.content).body.toLowerCase().includes(needle)) continue;
      found.push(message);
      if (found.length === limit) break;
    }
    return found.reverse();
  }

  // --- files -------------------------------------------------------------------------

  /** Everything about the file of one message, or null when it announces none. */
  getFile(id: string): FileRow | null {
    const [row] = this.rows(
      'SELECT sender, file_here, file_state, content FROM messages WHERE id = ? AND file_size IS NOT NULL',
      [id],
    );
    const announced = row && parseFileHeader(this.unseal(id, row.content));
    if (!announced) return null;
    return {...announced, outgoing: row.sender === this.me, here: row.file_here === 1, state: row.file_state};
  }

  /** Files of the other person that should come here now, the oldest first. */
  wantedFiles(): Array<{id: string; size: number}> {
    return this.rows(
      `SELECT id, file_size FROM messages
       WHERE recipient = ? AND file_size IS NOT NULL AND file_here = 0 AND file_state = ?
       ORDER BY created_at ASC, id ASC`,
      [this.me, FILE_STATE.GO],
    ).map(row => ({id: row.id, size: row.file_size}));
  }

  /** The messages that announce a file, the newest first. */
  listFiles(): Message[] {
    return this.messages('file_size IS NOT NULL AND deleted = 0 ORDER BY created_at DESC, id DESC');
  }

  /** Every message that announces a file, and whether that is supposed to be here. */
  allFiles(): Map<string, boolean> {
    const rows = this.rows('SELECT id, file_here FROM messages WHERE file_size IS NOT NULL');
    return new Map(rows.map(row => [row.id, row.file_here === 1]));
  }

  setFileHere(id: string, here: boolean): void {
    this.run('UPDATE messages SET file_here = ? WHERE id = ? AND file_size IS NOT NULL', [here ? 1 : 0, id]);
  }

  /**
   * The person removed a file from this device. One from the other person can be fetched
   * again, with a click.
   */
  fileRemoved(id: string): void {
    this.run(
      `UPDATE messages SET file_here = 0, file_state = CASE WHEN recipient = ? THEN ? ELSE file_state END
       WHERE id = ? AND file_size IS NOT NULL`,
      [this.me, FILE_STATE.HOLD, id],
    );
  }

  setFileState(id: string, state: FileState): void {
    this.run('UPDATE messages SET file_state = ? WHERE id = ? AND file_size IS NOT NULL AND file_state <> ?', [
      state,
      id,
      FILE_STATE.ARRIVED,
    ]);
  }

  // --- the relay --------------------------------------------------------------------------

  /** Upgrade-only status transition for outgoing messages. Returns changed ids. */
  upgradeStatus(ids: string[], status: MessageStatus): string[] {
    return this.transaction(() =>
      ids.filter(id => this.run('UPDATE messages SET status = ? WHERE id = ? AND status < ?', [status, id, status])),
    );
  }

  /** The relay has accepted this message. */
  markSent(id: string): void {
    this.run('UPDATE messages SET needs_send = 0 WHERE id = ?', [id]);
  }

  /**
   * The relay lost its queue: everything the other person has not read may have
   * to be sent again. Their app ignores what it already has.
   */
  resendUnread(): void {
    this.run('UPDATE messages SET needs_send = 1 WHERE sender = ? AND status < ? AND deleted = 0', [
      this.me,
      STATUS.READ,
    ]);
  }

  /**
   * What still has to be handed to the relay, the oldest first. A message deleted for
   * everyone is skipped; its deletion is a row of its own.
   */
  unsent(limit = -1): Outgoing[] {
    return this.outgoing('sender = ? AND needs_send = 1 AND deleted = 0 ORDER BY created_at ASC, id ASC LIMIT ?', [
      this.me,
      limit, // SQLite reads -1 as "no limit"
    ]);
  }

  /** One of our own messages or changes, for a device that could not open it. */
  ownMessage(id: string): Outgoing | null {
    return this.outgoing('id = ? AND sender = ? AND kind <> 2 AND deleted = 0', [id, this.me])[0] ?? null;
  }

  private outgoing(where: string, params: Value[]): Outgoing[] {
    return this.rows(`SELECT id, content, created_at FROM messages WHERE ${where}`, params).flatMap(row => {
      try {
        return {id: row.id, content: this.unseal(row.id, row.content), createdAt: row.created_at};
      } catch {
        return [];
      }
    });
  }

  /** How many messages and changes still have to be handed to the relay. */
  unsentCount(): number {
    return this.rows(
      'SELECT COUNT(*) AS n FROM messages WHERE sender = ? AND needs_send = 1 AND deleted = 0 AND kind <> 2',
      [this.me],
    )[0].n;
  }

  isStored(id: string): boolean {
    return this.rows('SELECT 1 FROM messages WHERE id = ?', [id]).length > 0;
  }

  /**
   * Remove what was only for the other apps and has arrived. `replaced` is a device
   * whose older announcements are no longer needed either.
   */
  tidyService(replaced: string | null, now: number): void {
    this.run('DELETE FROM messages WHERE kind = 2 AND (status = ? OR created_at < ? OR target_id = ?)', [
      STATUS.READ,
      now - KEEP_SERVICE_MS,
      replaced,
    ]);
  }

  /** Whether a read receipt was already sent for this incoming message. */
  isReadAcked(id: string): boolean {
    return this.rows('SELECT read_acked FROM messages WHERE id = ?', [id])[0]?.read_acked === 1;
  }

  /** Incoming messages that have not had a read receipt sent yet. */
  unackedIncomingIds(): string[] {
    return this.rows(
      'SELECT id FROM messages WHERE recipient = ? AND read_acked = 0 AND kind = 0 ORDER BY created_at ASC, id ASC',
      [this.me],
    ).map(row => row.id);
  }

  /** How many incoming messages are unread, and the first of them. */
  firstUnread(): {id: string; count: number} | null {
    const [row] = this.rows(
      `SELECT id, COUNT(*) OVER () AS n FROM messages
       WHERE recipient = ? AND read_acked = 0 AND kind = 0 AND deleted <> ${DELETED_HERE}
       ORDER BY created_at ASC, id ASC LIMIT 1`,
      [this.me],
    );
    return row ? {id: row.id, count: row.n} : null;
  }

  /** The relay has the read receipts for these messages. */
  markReadAcked(ids: string[]): void {
    this.transaction(() => {
      for (const id of ids) this.run('UPDATE messages SET read_acked = 1 WHERE id = ?', [id]);
    });
  }

  // --- backups ------------------------------------------------------------------------------

  /** Every visible message, for a backup. */
  exportMessages(): BackupMessage[] {
    return this.rows(
      `SELECT id, sender, recipient, content, created_at, status, edited_at, deleted, starred, reactions,
              CASE WHEN pinned = 1 THEN pin_changed_at END AS pinned_at
       FROM messages WHERE kind = 0 AND deleted <> ${DELETED_HERE} ORDER BY created_at ASC, id ASC`,
    ).flatMap(row => {
      try {
        return {
          id: row.id,
          sender: row.sender,
          recipient: row.recipient,
          content: this.unseal(row.id, row.content),
          createdAt: row.created_at,
          status: row.status,
          editedAt: row.edited_at ?? null,
          deleted: row.deleted === DELETED_FOR_ALL,
          reactions: this.openReactions(row.id, row.reactions),
          pinnedAt: row.pinned_at ?? null,
          starred: row.starred === 1,
        };
      } catch {
        return [];
      }
    });
  }

  /** Add the messages of a backup that are not here yet. Returns how many, or null when
   *  it belongs to a different chat. */
  importMessages(messages: BackupMessage[]): number | null {
    const people = [this.me, this.peer];
    const fits = (m: BackupMessage) =>
      people.includes(m.sender) &&
      people.includes(m.recipient) &&
      m.sender !== m.recipient &&
      typeof m.content === 'string' &&
      !isControl(m.content) &&
      typeof m.id === 'string' &&
      m.id.length > 0 &&
      m.id.length <= 64;
    if (!messages.every(fits)) return null;
    return this.transaction(() => messages.reduce((added, m) => added + this.importMessage(m), 0));
  }

  private importMessage(m: BackupMessage): number {
    const kept = Object.entries(m.reactions ?? {}).filter(
      ([who, [emoji]]) => (who === this.me || who === this.peer) && isReaction(emoji),
    );
    const size = parseFileHeader(m.content)?.header.size ?? null;
    const pinnedAt = m.pinnedAt ?? null;
    return this.run(
      `INSERT OR IGNORE INTO messages(id, conversation_id, sender, recipient, content, created_at, status,
              read_acked, edited_at, deleted, needs_send, reactions, pinned, pin_changed_at, starred,
              file_size, file_state)
       VALUES(?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        conversationId(this.me, this.peer),
        m.sender,
        m.recipient,
        this.sealed(m.id, m.content),
        m.createdAt,
        Math.min(STATUS.READ, Math.max(STATUS.PENDING, m.status)),
        m.editedAt ?? null,
        m.deleted ? DELETED_FOR_ALL : 0,
        m.sender === this.me && m.status === STATUS.PENDING && !m.deleted ? 1 : 0,
        kept.length && !m.deleted ? this.sealedReactions(m.id, Object.fromEntries(kept)) : null,
        pinnedAt !== null && !m.deleted ? 1 : 0,
        pinnedAt ?? 0,
        m.starred && !m.deleted ? 1 : 0,
        size,
        // Files are not in a backup. The other person may still have it.
        size === null ? FILE_STATE.GO : FILE_STATE.HOLD,
      ],
    );
  }

  // --- settings ---------------------------------------------------------------------------------

  getSetting(key: string): string | null {
    return this.rows('SELECT value FROM settings WHERE key = ?', [key])[0]?.value ?? null;
  }

  /** Save a setting, or remove it with null. */
  setSetting(key: string, value: string | null): void {
    if (value === null) this.run('DELETE FROM settings WHERE key = ?', [key]);
    else {
      this.run(
        'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, value],
      );
    }
  }
}
