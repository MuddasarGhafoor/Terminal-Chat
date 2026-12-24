# Mobile app

What the mobile client is and how it is built. This is a **concepts** document -
no commands. To run, provision, or build it, see [setup.md](setup.md) and
[commands.md](commands.md).

```
Open app → start screen → "chat" → password → chat
```

## What it is

A **first-class TerminalChat client for Android**, built with **React Native
0.74**. It is not a companion app - it shares the two accounts, the end-to-end
encryption, the relay protocol, and the cross-client `shared/` code with the
desktop. A message sealed on a phone opens on the desktop and vice versa.

Because it cannot run the desktop's Rust backend, it re-implements the same
primitives in TypeScript under `mobile/src/core/*`, with parameters that match the
desktop exactly.

## How it maps to the desktop

| Concern | Desktop | Mobile |
| --- | --- | --- |
| Backend | Rust (Tauri) | TypeScript (`src/core/*`) |
| Crypto | `crypto.rs` | `core/crypto.ts` (`@noble/*` + native Argon2id) |
| Local DB | rusqlite | `core/db.ts` (op-sqlite), same schema + sealing |
| Relay client | `ws_client.rs` | `core/relay.ts` |
| Protocol / message logic | `proto/`, `shared/` | the **same** `shared/` package |

`core/session.ts` is the heart of the app: it ties config, crypto, db, relay, and
notifications together and emits the UI events the screens listen to (the mobile
analogue of the desktop backend + `api.ts`).

## Project structure

```
mobile/
├── index.js                    # entry: crypto polyfill, then App
├── android/                    # Gradle project (Kotlin, manifest, adaptive icon)
└── src/
    ├── App.tsx                 # start screen or chat
    ├── config/                 # app.config.json + identity.json (provisioned in)
    ├── core/                   # config, crypto, db, relay, notifications, prefs, session
    ├── components/             # StartScreen, Chat, TerminalInput, TopBar, MessageList, …
    ├── lib/                    # encoding, rand, format, emojiData, useComposer
    └── theme/                  # colors ported 1:1 from the desktop stylesheet
```

## The stack

| Piece | Choice |
| --- | --- |
| Framework | React Native **0.74.5**, React 18.2, Hermes |
| Local DB | `@op-engineering/op-sqlite` (compiles SQLite from C++ → needs the NDK) |
| Crypto | `@noble/*` (X25519, HKDF, AES-256-GCM) + `react-native-argon2` (Argon2id) |
| Build | Gradle 8.8 · AGP 8.2.1 · Kotlin 1.9.24 · JDK 17 · SDK 34 · NDK 26.1 · CMake 3.22 |

## How an install knows which user it is

Unlike the desktop (which picks its user at runtime), mobile **bundles** its
identity at build time. Provisioning copies a user's `config/<user>/*` into
`mobile/src/config/`, and Metro bundles it into the app. That is why alpha's APK and
beta's APK are **different builds** - each carries its owner's credentials and
relay URL. The one-command build produces both automatically. After a password change
in the app, the new identity in the phone's database is used instead of the bundled
one.

## Crypto parity (the one interop detail)

`core/crypto.ts` reproduces the desktop crypto exactly: Argon2id (64 MiB, 3 passes,
32-byte output), X25519 → HKDF-SHA256 (salt `terminalchat-e2e-v1`, info
`conversation|<lo>|<hi>`), and AES-256-GCM with the same transport/at-rest AAD.

One native fix was required: the desktop derives keys from the **raw** salt bytes,
but `react-native-argon2` hashes the salt string's UTF-8 bytes. A one-line patch
(`mobile/patches/react-native-argon2.patch`, applied automatically) makes the
module base64-decode the salt back to raw bytes first, so mobile Argon2id is
byte-identical to the desktop. This was verified on a physical device against a
desktop-provisioned identity.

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

## Notifications & views

An incoming message shows a **content-free** local notification ("New message", never
a name or the text) when you are not in the chat. A toggle in the top bar mutes them
for that phone only (stored locally, never synchronized). The views (terminal,
bubbles in dark or light), the start of a line, accent colours and text sizes match
the desktop and persist locally.

## Requirements (summary)

Node.js + pnpm, JDK 17, and the Android SDK command-line tools with the NDK and
CMake (required because op-sqlite builds native C++). No Android Studio is needed.
The exact environment setup and build steps are in [setup.md](setup.md).
