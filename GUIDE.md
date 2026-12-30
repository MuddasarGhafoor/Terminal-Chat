# Reading Guide

This project's documentation is split into a small, fixed set of files so it is
easy to know where anything lives. This page tells you **which file to read, in
what order**, depending on what you want to do.

There are only two kinds of docs:

- **Detail docs** (in `docs/`) explain *how things work and why*. They contain
  **no commands or setup steps** - just concepts. Read them to understand.
- **Action docs** (`docs/setup.md` and `docs/commands.md`) tell you *what to run*.
  Read them to do.

---

## The whole map

| File | Kind | What it covers |
| --- | --- | --- |
| [README.md](README.md) | Overview | What TerminalChat is, the four-app build, repo layout |
| **GUIDE.md** (this file) | Overview | Which doc to read for what |
| [docs/architecture.md](docs/architecture.md) | Detail | How the pieces fit: apps, relay, crypto, multi-device, store-and-forward |
| [docs/features.md](docs/features.md) | Detail | Everything the app does, from a user's point of view |
| [docs/security.md](docs/security.md) | Detail | The encryption and threat model, in plain language |
| [docs/desktop.md](docs/desktop.md) | Detail | The desktop (Tauri) app: structure and behavior |
| [docs/mobile.md](docs/mobile.md) | Detail | The mobile (Android) app: structure and behavior |
| [docs/relay-server.md](docs/relay-server.md) | Detail | The relay: what it does, what it can and cannot see |
| [docs/project-structure.md](docs/project-structure.md) | Map | Every folder/file and **"to change X, edit Y"** - read before editing code |
| [docs/setup.md](docs/setup.md) | Action | Full step-by-step: install tools, configure, run, deploy, build |
| [docs/commands.md](docs/commands.md) | Action | The same journey as `setup.md`, as bare commands to copy |

---

## Read in this order

### 1. Understand what it is (10 minutes)

1. [README.md](README.md) - the big picture.
2. [docs/features.md](docs/features.md) - what it does for the two people using it.
3. [docs/architecture.md](docs/architecture.md) - how it is built and how messages travel.

### 2. Understand the security (optional but recommended)

4. [docs/security.md](docs/security.md) - what is encrypted, what the relay can
   see (nothing meaningful), and why.

### 3. Set it up and ship it

5. [docs/setup.md](docs/setup.md) - **the important one for actually running it.**
   From opening the folder, to installing Node/Rust/Android tools, to generating
   the two users, to deploying the relay, to producing the four installable apps.
   Every step, in order, explained.
6. [docs/commands.md](docs/commands.md) - keep this open next to `setup.md` once
   you know the flow; it is just the commands, one after another.

### 4. Work on a specific client

- **Not sure which file to edit?** [docs/project-structure.md](docs/project-structure.md)
  maps every folder and answers "to change X, edit Y" - start there.
- Changing the desktop app? [docs/desktop.md](docs/desktop.md).
- Changing the mobile app? [docs/mobile.md](docs/mobile.md).
- Changing or hosting the relay? [docs/relay-server.md](docs/relay-server.md),
  then the deployment section of [docs/setup.md](docs/setup.md).

---

## Quick answers

- **"I only want to see what it looks like."** → install the app from the release page and enter
  `demo`; the top of [README.md](README.md) has the link.
- **"I want to publish a new version."** → *A release for everyone* in
  [docs/setup.md](docs/setup.md).
- **"I just want the two people to be able to chat."** →
  [docs/setup.md](docs/setup.md), top to bottom.
- **"I only want to run it on my own machine to try it."** → the *Development*
  section of [docs/setup.md](docs/setup.md) (or `pnpm dev:setup`).
- **"I changed some code and want to test again."** → the *Re-running in
  development* section of [docs/setup.md](docs/setup.md).
- **"I just need the command for X."** → [docs/commands.md](docs/commands.md).
- **"Is my message really private?"** → [docs/security.md](docs/security.md).
