# Architecture

How TerminalChat is put together, and how a message travels from one person to the
other. This is a **concepts** document - there are no commands here. For running
and building, see [setup.md](setup.md) and [commands.md](commands.md).

---

## The big picture

TerminalChat has three kinds of programs:

```
   Alpha's devices                Relay server                 Beta's devices
 ┌────────────────┐            ┌────────────────┐            ┌────────────────┐
 │ desktop app    │◄──wss──────►                ◄──────wss──►│ desktop app    │
 │ mobile app     │◄──wss──────►  forwards only  ◄──────wss──►│ mobile app     │
 └────────────────┘            │  ciphertext,    │            └────────────────┘
                               │  in-RAM only    │
                               └────────────────┘
        (only endpoints can read)                       (only endpoints can read)
```

1. **The client apps** (desktop and mobile) are what the two people use. They do
   all the encryption and decryption, store history locally, and show the UI.
2. **The relay server** is a small middleman that passes encrypted blobs between
   the clients. It is deliberately "dumb": it cannot read messages, and it keeps
   nothing on disk.

Every person has one account. A person may run several **devices** (a laptop and
a phone), all using that person's single identity.

## The two clients share one design

The desktop and mobile apps are separate codebases but the **same system**. They
share accounts, encryption, the relay protocol, and cross-client logic.

| Concern | Desktop | Mobile | Shared source of truth |
| --- | --- | --- | --- |
| Backend | Rust (Tauri) | TypeScript (`mobile/src/core/*`) | - |
| Crypto | `crypto.rs`, `keys.rs` | `core/crypto.ts`, `core/keys.ts` | identical parameters |
| Local store | rusqlite | op-sqlite | identical schema + sealing |
| Relay client | `ws_client.rs` | `core/relay.ts`, `core/exchange.ts` | - |
| Files, live location | WebRTC of the WebView | the same, in a hidden page | `shared/transfers` |
| Wire protocol | `proto/` (Rust) | `shared/protocol.ts` | one protocol, two mirrors |
| Message/reply/emoji logic | `shared/messageText` | the **same** file | one implementation |

Because the wire protocol is defined once and mirrored, a message sealed on a
phone opens on a desktop and vice versa.

## What is in the repo

- **`desktop/`** - the Tauri app. A Rust backend (`src-tauri/`) does config,
  crypto, the encrypted database, the relay socket, notifications, and the panic
  key; a React frontend (`src/`) is the start screen and chat UI. See
  [desktop.md](desktop.md).
- **`mobile/`** - the phone app (Expo, Android). `src/core/*` plays the role the
  desktop splits between the Rust backend and the frontend bridge. See
  [mobile.md](mobile.md).
- **`relay-server/`** - the zero-knowledge relay. See
  [relay-server.md](relay-server.md).
- **`keytool/`** - a developer CLI that generates the two users' credentials.
  There is no in-app registration by design, so all keys come from here.
- **`proto/`** - the WebSocket wire-protocol types, in Rust.
- **`shared/`** - cross-client TypeScript: the protocol mirror, message/reply/emoji
  logic, shared types, and the made-up friend of the demo.

The first four are a **Cargo workspace** (one Rust build). `desktop/`, `mobile/`,
and `shared/` are JavaScript/TypeScript packages.

---

## The client, in two halves

Each client is a **UI** on top of a **core** that does the real work.

- **Desktop.** A React frontend (`desktop/src/`) draws everything; a Rust backend
  (`desktop/src-tauri/`) does encryption, storage, and networking. They talk over
  Tauri's IPC: the frontend *invokes* backend commands and *listens* for backend
  events (a new message, a tick change, connection up/down, peer presence, the
  lock).
- **Mobile.** The same split, but the "backend" is TypeScript in
  `mobile/src/core/*` (account, crypto, keys, db, relay, files, notifications, and an
  `api` with the same functions as the desktop's).

The UI has two screens: the **start screen**, a console that asks for the password
after the command `chat` or `settings`, and the **chat**. Locking (the lock button,
the panic key, being idle, locking Windows) goes back to the start screen, but
never tears down the live session. The UI reaches the core only through one object, `api`. For
the command `demo` a made-up friend takes its place, so the whole UI works without an account
and without a relay. The words and commands of both screens are in
`shared/console.ts`, so they are the same on every device.

---

## How a message travels

Sending one message from Alpha to Beta:

1. **Seal.** The sender's app encrypts the text with the shared conversation key
   (AES-256-GCM) into an opaque blob. It also writes the message to its own
   encrypted local database first, marked *pending*, so it survives a crash.
2. **Send.** The blob is sent to the relay over the secure WebSocket, addressed to
   the recipient username.
3. **Fan out.** The relay delivers the blob to **every** device the recipient has,
   and **echoes** it to the sender's *other* devices (so the sender's phone shows
   what they sent from their laptop).
