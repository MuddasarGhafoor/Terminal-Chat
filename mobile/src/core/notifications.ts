// Local notifications (mirrors desktop/src-tauri/src/notifications.rs).
//
// They only say that there is a new message, never who wrote it or what it says.
// Tapping one opens the app, which still asks for the password.

import * as Notifications from 'expo-notifications';

const CHANNEL = 'messages';
/** Always the same one, so there is never more than one. */
const ID = 'new-message';

let ready: Promise<void> | null = null;

/** Ask for the permission (Android 13+) and create the notification channel once. */
export function setUpNotifications(): Promise<void> {
  ready ??= (async () => {
    // Also while the app is on screen but the chat is locked.
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Messages',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
    await Notifications.requestPermissionsAsync();
  })();
  return ready;
}

/** Announce a new message. A failure must never break messaging. */
export async function notifyNewMessage(): Promise<void> {
  try {
    await setUpNotifications();
    await Notifications.scheduleNotificationAsync({
      identifier: ID,
      content: {title: 'TerminalChat', body: 'New message'},
      trigger: {channelId: CHANNEL},
    });
  } catch {
    // The message is there anyway.
  }
}

/** The chat is on screen, so there is nothing to announce any more. */
export async function clearNotifications(): Promise<void> {
  await Notifications.dismissNotificationAsync(ID).catch(() => undefined);
}
