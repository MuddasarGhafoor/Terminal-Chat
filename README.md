# TerminalChat

A private, **end-to-end encrypted messenger for exactly two people** that
looks and works like a terminal. It runs on **desktop** (Windows/macOS/Linux) and
**Android**, and each person can be signed in on their laptop and their phone at
the same time.

```
Open the app → enter "chat" → password → type your messages on the last line
```

There is **no** registration, signup, profiles, groups, or contacts - just two
predefined users, forever. Until the password is entered it is just a command prompt,
and one key press locks it again.

---

## Try it in one minute

Get the Windows installer or the Android app from the
[release page](https://github.com/MuddasarGhafoor/Terminal-Chat/releases/latest), open it and
enter `demo`. You chat with a made-up friend: no account, no server, and nothing is saved.

---

## Start here

- **New to the project?** Read **[GUIDE.md](GUIDE.md)** - it tells you which docs
  to read, in what order, for what you want to do.
- **Setting it up from a fresh clone?** Go straight to
  **[docs/setup.md](docs/setup.md)** (every step) or
  **[docs/commands.md](docs/commands.md)** (just the commands).

## The headline: four apps from one command

The whole point of the build system is that shipping to both people is trivial.
After a one-time setup, this single command produces **four ready-to-install
apps** - each with its owner's identity and relay address already baked in:

```bash
pnpm build:all
```

| Artifact | For | Install on |
| --- | --- | --- |
| `dist-apps/alpha-desktop/` | Alpha | Alpha's computer |
| `dist-apps/alpha-mobile/` | Alpha | Alpha's phone |
| `dist-apps/beta-desktop/` | Beta | Beta's computer |
| `dist-apps/beta-mobile/` | Beta | Beta's phone |

Install each file on its owner's device and open it. **No config files to copy,
no settings to enter, no relay URL to type** - they connect and start talking.
See [docs/setup.md](docs/setup.md) for the one-time prerequisites.

---

## What it is

- **Two users, end to end.** Only the two endpoints can read messages. A relay
  server in the middle forwards **ciphertext only** and never sees plaintext,
  usernames, or keys.
- **A chat in a terminal.** The app opens with a few start lines and a prompt. Enter
  `chat` and your password, and messages appear as lines such as
  `Users\Alpha\hello`. Everything has a command (`/reply`, `/edit`, `/react`,
  `/search`, `/help`). A view with chat bubbles is one click away.
- **Multi-device.** A user can run desktop and phone simultaneously. Every device
  a user owns receives each message, sent messages echo to their own other
  devices, and the peer shows online if they are reachable on **any** device.
- **Reliable delivery.** The relay holds a message until **every** one of the
  recipient's known devices has received and stored it, then drops it. Nothing is
  lost if a phone is switched off when a message is sent.
- **Files without a server.** Pictures, videos, voice messages and other files up to 2 GB go
  directly from one app to the other. They wait until both people are online and go on
  where they stopped.
- **Live location** between two phones, directly and on a map inside the app.
- **Camera, photos and voice messages** right from the message box of the phone.
- **PIN and fingerprint**, so the long password is not needed every time.
- **Content-free notifications.** They only say "New message", never a name or the
  text.

## Tech stack

| Layer | Choice |
| --- | --- |
| Desktop | Tauri 2 (Rust backend) + React 18 + TypeScript (Vite 6) |
| Mobile | Expo 58 / React Native 0.88 (Android) + TypeScript |
| Relay | Small Rust WebSocket server (Tokio), zero-knowledge, in-RAM |
| Local storage | SQLite with application-layer AES-256-GCM (no plaintext on disk) |
| Files | WebRTC data channels, directly between the two apps |
| Crypto | Argon2id · X25519 ECDH with keys that change daily · HKDF-SHA256 · AES-256-GCM |
| Shared | `shared/` (TypeScript) and `proto/` (Rust) mirror one wire protocol |

Full detail lives in [docs/architecture.md](docs/architecture.md) and
[docs/security.md](docs/security.md).

## Repository layout

```
terminal-chat/                 # Cargo workspace + JS monorepo
├── README.md                  # this file
├── GUIDE.md                   # which docs to read, in order
├── package.json               # root scripts: setup:demo, relay, build:all, dev:setup, …
├── Cargo.toml                 # Rust workspace (desktop backend, relay, keytool, provision, proto)
├── Dockerfile / fly.toml      # relay cloud deployment (Fly.io)
├── .github/                   # builds the public apps and the release page
│
├── scripts/                   # build-all.mjs, dev-setup.mjs, provision-mobile.mjs, version.mjs
├── config/                    # generated per-user credentials (git-ignored)
│
├── desktop/                   # Tauri desktop app (Rust backend + React frontend)
├── mobile/                    # phone app (Expo, Android)
├── relay-server/              # zero-knowledge relay (Rust)
├── keytool/                   # provisioning CLI (Rust)
├── provision/                 # creates the two users (Rust)
├── proto/                     # shared wire protocol (Rust)
├── shared/                    # cross-client TypeScript (protocol, message logic, types)
│
└── docs/                      # architecture · features · security · desktop · mobile
                               # · relay-server · setup · commands
```

## Documentation

Details (concepts, no commands):
[architecture](docs/architecture.md) ·
[features](docs/features.md) ·
[security](docs/security.md) ·
[desktop](docs/desktop.md) ·
[mobile](docs/mobile.md) ·
[relay-server](docs/relay-server.md)

Doing things (steps and commands):
[setup.md](docs/setup.md) - full step-by-step from clone to installed apps ·
[commands.md](docs/commands.md) - every command, copy-paste, in order

## License

[MIT](LICENSE). This is reference software; review and harden it before trusting it with
high-risk communications.