4. **Store.** Each receiving device decrypts the blob, saves it to its own
   encrypted database, and tells the relay it has **stored** it.
5. **Drop.** The relay keeps the message until **all** of the recipient's known
   devices (and the sender's other devices) have stored it, then deletes it from
   RAM.
6. **Receipts.** As the message is delivered and read, the sender's devices see the
   ticks climb: `✓` sent → `✓✓` delivered → `✓✓✓` read.

The relay only ever handled an opaque blob plus routing usernames. It never had
the key and never wrote anything to disk.

### Replies

A reply does not change any of the above. The composer stores a **lightweight
reference** - the id of the original message - inside the outgoing content, using
control-character delimiters that never appear in typed text (see
`shared/messageText.ts`). The message encrypts, travels, and stores exactly like
any other; the UI parses the reference back out to draw the quoted preview. The
original is never duplicated.

Edits, deletions, reactions and pins travel the same way: as a message whose content
is an instruction. "Typing" is a `ReadAck` with a reserved id, sent only while the
other person has the chat open, and never stored.

### Files

A file does not travel like a message, because the relay would have to carry it. Only a
message that **announces** it does: name, size and a random key (`control.rs`). The file
itself is sealed on the sender's computer (`files.rs`) and stays there until the other
app fetches it directly:

1. Both apps tell each other that they are logged in. This and the next step are
   **signals**: short sealed texts that the relay passes on at once or not at all, as a
   `ReadAck` with a reserved prefix (`SIGNAL_PREFIX`).
2. The app that misses a file sends an *offer*, the other one an *answer*. With them the
   two open a direct **WebRTC** connection. Two public STUN servers tell each app its own
   address on the internet. There is no server in between that could forward the file, so
   some networks do not allow it.
3. The app asks for one file after the other, from the place where it stopped the last
   time. It checks every block of 64 KB before it keeps it, and confirms each megabyte so
   that the sender is never far ahead.
4. A last message tells the sender that the file has arrived, or that it was removed
   unseen.

`desktop/src/lib/transfers.ts` runs all this, because the window already contains WebRTC.
It starts at the first login and goes on while the chat is locked.

### The wire protocol

Client → relay frames include `Hello` (authenticate: version, username, relay
token, and a stable **device id**), `Ready`, `Send` (the sealed envelope),
`Stored`, and `ReadAck`. Relay → client frames include `Welcome`, `Message`,
`Notify` (a message is waiting), `Delivered`, `Read`, presence updates, and
errors. The protocol is **versioned**; both sides must agree on
`PROTOCOL_VERSION`, so a breaking change requires rebuilding every app.

---

## Multi-device

A single user can be online on more than one device at once (say, laptop and
phone). This is built into the relay and both clients.

- **Fan-out.** When a message arrives for a user, the relay sends it to *all* of
  that user's connected devices, not just one.
- **Self-echo.** A message you send is echoed to your *own* other devices, so your
  history stays in sync everywhere. The echo is recognized (its sender is you),
  decrypted with the peer as the crypto counterpart, and stored as an outgoing
  message - with no notification.
- **Union presence.** Your peer is shown **online** if they are reachable on *any*
  of their devices. Presence is the maximum over their devices
  (`chat-active` > `terminal-open` > `offline`), so closing one device does not
  make you flicker offline on the other. Receipts are broadcast to *all* of the
  sender's devices, keeping ticks in sync across them.

The shared conversation key is derived from the **sorted pair of usernames**, so
every device a user owns derives the *same* key - multi-device needs no new key
exchange.

## Store-and-forward until every device has it

The relay does not drop a message the instant one device receives it. It holds
the message until **every device that should get it has stored it.**

- Each device sends a stable **device id** in its `Hello`. The desktop persists
  this next to its database; mobile persists it in local storage. A user on two
  machines has two distinct ids - exactly what per-device tracking needs.
- The relay remembers, per message, the set of device ids that have confirmed
  storage. A message's **targets** are every *known* device of both users, minus
  the sender's own device.
- A device is "known" once it has connected (sent `Ready`) since the relay
  started. The message is deleted only when all known targets have stored it, so
  a phone that was switched off when the message was sent still receives it when
  it next connects. Every device that stores a message - including a sibling
  receiving a self-echo - sends `Stored`.
- A device that has not been connected for **30 days** is forgotten, so an old phone
  or a removed install does not hold messages back forever. If it does come back, it
  misses what the other devices already stored. The messages of a person whose
  *only* device was away are kept.
- The relay keeps at most 10,000 messages per person and refuses more
  (`queue_full`). The desktop app then says so in the chat, offers its oldest waiting
  message again every 30 seconds, and sends the rest once there is room.

**Example.** Alpha's desktop sends while Beta's desktop is online but both phones
are off. The message is delivered to and stored on Beta's desktop, yet the relay
**keeps** it until Beta's phone and Alpha's phone reconnect, receive it, and store
it too - then it drops the copy.

**Trade-off:** the relay keeps everything in **RAM only**. A relay restart or
redeploy forgets the known-device set and the stored messages. The guarantee is
therefore "every device the *running* relay has seen." In practice, on an
always-on cloud relay where all devices log in periodically, that is every device.
When the relay does restart, clients notice it by the run id in `Welcome` and send
every message the other person has not read once more. Known messages are ignored on
arrival, so nothing is lost or shown twice.

This behavior is covered by the integration tests in
`relay-server/tests/relay_flow.rs`, such as `retains_until_all_devices_store` and
`a_device_that_stays_away_is_forgotten`.

**Read receipts** have no answer of their own. The desktop app sends a ping behind
them and counts them as sent only when that ping is answered. If the connection was
already dead, for example right after the computer woke up, they are sent again after
the reconnect.

---

## Presence and message ticks

| Presence state | Meaning | Tick the sender sees |
| --- | --- | --- |
| `offline` | Not connected to the relay on any device | `✓` (sent) |
| `terminal-open` | App running, chat locked | `✓✓` (delivered) |
| `chat-active` | Inside the chat, in a window that is in use | `✓✓✓` (read) |

Presence works **before** login - the relay connection authenticates with the
relay token, which is separate from the login password. That is why you can see
"the other person's app is open" while your own private keys are still locked.

## Local storage

- **Encrypted database.** Every message is sealed with a database key (derived
  from your password) before it is written to disk, so even the local file is
  unreadable without your password. Each device keeps its own database.
- **Files** are in a folder next to the database, sealed with their own keys, which are
  inside the messages. Deleting the message removes the file. Pictures and videos are
  opened block by block for the window (`tcfile:` addresses) and never written readable;
  only "Open" makes a copy for the other program, which is removed when the app closes.
- **Small UI state** (look, recent emoji, the per-device notification toggle)
  lives outside the database in plain, non-secret storage - no passwords, message
  text, or keys are ever kept there. The notification toggle deliberately lives
  outside the encrypted DB so it can be honored before login, where notifications
  actually fire, and it is never synchronized between devices.

## Key design decisions (and why)

- **Application-layer AES-256-GCM instead of an encrypted-database engine.** It
  keeps the dependency tree pure and reproducible across platforms while giving
  the same guarantee: plaintext never touches disk. Each message is sealed with
  its id bound in, so rows cannot be swapped.
- **Static, pre-shared X25519 identities.** Both public keys are pinned in both
  users' configs by the developer, so key agreement is mutually authenticated
  with no trust-on-first-use window and no server-mediated exchange to attack.
- **Relay tokens separate from login passwords.** Presence must work before login
  while private keys stay password-encrypted, so a per-user random relay token
  (the relay stores only its SHA-256 digest) authenticates transport without
  granting any ability to decrypt.
- **Store-first messaging.** Outgoing messages hit the local encrypted DB before
  they are sent, so they survive crashes and network loss and are re-sent on
  reconnect.
- **The UI never yields to the network.** A dropped relay connection only
  flips the peer to offline and triggers automatic reconnect; it never forces the
  UI out of the chat.

For the encryption specifics see [security.md](security.md); for what the relay
can and cannot see see [relay-server.md](relay-server.md).
