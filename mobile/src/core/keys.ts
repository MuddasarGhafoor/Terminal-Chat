// Keys that change, so that one stolen key does not open old messages.
//
// Every device makes a new X25519 key each day and announces the public half to all
// devices of both people. How a message is sealed with them, and why, is described in
// desktop/src-tauri/src/keys.rs. This must stay identical to it; the tests of
// both open a message of the other one.

import {x25519} from '@noble/curves/ed25519';
import {hkdf} from '@noble/hashes/hkdf';
import {sha256} from '@noble/hashes/sha256';

import type {Announcement} from './control';
import {aeadEncrypt, gcmOpen, gcmSeal, NONCE, openBlob, sealBlob} from './crypto';
import {base64ToBytes, bytesToBase64, bytesToHex, concatBytes, hexToBytes, utf8ToBytes} from '../lib/encoding';
import {randomBytes} from '../lib/rand';

/** What `envelope.nonce` says for a message sealed this way. */
export const SEALED_V2 = 'v2';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A device replaces its key after this time. */
const RENEW_AFTER = DAY_MS;
/** Replaced keys still open what was on its way. */
const KEEP_REPLACED = 7 * DAY_MS;
/** A device that has announced nothing for this long is no longer written to, when the
    person has a newer one. The relay stops waiting for it after 30 days. */
const FORGET_DEVICE = 35 * DAY_MS;
/** Nobody has more devices than this. */
const MAX_DEVICES = 8;

const PUBLIC = 32;
const KEY_ID = 8;
const WRAPPED = 32 + 16;
/** For keys that are used once. */
const ZERO_NONCE = new Uint8Array(NONCE);

export const KEYS_SCHEMA = `
CREATE TABLE IF NOT EXISTS own_keys (
    id          TEXT PRIMARY KEY,
    secret      BLOB NOT NULL,
    created_at  INTEGER NOT NULL,
    replaced_at INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS device_keys (
    device     TEXT PRIMARY KEY,
    username   TEXT NOT NULL,
    key_id     TEXT NOT NULL,
    public_key BLOB NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
`;

export type Value = string | number | null | ArrayBuffer;
export type Row = Record<string, any>;

/** What the functions here need of the database (see db.ts). */
export interface KeyStore {
  readonly key: Uint8Array;
  rows(sql: string, params?: Value[]): Row[];
  /** Returns how many rows it changed. */
  run(sql: string, params?: Value[]): number;
  /** All of it, or nothing. */
  transaction<T>(work: () => T): T;
}

export const toBytes = (blob: unknown) => new Uint8Array(blob as ArrayBuffer);
export const toBuffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;

const secretAad = (id: string) => utf8ToBytes(`key|${id}`);
const sealSecret = (dbKey: Uint8Array, id: string, secret: Uint8Array) =>
  toBuffer(sealBlob(dbKey, secret, secretAad(id)));

function ownSecret(store: KeyStore, id: string): Uint8Array | null {
  const [row] = store.rows('SELECT secret FROM own_keys WHERE id = ?', [id]);
  return row ? openBlob(store.key, toBytes(row.secret), secretAad(id)) : null;
}

/** The key of this device that is in use, to tell the others about it. */
export function announcement(store: KeyStore): Announcement | null {
  const [current] = store.rows('SELECT id, created_at FROM own_keys WHERE replaced_at IS NULL');
  const secret = current && (ownSecret(store, current.id));
  if (!secret) return null;
  const [{n}] = store.rows('SELECT COUNT(*) AS n FROM device_keys');
  const key = bytesToBase64(x25519.getPublicKey(secret));
  return {id: current.id, key, at: current.created_at, ...(n === 0 && {ask: true})};
}

/**
 * Make a new key when it is time, and delete what is no longer needed. Returns true
 * when the others have to hear about a new key.
 */
export function renew(store: KeyStore, now: number): boolean {
  // A clock that was set back must not keep keys forever.
  store.run('DELETE FROM own_keys WHERE replaced_at IS NOT NULL AND ABS(? - replaced_at) > ?', [
    now,
    KEEP_REPLACED,
  ]);
  // The last known device of a person stays, so nobody is written to with the
  // conversation key again.
  store.run(
    `DELETE FROM device_keys WHERE created_at < ? AND EXISTS
       (SELECT 1 FROM device_keys AS newer
        WHERE newer.username = device_keys.username AND newer.created_at > device_keys.created_at)`,
    [now - FORGET_DEVICE],
  );
  const [current] = store.rows('SELECT created_at FROM own_keys WHERE replaced_at IS NULL');
  if (current && Math.abs(now - current.created_at) < RENEW_AFTER) return false;
  const id = bytesToHex(randomBytes(KEY_ID));
  store.transaction(() => {
    store.run('UPDATE own_keys SET replaced_at = ? WHERE replaced_at IS NULL', [now]);
    const secret = sealSecret(store.key, id, randomBytes(32));
    store.run('INSERT INTO own_keys(id, secret, created_at) VALUES(?, ?, ?)', [id, secret, now]);
  });
  return true;
}

/**
 * Remember the key another device announced. Returns true when that device should
 * hear about ours: it is new here, or it asks.
 */
