# Desktop app

What the desktop client is and how it is built. This is a **concepts** document -
no commands. To run or build it, see [setup.md](setup.md) and
[commands.md](commands.md).

```
Open app → start screen → "chat" → password → chat
```

## What it is

A **Tauri 2** application: a React 18 + TypeScript frontend (built with Vite)
running inside a Rust shell. The two halves have clear jobs:

- **Rust backend** (`desktop/src-tauri/src/`) owns everything sensitive and
  stateful - configuration, cryptography, the encrypted SQLite database, the relay
  WebSocket client, notifications, the panic key, and the per-install device
  id.
- **React frontend** (`desktop/src/`) only renders the UI (start screen, chat)
  and talks to the backend through one bridge file, `api.ts`. It never touches the
  network, the database, or keys directly.

They communicate over Tauri's IPC: the frontend **invokes** backend commands and
**listens** for backend events (new message, tick change, connection up/down, peer
presence, lock).

## Backend modules

| File | Job |
| --- | --- |
| `lib.rs` | Wires plugins, state, the tray, and the relay task together at startup. |
| `config.rs` | Loads and validates `app.config.json` + `identity.json`; resolves which config directory to use. |
| `crypto.rs` | Argon2id, X25519 ECDH, HKDF-SHA256, AES-256-GCM (with unit tests). |
| `account.rs` | Changing the password: new identity and database key in one step. |
| `attempts.rs` | Waiting times after wrong passwords. |
| `db.rs` | The encrypted SQLite schema and queries (content is sealed before it is written). |
| `ws_client.rs` | The relay WebSocket client: reconnect/backoff, fan-out/echo handling, receipts, storing acks. |
| `device.rs` | The stable per-install device id used for store-and-forward. |
| `control.rs` | Edits, deletions, reactions, pins and the announcements of files, which travel inside the encrypted content. |
| `keys.rs` | The keys that change every day, and wrapping a message for every device. |
| `pin.rs` | The PIN for a chat that is only locked. |
| `files.rs` | Files on disk: sealing, checking, showing, saving and tidying up. |
| `setup.rs` | First-run setup: creates both accounts or reads a setup file. |
| `backup.rs` | The encrypted backup file. |
| `auto_backup.rs` | Automatic backups at midnight and on closing. |
| `window.rs` | Showing and hiding the window, also from screenshots, and the tray icon. |
| `settings.rs` | Settings of this device (notifications, close to tray, panic key, busy terminal, backups). |
| `notifications.rs` | Content-free notifications. |
| `badge.rs` | The number of new messages on the taskbar and tray icons. |
| `log_file.rs` | The log file with technical events. |
| `shortcut.rs` | The panic key, caught for the whole computer. |
| `commands.rs`, `file_commands.rs` | The IPC command surface the frontend calls; the second one is for files. |
| `state.rs` | In-memory app state (session, relay handle, presence, device id, device settings). |

## Frontend structure

`src/App.tsx` switches between two screens. `StartScreen.tsx` is the console with the
commands and the password; `Chat.tsx` is the live message list and wiring. The chat
is drawn as lines or as bubbles by the same `MessageList.tsx` and
`MessageBubble.tsx`; what differs is where you type: `TerminalInput.tsx` (the last
line) or `Composer.tsx` (the message box). Both share `hooks/useComposer.ts` (text and
code) and `hooks/useCommands.ts`, and the two consoles share `PromptLine.tsx`. What a line of the
terminal view starts with is in `LineStart.tsx`. The look of each view is in `shared/looks.ts`. Around them:
`TopBar.tsx` (peer presence + actions + search),
`MessageMenu.tsx`, `PinnedBar.tsx`, `StarredDialog.tsx`, `SettingsPage.tsx` with
one file per section and `SettingsGroup.tsx` for the boxes on them. The questions of the first run are in `hooks/useSetup.ts`, the
made-up output of the busy terminal in `DecoyTerminal.tsx` and `shared/decoyFeed.ts`. Files are drawn by `FileMessage.tsx`
(as text or with a preview) and `FileDialog.tsx`, added by `lib/sendFiles.ts` and moved
between the two apps by `shared/transfers.ts`. Voice messages are recorded in `Recorder.tsx`
and played in `VoiceMessage.tsx`. The reply/emoji/link/formatting
logic (`messageText`) and the words and commands of the terminal (`console`) are
shared modules, imported via the `@shared` alias, so they are identical to mobile.
Dropdowns and the calendar are our own: `Dropdown.tsx` is the box that opens, `Select.tsx` and
`DaySelect.tsx` are what stands in it.

## The demo

`api.ts` exports `backend`, the real one, and `api`, which every screen uses. `startDemo()` in
`demo.ts` puts the made-up friend from `shared/demo.ts` into `api`, and `endDemo()` puts the real
one back. So the screens do not know about the demo, and nothing they do in it can reach the
database, the relay or the other person.

## How an install knows which user it is

The desktop binary is **generic** - the same code runs as either user. Which user
an install is comes from its **config directory**, resolved in this order:

1. **`TERMINALCHAT_CONFIG_DIR`** - an environment variable pointing at
   `config/<user>/`. This is how the two dev commands run the app as each user on
   one machine.
2. **Bundled config** - `bundled-config/` shipped *inside the installer*. When you
   build a distributable app, the target user's `app.config.json` +
   `identity.json` are baked in as an app resource, and the app reads them from
   there at runtime. **This is what makes a distributed app work with zero setup:**
   the user is decided when the installer is built, so nothing is copied
   afterward.
3. **The OS per-app config directory** (e.g. `%APPDATA%\<identifier>\` on Windows)
   - written by the command `setup`, for when an install has no account in
   any of these places.

When you build all four apps at once, each desktop installer also gets a distinct
product name and identifier (e.g. "TerminalChat (Alpha)" vs
"TerminalChat (Beta)"), so the two can even be installed side by side on one machine for
testing.

## Local data

At runtime the app keeps, in the OS per-app data directory: the encrypted SQLite
database and the sealed files (per user), the device id, and a small non-secret settings file
(notifications, close to tray, panic key, wrong passwords in a row). Window size and position are remembered across launches.
Nothing readable is written anywhere without your password, except the copy of a file you
open or save.

## Requirements (summary)

Rust (stable) with the platform's Tauri prerequisites (on Windows: the MSVC build
tools and the WebView2 runtime, preinstalled on Windows 11), plus Node.js and
pnpm. The exact install steps are in [setup.md](setup.md).
