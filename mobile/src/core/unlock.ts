// Opening the chat with a PIN or a fingerprint instead of the password.
//
// The password is what opens the database. A PIN is far too short for that, so it only
// works together with this phone:
//
//   * A random unlock key is made. The two keys that the password would give (of the
//     database and of the conversation) are sealed with it, inside the database.
//   * The unlock key is kept in the secure storage of Android, once sealed with the PIN,
//     and once behind the fingerprint. It cannot be read from a copy of the storage.
//
// After five wrong PINs the password is needed (see attempts.ts).

import * as SecureStore from 'expo-secure-store';

import {deriveKey32, openBlob, sealBlob} from './crypto';
import type {MessageStore} from './db';
import {base64ToBytes, bytesToBase64, concatBytes, utf8ToBytes} from '../lib/encoding';
import {randomBytes} from '../lib/rand';

const PIN_ITEM = 'unlock.pin';
const FINGERPRINT_ITEM = 'unlock.fingerprint';
const FINGERPRINT = {
  requireAuthentication: true,
  authenticationPrompt: 'Open the chat',
  keychainService: 'terminalchat.fingerprint',
};
/** In the settings of the database: the keys sealed with the unlock key, and the other
    way around, so a new password can take both over. */
const KEYS_SETTING = 'unlock_keys';
const BACK_SETTING = 'unlock_back';

const aad = utf8ToBytes('unlock');
const seal = (key: Uint8Array, text: Uint8Array) => bytesToBase64(sealBlob(key, text, aad));
const open = (key: Uint8Array, sealed: string) => openBlob(key, base64ToBytes(sealed), aad);

export interface Keys {
  dbKey: Uint8Array;
  convKey: Uint8Array;
}

function saveKeys(store: MessageStore, unlockKey: Uint8Array, {dbKey, convKey}: Keys): void {
  store.setSetting(KEYS_SETTING, seal(unlockKey, concatBytes(dbKey, convKey)));
  store.setSetting(BACK_SETTING, seal(dbKey, unlockKey));
}

/** The unlock key of an open chat; it is made when it is needed for the first time. */
function unlockKeyOf(store: MessageStore, keys: Keys): Uint8Array {
  const saved = store.getSetting(BACK_SETTING);
  if (saved) return open(store.key, saved);
  const unlockKey = randomBytes(32);
  store.transaction(() => saveKeys(store, unlockKey, keys));
  return unlockKey;
}

/** A new password brings a new key for the database. Part of `MessageStore.changeKey`. */
export function takeOver(store: MessageStore, keys: Keys): void {
  const saved = store.getSetting(BACK_SETTING);
  if (saved) saveKeys(store, open(store.key, saved), keys);
}

function keysWith(store: MessageStore, unlockKey: Uint8Array): Keys {
  const sealed = store.getSetting(KEYS_SETTING);
  if (!sealed) throw new Error('nothing to unlock');
  const both = open(unlockKey, sealed);
  return {dbKey: both.slice(0, 32), convKey: both.slice(32)};
}

// --- PIN -----------------------------------------------------------------------

export const hasPin = async () => (await SecureStore.getItemAsync(PIN_ITEM)) !== null;

export async function setPin(store: MessageStore, keys: Keys, pin: string | null): Promise<void> {
  if (pin === null) {
    await SecureStore.deleteItemAsync(PIN_ITEM);
    return forgetUnused(store);
  }
  const salt = randomBytes(16);
  const sealed = seal(await deriveKey32(pin, salt), unlockKeyOf(store, keys));
  await SecureStore.setItemAsync(PIN_ITEM, JSON.stringify({salt: bytesToBase64(salt), sealed}));
}

/** The keys, or null when the PIN is wrong. */
export async function withPin(store: MessageStore, pin: string): Promise<Keys | null> {
  const saved = await SecureStore.getItemAsync(PIN_ITEM);
  if (!saved) return null;
  const {salt, sealed} = JSON.parse(saved) as {salt: string; sealed: string};
  const key = await deriveKey32(pin, base64ToBytes(salt));
  let unlockKey: Uint8Array;
  try {
    unlockKey = open(key, sealed);
  } catch {
    return null;
  }
  return keysWith(store, unlockKey);
}

// --- Fingerprint -----------------------------------------------------------------

const FINGERPRINT_SETTING = 'fingerprint';

/** Whether this phone has a fingerprint or face that is safe enough. */
export const canUseFingerprint = () => SecureStore.canUseBiometricAuthentication();
export const usesFingerprint = (store: MessageStore) =>
  store.getSetting(FINGERPRINT_SETTING) === 'on' && canUseFingerprint();

export async function setFingerprint(store: MessageStore, keys: Keys, enabled: boolean): Promise<void> {
  if (enabled) {
    // Android asks for the fingerprint here once, so nobody switches it on by mistake.
    await SecureStore.setItemAsync(FINGERPRINT_ITEM, bytesToBase64(unlockKeyOf(store, keys)), FINGERPRINT);
    store.setSetting(FINGERPRINT_SETTING, 'on');
  } else {
    store.setSetting(FINGERPRINT_SETTING, null);
    await SecureStore.deleteItemAsync(FINGERPRINT_ITEM, FINGERPRINT);
    await forgetUnused(store);
  }
}

/** The keys, or null when the person cancelled. A new fingerprint on the phone makes the
 *  old item useless; then the password is needed, and the switch goes off. */
export async function withFingerprint(store: MessageStore): Promise<Keys | null> {
  let saved: string | null;
  try {
    saved = await SecureStore.getItemAsync(FINGERPRINT_ITEM, FINGERPRINT);
  } catch {
    return null;
  }
  if (saved === null) {
    store.setSetting(FINGERPRINT_SETTING, null);
    return null;
  }
  return keysWith(store, base64ToBytes(saved));
}

/** Without PIN and fingerprint only the password counts. */
async function forgetUnused(store: MessageStore): Promise<void> {
  if ((await hasPin()) || store.getSetting(FINGERPRINT_SETTING)) return;
  store.setSetting(KEYS_SETTING, null);
  store.setSetting(BACK_SETTING, null);
}
