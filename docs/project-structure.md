# Project structure - a map for making changes

This file is the **developer's map** of the repository: what every folder and key
file is for, and - most usefully - **"if I want to change X, which file do I
edit?"** It complements the concept docs ([architecture](architecture.md),
[desktop](desktop.md), [mobile](mobile.md), [relay-server](relay-server.md)) and
the action docs ([setup](setup.md), [commands](commands.md)).

> One-line mental model: **`shared/` + `proto/` define the wire protocol; the
> desktop (Rust+React) and mobile (Expo) clients each implement it; the
> `relay-server/` just forwards ciphertext; `provision/` mints the two users;
> `scripts/` glues it all into one build.**

---

## Top-level layout

```
terminal-chat/
├── README.md              # what the project is + the four-app build
├── GUIDE.md               # which doc to read, in order
├── package.json           # root pnpm scripts (setup:demo, relay, dev:setup, build:all, …)
├── Cargo.toml             # Rust workspace (desktop backend, relay, keytool, provision, proto)
├── Cargo.lock             # pinned Rust deps - COMMIT
├── pnpm-lock.yaml         # pinned JS deps - COMMIT
├── Dockerfile / fly.toml  # relay cloud deployment (Fly.io)
├── LICENSE                # MIT
├── .github/               # what GitHub builds: the phone app, and releases for everyone
├── .env.example           # optional env template (safe to commit)
│
├── desktop/               # ← the desktop app (Tauri: Rust backend + React frontend)
├── mobile/                # ← the mobile app (Expo, Android)
├── relay-server/          # ← the zero-knowledge relay (Rust)
├── keytool/               # ← CLI that generates the two users' credentials (Rust)
├── provision/             # ← creates the two users; used by keytool and the desktop first-run setup (Rust)
├── proto/                 # ← the wire protocol as Rust types (shared by relay + desktop)
├── shared/                # ← the wire protocol + message logic as TypeScript (desktop + mobile)
├── scripts/               # ← build/provision automation (build-all, dev-setup, provision-mobile, version)
├── config/                # ← GENERATED per-user secrets (git-ignored, keep private)
├── docs/                  # ← all documentation
│
├── node_modules/ target/ dist-apps/ …   # GENERATED - safe to delete, all git-ignored
```

---

## Desktop app - `desktop/`

A Tauri 2 app. Two halves that talk over Tauri IPC.

```
desktop/
├── package.json           # desktop scripts: dev, build, dev:user-a/-b, build:app
├── vite.config.ts         # frontend bundler config (dev server is fixed to port 1420)
├── index.html             # frontend entry HTML
├── src/                   # ── FRONTEND (React + TypeScript) - UI only, no network/keys
│   ├── main.tsx           #   React entry
│   ├── App.tsx            #   start screen or chat
│   ├── api.ts             #   the ONLY bridge to the backend (invoke commands, listen to events)
│   ├── components/        #   StartScreen, DecoyTerminal, Chat, TopBar, MessageList, TerminalInput, Composer, dialogs, …
│   ├── hooks/             #   React hooks
│   ├── lib/               #   small frontend helpers, and transfers.ts: files directly from app to app
│   ├── assets/            #   logo.svg, the source of the app icons (`pnpm icons`)
│   ├── styles/            #   CSS (the color palette mobile mirrors)
│   └── types.ts           #   frontend types
│
└── src-tauri/             # ── BACKEND (Rust) - owns config, crypto, DB, relay, notifications
    ├── Cargo.toml         #   backend deps (incl. rustls `ring` provider - see lib.rs)
    ├── tauri.conf.json    #   window size, identifier, bundle/icon config, CSP
    ├── icons/             #   app icons
    ├── bundled-config/    #   (build-time) a user's config is staged here and bundled into the installer
    └── src/
        ├── main.rs        #   binary entry → calls lib::run()
        ├── lib.rs         #   startup wiring: plugins, state, tray, relay task, IPC handlers
        ├── commands.rs    #   the IPC surface the frontend calls (login, send_message, …)
        ├── config.rs      #   loads app.config.json + identity.json (env → bundled → OS dir)
        ├── crypto.rs      #   Argon2id · X25519 · HKDF · AES-256-GCM (unit-tested)
        ├── account.rs     #   changing the password
        ├── attempts.rs    #   waiting times after wrong passwords
        ├── db.rs          #   encrypted SQLite schema + queries (content sealed before write)
        ├── ws_client.rs   #   relay WebSocket client: connect/backoff, fan-out, receipts, acks
        ├── device.rs      #   stable per-install device id (for store-and-forward)
        ├── control.rs     #   edits, deletions, reactions, pins and files inside the encrypted content
        ├── files.rs       #   sealed files on disk
        ├── file_commands.rs#  the IPC commands for files
        ├── setup.rs       #   first-run setup (create both accounts / read a setup file)
        ├── backup.rs      #   encrypted backup file
        ├── auto_backup.rs #   backups at midnight and on closing
        ├── window.rs      #   show/hide the window, tray icon
        ├── settings.rs    #   settings of this device
        ├── notifications.rs#  content-free notifications
        ├── badge.rs       #   number of new messages on the icons
        ├── log_file.rs    #   log file with technical events
        ├── shortcut.rs    #   the panic key
        ├── system_lock.rs #   locks the chat together with Windows
        ├── alt_key.rs     #   keeps the Alt key from freezing the window
        ├── state.rs       #   in-memory app state (session, relay handle, presence, prefs)
        └── error.rs       #   error types
```