export function learn(
  store: KeyStore,
  username: string,
  device: string,
  {id, key, at, ask}: Announcement,
): boolean {
  const publicKey = base64ToBytes(key);
  if (publicKey.length !== PUBLIC || !/^[0-9a-f]{16}$/.test(id)) throw new Error('invalid key');
  const known = (store.rows('SELECT 1 FROM device_keys WHERE device = ?', [device])).length > 0;
  store.run(
    `INSERT INTO device_keys(device, username, key_id, public_key, created_at) VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(device) DO UPDATE SET username = excluded.username, key_id = excluded.key_id,
            public_key = excluded.public_key, created_at = excluded.created_at
     WHERE excluded.created_at >= device_keys.created_at`,
    [device, username, id, toBuffer(publicKey), at],
  );
  store.run(
    `DELETE FROM device_keys WHERE username = ? AND device NOT IN
       (SELECT device FROM device_keys WHERE username = ? ORDER BY created_at DESC LIMIT ?)`,
    [username, username, MAX_DEVICES],
  );
  return !known || ask === true;
}

/** Seal every private key again under a new database key (see `MessageStore.changeKey`). */
export function reseal(store: KeyStore, newKey: Uint8Array): void {
  for (const {id, secret} of store.rows('SELECT id, secret FROM own_keys')) {
    try {
      const plain = openBlob(store.key, toBytes(secret), secretAad(id));
      store.run('UPDATE own_keys SET secret = ? WHERE id = ?', [sealSecret(newKey, id, plain), id]);
    } catch {
      // It could not be used before either. The next one replaces it.
      store.run('DELETE FROM own_keys WHERE id = ?', [id]);
    }
  }
}

/**
 * The key that wraps a message key for one device. It is only ever used once,
 * because every message has a one-time key of its own.
 */
function wrappingKey(convKey: Uint8Array, secret: Uint8Array, publicKey: Uint8Array, keyId: string): Uint8Array {
  const shared = x25519.getSharedSecret(secret, publicKey);
  if (shared.every(b => b === 0)) throw new Error('invalid public key (low order point)');
  return hkdf(sha256, shared, convKey, utf8ToBytes(`wrap|${keyId}`), 32);
}

/** Seal one message. Returns what goes into the nonce and the ciphertext of the envelope. */
export function seal(
  store: KeyStore,
  convKey: Uint8Array,
  peer: string,
  text: Uint8Array,
  aad: Uint8Array,
): {nonce: string; ciphertext: string} {
  const devices = store.rows('SELECT username, key_id, public_key FROM device_keys ORDER BY device');
  // Until a device of the other person has announced a key.
  if (!devices.some(d => d.username === peer)) return sealStatic(convKey, text, aad);
  const once = randomBytes(32);
  const messageKey = randomBytes(32);
  const parts = [x25519.getPublicKey(once), Uint8Array.of(devices.length)];
  for (const {key_id: id, public_key: publicKey} of devices) {
    const wrapping = wrappingKey(convKey, once, toBytes(publicKey), id);
    parts.push(hexToBytes(id), gcmSeal(wrapping, ZERO_NONCE, messageKey, aad));
  }
  const head = concatBytes(...parts);
  const {nonce, ciphertext} = aeadEncrypt(messageKey, text, concatBytes(aad, head));
  return {nonce: SEALED_V2, ciphertext: bytesToBase64(concatBytes(head, nonce, ciphertext))};
}

/** With the permanent key of the two people, for devices whose keys are not known yet. */
export function sealStatic(convKey: Uint8Array, text: Uint8Array, aad: Uint8Array) {
  const {nonce, ciphertext} = aeadEncrypt(convKey, text, aad);
  return {nonce: bytesToBase64(nonce), ciphertext: bytesToBase64(ciphertext)};
}

/**
 * Open one message from its envelope. Null means that it was sealed for other devices,
 * or for a key that is gone. Anything that was changed on its way is an error.
 */
export function open(
  store: KeyStore,
  convKey: Uint8Array,
  nonce: string,
  ciphertext: string,
  aad: Uint8Array,
): Uint8Array | null {
  const sealed = base64ToBytes(ciphertext);
  if (nonce !== SEALED_V2) return gcmOpen(convKey, base64ToBytes(nonce), sealed, aad);
  const head = PUBLIC + 1 + (sealed[PUBLIC] ?? 0) * (KEY_ID + WRAPPED);
  if (sealed.length < head + NONCE) throw new Error('the message is damaged');
  for (let at = PUBLIC + 1; at < head; at += KEY_ID + WRAPPED) {
    const id = bytesToHex(sealed.slice(at, at + KEY_ID));
    const secret = ownSecret(store, id);
    if (!secret) continue;
    const wrapping = wrappingKey(convKey, secret, sealed.slice(0, PUBLIC), id);
    const key = gcmOpen(wrapping, ZERO_NONCE, sealed.slice(at + KEY_ID, at + KEY_ID + WRAPPED), aad);
    const text = sealed.slice(head);
    return openBlob(key, text, concatBytes(aad, sealed.slice(0, head)));
  }
  return null;
}
