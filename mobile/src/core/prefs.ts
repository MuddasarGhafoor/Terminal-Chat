// Device-local preferences (look, notification toggle, login attempts). These are stored in
// AsyncStorage: non-secret, device-specific, and NEVER synchronized - exactly
// like the desktop client (theme in the DB, notification toggle in a local
// file). On mobile both live here.

import AsyncStorage from '@react-native-async-storage/async-storage';
import {lookFrom, type Look} from '@shared/types';

import {uuidv4} from '../lib/rand';

const THEME_KEY = 'tc:theme';
const ACCENT_KEY = 'tc:accent';
const TEXT_SIZE_KEY = 'tc:text-size';
const LINE_STYLE_KEY = 'tc:line-style';
const ATTEMPTS_KEY = 'tc:login-attempts';
const NOTIFICATIONS_KEY = 'tc:notifications-enabled';
const DEVICE_ID_KEY = 'tc:device-id';

/**
 * This install's stable device id, created and persisted on first run. The
 * relay uses it (sent in `hello`) to hold a message until every one of a user's
 * devices has stored it. Non-secret; never synchronized.
 */
export async function loadOrCreateDeviceId(): Promise<string> {
  const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (existing && existing.trim() !== '') {
    return existing;
  }
  const id = uuidv4();
  await AsyncStorage.setItem(DEVICE_ID_KEY, id);
  return id;
}

export async function loadLook(): Promise<Look> {
  const [theme, accent, textSize, lineStyle] = await AsyncStorage.multiGet([
    THEME_KEY,
    ACCENT_KEY,
    TEXT_SIZE_KEY,
    LINE_STYLE_KEY,
  ]);
  return lookFrom({
    theme: theme[1],
    accent: accent[1],
    textSize: textSize[1],
    lineStyle: lineStyle[1],
  });
}

export async function saveLook(look: Look): Promise<void> {
  await AsyncStorage.multiSet([
    [THEME_KEY, look.theme],
    [ACCENT_KEY, look.accent],
    [TEXT_SIZE_KEY, look.textSize],
    [LINE_STYLE_KEY, look.lineStyle],
  ]);
}

/** Wrong passwords in a row, and when the next one can be tried. */
export interface Attempts {
  failures: number;
  /** ms since epoch */
  blockedUntil: number;
}

export async function loadAttempts(): Promise<Attempts> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(ATTEMPTS_KEY)) ?? '{}');
    return {failures: Number(saved.failures) || 0, blockedUntil: Number(saved.blockedUntil) || 0};
  } catch {
    return {failures: 0, blockedUntil: 0};
  }
}

export async function saveAttempts(attempts: Attempts): Promise<void> {
  await AsyncStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
}

/** Notifications default to enabled (matches desktop). */
export async function loadNotificationsEnabled(): Promise<boolean> {
  const value = await AsyncStorage.getItem(NOTIFICATIONS_KEY);
  return value === null ? true : value === 'true';
}

export async function saveNotificationsEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(NOTIFICATIONS_KEY, enabled ? 'true' : 'false');
}
