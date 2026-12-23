// Device-local preferences (theme + notification toggle). These are stored in
// AsyncStorage: non-secret, device-specific, and NEVER synchronized — exactly
// like the desktop client (theme in the DB, notification toggle in a local
// file). On mobile both live here.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type {Theme} from '@shared/types';

import {uuidv4} from '../lib/rand';

const THEME_KEY = 'tc:theme';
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

export async function loadTheme(): Promise<Theme> {
  const value = await AsyncStorage.getItem(THEME_KEY);
  return value === 'light' ? 'light' : 'dark';
}

export async function saveTheme(theme: Theme): Promise<void> {
  await AsyncStorage.setItem(THEME_KEY, theme);
}

/** Notifications default to enabled (matches desktop). */
export async function loadNotificationsEnabled(): Promise<boolean> {
  const value = await AsyncStorage.getItem(NOTIFICATIONS_KEY);
  return value === null ? true : value === 'true';
}

export async function saveNotificationsEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(NOTIFICATIONS_KEY, enabled ? 'true' : 'false');
}