**Where do I change…**
- **How the start screen or the chat looks or behaves (UI):** `desktop/src/` - `components/` + `App.tsx`. Nothing here touches the network or keys directly; it all goes through `api.ts`.
- **What the backend can do (a new IPC action):** add a command in `commands.rs`, register it in the `invoke_handler!` list in `lib.rs`, then call it from `api.ts`.
- **Relay/connection behavior (reconnect, framing, presence):** `ws_client.rs`.
- **Crypto or DB format:** `crypto.rs` / `keys.rs` / `db.rs` - **must stay byte-compatible with mobile's `core/crypto.ts` / `core/keys.ts` / `core/db.ts`** or the two clients stop interoperating.
- **Window size, app name, icon, bundle identifier:** `tauri.conf.json`.

---

## Mobile app - `mobile/`

An Expo (React Native, Android) app. Because it can't run the desktop's Rust backend, it
re-implements the same primitives in TypeScript under `core/`, with parameters
that match the desktop **exactly**.

```
mobile/
├── package.json           # scripts: android, start, build:android, typecheck, lint, test
├── index.ts               # entry: polyfills, then App
├── app.json               # name, icon, permissions, Expo plugins
├── plugins/android.js     # what app.json has no setting for, and the signing key
├── scripts/               # gradlew.mjs (the build), signing-key.mjs (makes the key, once)
├── modules/               # our own native part (Kotlin): stays connected in the background
├── android/               # made from the three above by every build - NOT in the repository
├── test/                  # tests of core/, run on the computer
└── src/
    ├── App.tsx            #   start screen or chat, locking
    ├── config/            #   app.config.json + identity.json (PROVISIONED in for private builds)
    ├── core/              #   the "backend", in TypeScript:
    │   ├── api.ts         #     all the screens can ask for, same names as desktop/src/api.ts
    │   ├── account.ts     #     whose phone this is: built in, or from a setup file
    │   ├── crypto.ts      #     mirrors desktop crypto.rs
    │   ├── keys.ts        #     keys that change - mirrors keys.rs
    │   ├── unlock.ts      #     PIN and fingerprint
    │   ├── db.ts          #     op-sqlite, same schema + sealing as desktop db.rs
    │   ├── relay.ts       #     the socket to the relay
    │   ├── exchange.ts    #     messages, ticks, presence - mirrors ws_client.rs
    │   ├── files.ts       #     files on disk - mirrors files.rs
    │   ├── backup.ts      #     backups by hand and automatic, same files as the desktop
    │   ├── background.ts  #     switches the service in modules/ on and off
    │   ├── screen.ts      #     hides the app from screenshots
    │   ├── notifications.ts #   content-free local notifications
    │   ├── attempts.ts    #     waiting times after wrong passwords and PINs
    │   └── prefs.ts       #     settings of this phone
    ├── components/        #   StartScreen, Chat, MessageList, SettingsPage, … (mirror desktop)
    ├── lib/               #   files, voice, location, direct connections, hooks
    └── theme/             #   the colors of the desktop
```

**Where do I change…**
- **Mobile UI:** `mobile/src/components/` + `App.tsx`.
- **The start lines and commands:** `shared/console.ts`, for both apps.
- **Permissions, icon, name:** `app.json`, then `pnpm -C mobile prebuild`. Never edit `android/`.
- **Connection/crypto/DB:** `core/exchange.ts` / `core/crypto.ts` / `core/keys.ts` / `core/db.ts` - keep parity with the desktop equivalents.
- **Which user an APK is:** you don't edit `src/config/` by hand - `scripts/provision-mobile.mjs` (and `build:all`) copy the right `config/<user>/*` in.

