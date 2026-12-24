// Local notifications (mirrors desktop/src-tauri/src/notifications.rs).
//
// They only say that there is a new message, never who wrote it or what it says.
// Tapping one opens the app, which still asks for the password.

import notifee, {AndroidImportance} from '@notifee/react-native';

const CHANNEL_ID = 'terminalchat-activity';

let channelReady = false;

/** Request permission (Android 13+) and create the notification channel once. */
export async function ensureNotificationSetup(): Promise<void> {
  try {
    await notifee.requestPermission();
    await notifee.createChannel({
      id: CHANNEL_ID,
      name: 'Messages',
      importance: AndroidImportance.DEFAULT,
    });
    channelReady = true;
  } catch {
    // A notification failure must never break messaging; we simply won't notify.
    channelReady = false;
  }
}

/** Announce a new message. Swallows all failures. */
export async function notifyNewMessage(): Promise<void> {
  try {
    if (!channelReady) {
      await ensureNotificationSetup();
    }
    await notifee.displayNotification({
      title: 'TerminalChat',
      body: 'New message',
      android: {
        channelId: CHANNEL_ID,
        smallIcon: 'ic_launcher',
        pressAction: {id: 'default'},
      },
    });
  } catch {
    // ignored on purpose
  }
}
