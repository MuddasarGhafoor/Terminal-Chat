// Encrypted backups, in the same files as on the desktop (desktop/src-tauri/src/
// backup.rs and auto_backup.rs), so each app reads the ones of the other.
//
// A backup is one JSON file. Everything about the chat, usernames included, sits in the
// encrypted part: AES-256-GCM under a key made from the login password and a salt. The
// automatic ones use the key of the database, which is made from the same password, so
// the password itself is not kept anywhere.

import {Directory, type File} from 'expo-file-system';

import {aeadEncrypt, deriveKey32, gcmOpen} from './crypto';
import type {BackupMessage} from './db';
import {MessageError} from './errors';
import {saveOptions} from './prefs';
import {state, type Session} from './state';
import {base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes} from '../lib/encoding';
import {randomBytes} from '../lib/rand';
import {writeText} from '../lib/save';
import {dayStamp} from '../lib/time';

const FORMAT = 'terminalchat-backup';
const VERSION = 1;
const AAD = utf8ToBytes(`${FORMAT}|${VERSION}`);
/** So many automatic ones are kept. */
const KEEP = 7;

function sealWith(key: Uint8Array, salt: string, messages: BackupMessage[]): string {
  const {nonce, ciphertext} = aeadEncrypt(key, utf8ToBytes(JSON.stringify(messages)), AAD);
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    salt,
    nonce: bytesToBase64(nonce),
    ciphertext: bytesToBase64(ciphertext),
  });
}

export async function sealBackup(password: string, messages: BackupMessage[]): Promise<string> {
  const salt = randomBytes(16);
  return sealWith(await deriveKey32(password, salt), bytesToBase64(salt), messages);
}

export async function openBackup(password: string, text: string): Promise<BackupMessage[]> {
  const notBackup = () => new MessageError('This file is not a chat backup.');
  let file: Record<string, string | number>;
  try {
    file = JSON.parse(text);
  } catch {
    throw notBackup();
  }
  if (file?.format !== FORMAT) throw notBackup();
  if (file.version !== VERSION) throw new MessageError('This backup was made by a newer version of the app.');
  const [salt, nonce, ciphertext] = [file.salt, file.nonce, file.ciphertext].map(part => base64ToBytes(String(part)));
  const key = await deriveKey32(password, salt);
  let messages: unknown;
  try {
    messages = JSON.parse(bytesToUtf8(gcmOpen(key, nonce, ciphertext, AAD)));
  } catch {
    throw new MessageError('Wrong password, or the file is damaged.');
  }
  if (!Array.isArray(messages)) throw notBackup();
  return messages;
}

// --- every night ---------------------------------------------------------------------

/** The automatic backups of this person, the oldest first. */
function automatic(folder: Directory, username: string): File[] {
  const start = `backup-${username}-`;
  const day = /^\d{4}-\d{2}-\d{2}( ?\(\d+\))?\.json$/;
  return folder
    .list()
    .filter((entry): entry is File => !(entry instanceof Directory))
    .filter(({name}) => name.startsWith(start) && day.test(name.slice(start.length)))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Make the backup of today. */
export async function backUpNow({store, identity, username}: Session, folder: Directory): Promise<void> {
  const today = dayStamp();
  const messages = store.exportMessages();
  if (messages.length) {
    const name = `backup-${username}-${today}.json`;
    const earlier = automatic(folder, username).filter(file => file.name.includes(today));
    await writeText(folder, name, sealWith(store.key, identity.dbSalt, messages));
    // Only now, so an interrupted backup does not replace a good one.
    for (const file of earlier) file.delete();
    for (const file of automatic(folder, username).slice(0, -KEEP)) file.delete();
  }
  state.options = {...state.options, backupDay: today, ...(messages.length && {backupAt: Date.now()})};
  await saveOptions(state.options);
}

let running = false;

/** Called now and then: the first time on each day makes a backup. */
export async function backUpWhenDue(): Promise<void> {
  const {session, options} = state;
  if (running || !session || !options.backupFolder || options.backupDay === dayStamp()) return;
  running = true;
  try {
    await backUpNow(session, new Directory(options.backupFolder));
  } catch {
    // The folder may be gone. The settings show how old the newest backup is.
  } finally {
    running = false;
  }
}

/** Whoever deletes the chat does not want to find it here. */
export function deleteAutomatic(username: string): void {
  const {backupFolder} = state.options;
  if (!backupFolder) return;
  try {
    for (const file of automatic(new Directory(backupFolder), username)) file.delete();
  } catch {
    // The folder is gone, and the backups with it.
  }
}
