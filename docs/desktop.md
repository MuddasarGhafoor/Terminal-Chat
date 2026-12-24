# Desktop app

What the desktop client is and how it is built. This is a **concepts** document -
no commands. To run or build it, see [setup.md](setup.md) and
[commands.md](commands.md).

```
Open app → fake Linux terminal → Ctrl + Shift + Space ×3 → login → chat
```

## What it is

A **Tauri 2** application: a React 18 + TypeScript frontend (built with Vite)
running inside a Rust shell. The two halves have clear jobs:

- **Rust backend** (`desktop/src-tauri/src/`) owns everything sensitive and
  stateful - configuration, cryptography, the encrypted SQLite database, the relay
  WebSocket client, notifications, the global shortcut, and the per-install device
  id.
- **React frontend** (`desktop/src/`) only renders the UI (terminal, login, chat)
  and talks to the backend through one bridge file, `api.ts`. It never touches the
  network, the database, or keys directly.

They communicate over Tauri's IPC: the frontend **invokes** backend commands and
**listens** for backend events (new message, tick change, connection up/down, peer
presence, the secret chord).

## Backend modules

| File | Job |
| --- | --- |
| `lib.rs` | Wires plugins, state, the shortcut, and the relay task together at startup. |
| `config.rs` | Loads and validates `app.config.json` + `identity.json`; resolves which config directory to use. |
| `crypto.rs` | Argon2id, X25519 ECDH, HKDF-SHA256, AES-256-GCM (with unit tests). |
| `account.rs` | Changing the password: new identity and database key in one step. |
| `attempts.rs` | Waiting times after wrong passwords. |
| `db.rs` | The encrypted SQLite schema and queries (content is sealed before it is written). |
| `ws_client.rs` | The relay WebSocket client: reconnect/backoff, fan-out/echo handling, receipts, storing acks. |
| `device.rs` | The stable per-install device id used for store-and-forward. |
| `control.rs` | Edits, deletions, reactions and pins, which travel inside the encrypted content. |
| `setup.rs` | First-run setup: creates both accounts or reads a setup file. |
| `backup.rs` | The encrypted backup file. |
| `window.rs` | Showing and hiding the window, and the tray icon. |
| `settings.rs` | Settings of this device (notifications, close to tray, panic key). |
| `notifications.rs` | Content-free notifications. |
| `shortcut.rs` | Global Ctrl+Shift+Space×3 detection (with an in-window fallback) and the panic key. |
| `commands.rs` | The IPC command surface the frontend calls. |
| `state.rs` | In-memory app state (session, relay handle, presence, device id, device settings). |

## Frontend structure

The UI is a small **state machine** with three modes - `terminal` → `auth` →
`chat` - in `src/App.tsx`. Key pieces: `Terminal.tsx` (boot animation + idle
feed), `AuthPrompt.tsx` (login), `Chat.tsx` (the live message list and wiring),
`TopBar.tsx` (peer presence + actions + search), `MessageList.tsx` and
`MessageBubble.tsx`, `MessageMenu.tsx`, `PinnedBar.tsx`, `StarredDialog.tsx`,
`Composer.tsx`, `SettingsDialog.tsx` with one file per section, and `Setup.tsx`
(first run). The reply/emoji/link/formatting logic (`messageText`) and the pretend
shell of the terminal (`shell`) are shared modules, imported via the `@shared`
alias, so they are identical to mobile.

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
   - written by the setup screen, which appears when an install has no account in
   any of these places.

When you build all four apps at once, each desktop installer also gets a distinct
product name and identifier (e.g. "TerminalChat (Alpha)" vs
"TerminalChat (Beta)"), so the two can even be installed side by side on one machine for
testing.

## Local data

At runtime the app keeps, in the OS per-app data directory: the encrypted SQLite
database (one per user), the device id, and a small non-secret settings file
(notifications, close to tray, panic key, wrong passwords in a row). Window size and position are remembered across launches.
Nothing readable is written anywhere without your password.

## Requirements (summary)

Rust (stable) with the platform's Tauri prerequisites (on Windows: the MSVC build
tools and the WebView2 runtime, preinstalled on Windows 11), plus Node.js and
pnpm. The exact install steps are in [setup.md](setup.md).
