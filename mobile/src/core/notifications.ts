// Content-free local notifications (mirrors desktop/src-tauri/src/notifications.rs).
//
// A notification NEVER contains a username or message text — just a random,
// realistic terminal-style line — so a glance at the lock screen reveals nothing.
// Tapping a notification launches the app to the TERMINAL screen only (see
// AndroidManifest singleTask + App.tsx, which always starts in terminal mode);
// the user must still perform the secret gesture and log in to reach chat.

import notifee, {AndroidImportance} from '@notifee/react-native';

const CHANNEL_ID = 'terminalchat-activity';

const NOTIFICATION_POOL = [
  'Secure packet received.',
  'Encrypted transmission received.',
  'Communication event detected.',
  'Incoming encrypted payload.',
  'Communication queue synchronized.',
  'Remote endpoint transmitted data.',
  'New secure session activity detected.',
  'Background synchronization complete.',
  'Relay checkpoint updated.',
  'Encrypted frame accepted by local queue.',
  'Inbound cipher block verified.',
  'Session keepalive exchanged.',
  'Transport checksum validated.',
  'Secure channel activity logged.',
  'Payload integrity check passed.',
  'Remote synchronization event completed.',
  'Encrypted buffer flushed to storage.',
  'Network handshake refreshed.',
  'Queued transmission processed.',
  'Cipher stream segment received.',
];

const TITLE_POOL = ['terminalchat', 'secure-runtime', 'sync-daemon', 'relay-agent', 'net-monitor'];

let channelReady = false;

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** Request permission (Android 13+) and create the notification channel once. */
export async function ensureNotificationSetup(): Promise<void> {
  try {
    await notifee.requestPermission();
    await notifee.createChannel({
      id: CHANNEL_ID,
      name: 'Activity',
      importance: AndroidImportance.DEFAULT,
    });
    channelReady = true;
  } catch {
    // A notification failure must never break messaging; we simply won't notify.
    channelReady = false;
  }
}

/** Show one random, content-free notification. Swallows all failures. */
export async function showActivityNotification(): Promise<void> {
  try {
    if (!channelReady) {
      await ensureNotificationSetup();
    }
    await notifee.displayNotification({
      title: pick(TITLE_POOL),
      body: pick(NOTIFICATION_POOL),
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
