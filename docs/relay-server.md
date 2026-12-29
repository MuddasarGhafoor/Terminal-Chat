# Relay server

What the relay is, what it does, and - just as important - what it deliberately
cannot do. This is a **concepts** document - no commands. To run or deploy it, see
[setup.md](setup.md) and [commands.md](commands.md).

## What it is

A small Rust WebSocket server (`relay-server/`, built on Tokio). Its only job is to
**pass encrypted blobs between the two users' devices** and to track who is online.
It is intentionally minimal and "zero-knowledge": it never has the keys and never
writes anything to disk.

Both people's apps connect to the *same* relay. Without it, two devices that are
not on the same network cannot find each other; with an always-on relay in the
cloud, they can reach each other any time, even when the other person's computer is
off.

## What it can and cannot see

| The relay **can** see | The relay **cannot** see |
| --- | --- |
| That two users are connected, and how many devices each has | Any message text |
| Who is online and when they were last seen | Any password or private key |
| Opaque encrypted blobs, their ids and timestamps | Anything decrypted |
| Which user/device a blob is addressed to | The conversation key |

It authenticates each connection with a per-user **token**, but stores only the
token's **SHA-256 digest** - so even if the relay host is fully compromised, no
usable token and no message content is exposed.

## What it does

- **Presence.** Tracks each user's connections and reports the peer's status
  (offline / terminal-open / chat-active). Because a user can have several devices,
  presence is the **union** - online if *any* device is connected.
- **Fan-out and echo.** Delivers each message to *all* of the recipient's devices,
  and echoes it to the sender's *other* devices so a person's screens stay in sync.
- **Store-and-forward.** Holds a message in memory until **every known device** of
  both users has confirmed it is stored, then drops it. A device that was offline
  when the message was sent still receives it when it reconnects. A device that has
  not been connected for 30 days is no longer waited for. See the
  store-and-forward section of [architecture.md](architecture.md).
- **Receipts.** Relays delivery and read acknowledgements back to all of the
  sender's devices, driving the `✓ / ✓✓ / ✓✓✓` ticks.

## What it does not do

- It does **not** store anything on disk. All state - queued blobs, the
  known-device set, presence - is in **RAM only**. A restart or redeploy clears it.
  The relay tells apps a random id for each run, so they notice a restart and send
  everything unread again; nothing is lost end to end. (With an older relay that
  sends no id, apps do this after every reconnect.)
- It does **not** terminate TLS itself. The relay speaks plain WebSocket; a secure
  `wss://` link is provided by the hosting platform's edge (which terminates
  HTTPS/TLS and forwards to the relay's plain port). This is why the recommended
  deployment is a platform like Fly.io that does TLS for you.
- It does **not** do any cryptography on message content, hold accounts, or run a
  database.

## Configuration (concept)

The relay reads a single file, `relay.config.json`: the address to listen on and
the list of users with each one's token **digest**. This file is produced by the
keytool alongside the app configs, and it must match the tokens the apps were
provisioned with, or authentication fails. Because it contains only digests, it is
safe to bake into a deployment image.

Its listen address and config path can also be overridden by environment variables
at launch, which is how the cloud deployment points it at the platform's internal
port. The concrete values and deploy steps are in [setup.md](setup.md).

## Why a cloud relay

Running the relay on your own PC works, but only while that PC is on and reachable.
Hosting the tiny relay on a free, always-on platform (the project ships a
`Dockerfile` and `fly.toml` for **Fly.io**) means both people can message any time.
Because the relay is zero-knowledge, putting it in the cloud does not expose
message content - it still only ever forwards ciphertext. The full deployment
walkthrough is the *Deployment* section of [setup.md](setup.md).