> **Never switch mobile off pnpm's `hoisted` linker** (`mobile/pnpm-workspace.yaml`) - RN's Gradle build needs a flat `node_modules`.

---

## Shared protocol - `shared/` and `proto/`

The single source of truth for how clients talk. **Change these carefully - a
change here affects desktop, mobile, and the relay at once.**

```
shared/            # TypeScript, imported by BOTH desktop (@shared alias) and mobile
├── protocol.ts    #   wire frames (Hello, Message, ReadAck, presence, …)
├── messageText.ts #   reply/change/emoji/link/formatting parsing (identical on both clients)
├── console.ts     #   start lines, commands and line styles of the terminal
├── files.ts       #   kinds and sizes of files, locations, one-line previews
├── transfers.ts   #   moves files and live locations directly between two apps
├── fileStatus.ts  #   what happens with a file, in words
├── exportChat.ts  #   the readable text of an exported chat
├── looks.ts       #   the look of the terminal view and of the bubble views
├── demo.ts        #   the made-up friend of the demo, and demoPicture.ts: the picture they send
├── updates.ts     #   asks GitHub for the newest version
├── calendar.ts    #   the days of the calendar
├── decoyFeed.ts   #   the lines of the busy terminal
├── format.ts      #   dates and times
├── types.ts       #   shared types
└── index.ts       #   re-exports

proto/             # the SAME protocol as Rust types
└── src/lib.rs     #   used by the relay-server and the desktop backend
```

If you add or change a wire frame, update **both** `shared/protocol.ts` **and**
`proto/src/lib.rs` so TypeScript and Rust stay in agreement.

---

## Relay server - `relay-server/`

A small Rust WebSocket server. Zero-knowledge: it forwards ciphertext, never sees
plaintext, usernames-as-content, or keys. In-RAM store-and-forward.

```
relay-server/src/
├── main.rs        # binary entry
├── lib.rs         # server setup
├── hub.rs         # the core: connections, auth, fan-out, store-and-forward, presence
└── config.rs      # loads relay.config.json (bind address + token digests)
```

- Deployed to Fly.io via the root `Dockerfile` + `fly.toml`.
- Tested by `cargo test -p terminalchat-relay` (`relay-server/tests/relay_flow.rs`:
  fan-out, store-and-forward, bad-token rejection).
- **Note:** tests run over plain `ws://`; the live relay is `wss://`. Validate TLS
  changes against the real relay, not only the tests.

---

## Credential tool - `keytool/`

```
keytool/src/main.rs   # generates the two users + relay token digests → config/
```

Run via `pnpm setup:demo` (or `pnpm keytool -- …`). The work itself is in
`provision/src/lib.rs`, which the desktop app's first-run setup uses too.

---

## Automation - `scripts/`

```
scripts/
├── build-all.mjs        # the "four apps from one command" build (pnpm build:all)
├── dev-setup.mjs        # one-command dev prep (deps + Rust + config + mobile provisioning)
├── provision-mobile.mjs # copies a user's config into mobile/src/config (bakes identity+relay)
└── version.mjs          # shows the version number, or sets it in every file (pnpm version:set)
```

If you rename the two users, also update the `USERS` array in `build-all.mjs`.

---

## Generated / secret folders (the disk-space + safety part)

| Path | What it is | Commit? | Safe to delete? |
| --- | --- | --- | --- |
| `config/` | **Secrets**: identities, relay tokens, password hashes | **No** (private) | **No** - back it up; it's the source of truth for every build |
| `desktop/src-tauri/bundled-config/*.json` | A user's config staged for the installer | No | Yes - regenerated by `build:all` |
| `mobile/src/config/*.json` | Provisioned mobile config | No | Yes - regenerated by `provision-mobile` |
| `mobile/signing-key.json` | **Secret**: the key that Android updates are signed with | **No** (private) | **No** - without it nobody can update the installed apps |
| `dist-apps/` | The four finished installers/APKs | No | Yes - regenerated by `build:all` |
| `target/` | Rust build output (**~14 GB**) | No | **Yes** - `cargo build` regenerates it |
| `node_modules/` (root, desktop, mobile) | JS deps (~2 GB) | No | **Yes** - `pnpm install` regenerates |
| `mobile/android/` | Android project and build output (~1 GB) | No | **Yes** - every build makes it again |
| `desktop/dist`, `desktop/src-tauri/gen` | Frontend bundle + Tauri schemas | No | Yes - regenerated on build |

Everything in the "Safe to delete" rows is already git-ignored, so deleting it only
costs a recompile on the next build - nothing is lost.
