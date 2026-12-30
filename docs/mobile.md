# Mobile app

What the mobile client is and how it is built. This is a **concepts** document -
no commands. To run, provision, or build it, see [setup.md](setup.md) and
[commands.md](commands.md).

```
Open app → start screen → "chat" → password, PIN or fingerprint → chat
```

## What it is

A **first-class TerminalChat client for Android 7 and newer**, built with **Expo 58** (React
Native 0.88). It is not a companion app - it shares the two accounts, the end-to-end
encryption, the relay protocol, and the cross-client `shared/` code with the
desktop. A message sealed on a phone opens on the desktop and vice versa.

Because it cannot run the desktop's Rust backend, it re-implements the same
primitives in TypeScript under `mobile/src/core/*`, with parameters that match the
desktop exactly.

## How it maps to the desktop

| Concern | Desktop | Mobile |
| --- | --- | --- |
| What the screens can ask for | `src/api.ts` + `commands.rs` | `core/api.ts`, with the same names |
| Crypto | `crypto.rs` | `core/crypto.ts` (`@noble/*` + `react-native-quick-crypto`) |
| Keys that change | `keys.rs` | `core/keys.ts` |
| Local DB | `db.rs` (rusqlite) | `core/db.ts` (op-sqlite), same schema + sealing |
| Relay client | `ws_client.rs` | `core/relay.ts` (the socket) + `core/exchange.ts` (the messages) |
| Files on disk | `files.rs` | `core/files.ts` |
| PIN | `pin.rs` | `core/unlock.ts`, also for the fingerprint |
| Backups | `backup.rs`, `auto_backup.rs` | `core/backup.ts`, the same files |
| Demo without an account | `src/demo.ts` | `lib/demo.ts`, both with the friend from `shared/demo.ts` |
| Direct connections | WebRTC of the WebView | `lib/webrtc.tsx`, a page nobody sees |
| Protocol / message logic / transfers | `proto/`, `shared/` | the **same** `shared/` package |

## Project structure

```
mobile/
├── index.ts                    # entry: polyfills, then App
├── app.json                    # name, icon, permissions, Expo plugins
├── plugins/android.js          # what app.json has no setting for, and the signing key
├── scripts/signing-key.mjs     # makes that key, once
├── modules/terminalchat-background/   # our own native part (Kotlin): stays connected
├── test/                       # tests of the core, run on a computer
└── src/
    ├── App.tsx                 # start screen or chat, locking
    ├── config/                 # app.config.json + identity.json (private builds only)
    ├── core/                   # account, crypto, keys, db, relay, exchange, files, unlock, …
    ├── components/             # StartScreen, Chat, MessageList, SettingsPage, LiveMap, …
    ├── lib/                    # files, voice, location, direct connections, hooks
    └── theme/                  # the colors of the desktop
```

`android/` is **not** in the repository. Expo makes it from `app.json`, `plugins/` and
`modules/` before every build, so changes belong there and not into `android/`.

Lists and dropdowns are our own on both clients: `components/Scroll.tsx` draws the scrollbar and
`components/Select.tsx` the dropdown and the calendar, whose days come from `shared/calendar.ts`.

## The stack

| Piece | Choice |
| --- | --- |
| Framework | Expo **58**, React Native **0.88**, React 19, Hermes |
| Local DB | `@op-engineering/op-sqlite` (compiles SQLite from C++ → needs the NDK) |
| Crypto | `@noble/*` (X25519, HKDF) + `react-native-quick-crypto` (Argon2id, AES-256-GCM, random numbers) |
| Secrets | `expo-secure-store`, protected by the security chip of the phone |
| Map | OpenStreetMap in a WebView |
| Build | Gradle 9.4 · JDK 17 · Android SDK 37 · NDK 27.1 · CMake 3.30 |

The same versions and libraries as **AppBeam** are used on purpose, so the app also opens in
it while developing. Only `modules/terminalchat-background` is missing there: everything else
works, but Android stops the connection some time after the app has left the screen.

## How an install knows which user it is

- A **private build** has the account inside. Provisioning copies a user's `config/<user>/*`
  into `mobile/src/config/`, and Metro bundles it into the app. That is why alpha's APK and
  beta's APK are **different builds**. The one-command build produces both.
- A build **without an account** asks for a setup file, which is made on the desktop. It is
  kept encrypted with a key of the phone. GitHub makes such a build after every change of
  the phone app (`.github/workflows/phone-app.yml`).

After a password change in the app, the new identity in the phone's database is used
instead.

## Staying connected

A small service of our own keeps the connection to the relay while the app is not on the
screen and after a restart of the phone, so no Google or other push service is needed.
Android requires a permanent notification for that. It says nothing about the chat. When
the network changes, the service wakes the connection at once. Before the first login after
a start the messages wait, sealed, because only the password, PIN or fingerprint opens the
database.

## Database & multi-device

Each device keeps its **own** encrypted SQLite database (`terminalchat-<user>.db`).
Message content is sealed with AES-256-GCM under the password-derived DB key
*before* it reaches SQLite (content = 12-byte nonce ‖ ciphertext, AAD = message
id) - the exact desktop model, and never plaintext.

The mobile client is a full participant in **multi-device**: a person can be online
on their phone and their laptop at once. Each install sends a stable device id in
its handshake, receives fan-out and self-echo, contributes to union presence, and
acknowledges stored messages so the relay's store-and-forward can retire a message
once every device has it. See [architecture.md](architecture.md).

## Permissions

| Permission | Asked when |
| --- | --- |
| Notifications | after the first login |
| Microphone | the first voice message |
| Camera | the first photo or video you take in the app |
| Location | the first location you send or share |
| No battery saving | only if you tap the button in Settings |

Pictures and files come from Android's own picker, so the app cannot see your other files. On
Android 9 and older the camera also needs the permission to write to the storage.

## Requirements (summary)

Node.js + pnpm, JDK 17, and the Android SDK command-line tools with the NDK and
CMake (required because some libraries build native C++). No Android Studio is needed, and
none of the Android tools if GitHub builds the app.
The exact environment setup and build steps are in [setup.md](setup.md).
