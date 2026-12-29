// What is kept on this phone outside the encrypted database: the look, the switches,
// and wrong passwords. None of it is secret, and nothing is synchronized.

import AsyncStorage from '@react-native-async-storage/async-storage';

import {uuidv4} from '../lib/rand';

const LOOK_KEY = 'tc:look';
const OPTIONS_KEY = 'tc:options';
const ATTEMPTS_KEY = 'tc:login-attempts';
const DEVICE_ID_KEY = 'tc:device-id';
const SHARING_KEY = 'tc:sharing';

async function read<T extends object>(key: string, fallback: T): Promise<T> {
  try {
    return {...fallback, ...JSON.parse((await AsyncStorage.getItem(key)) ?? '{}')};
  } catch {
    return fallback;
  }
}

const write = (key: string, value: object) => AsyncStorage.setItem(key, JSON.stringify(value));

/**
 * This install's stable device id, created and persisted on first run. The
 * relay uses it (sent in `hello`) to hold a message until every one of a user's
 * devices has stored it. Non-secret; never synchronized.
 */
export async function loadOrCreateDeviceId(): Promise<string> {
  const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (existing?.trim()) return existing;
  const id = uuidv4();
  await AsyncStorage.setItem(DEVICE_ID_KEY, id);
  return id;
}

/** The saved look, see shared/looks.ts. */
export const loadLook = () => read<Record<string, string>>(LOOK_KEY, {});
export const saveLook = (look: Record<string, string>) => write(LOOK_KEY, look);

/** The switches in the settings that belong to this phone. */
export interface Options {
  notifications: boolean;
  /** Stay connected while the app is not on screen. */
  background: boolean;
  /** Keep the app out of screenshots and the list of recent apps. */
  hideScreen: boolean;
  /** Begin with made-up console output instead of the start screen. */
  decoyTerminal: boolean;
  /** Lock the chat when the app was away for so many minutes. */
  lockAfterMinutes: number;
  /** A backup every night into this folder; null when it is switched off. */
  backupFolder: string | null;
  /** The day of the newest automatic backup, and when it was made. */
  backupDay: string | null;
  backupAt: number | null;
}

export const DEFAULT_OPTIONS: Options = {
  notifications: true,
  background: true,
  hideScreen: true,
  decoyTerminal: false,
  lockAfterMinutes: 1,
  backupFolder: null,
  backupDay: null,
  backupAt: null,
};

export const loadOptions = () => read(OPTIONS_KEY, DEFAULT_OPTIONS);
export const saveOptions = (options: Options) => write(OPTIONS_KEY, options);

/** Wrong passwords in a row, and when the next one can be tried. */
export interface Attempts {
  failures: number;
  /** ms since epoch */
  blockedUntil: number;
  /** Wrong PINs in a row. */
  pins: number;
}

export const loadAttempts = () => read<Attempts>(ATTEMPTS_KEY, {failures: 0, blockedUntil: 0, pins: 0});
export const saveAttempts = (attempts: Attempts) => write(ATTEMPTS_KEY, attempts);

/** Messages with a live location that this phone shares. Only their ids. */
export const loadSharing = async () => Object.keys(await read<Record<string, true>>(SHARING_KEY, {}));
export const saveSharing = (ids: string[]) => write(SHARING_KEY, Object.fromEntries(ids.map(id => [id, true])));
