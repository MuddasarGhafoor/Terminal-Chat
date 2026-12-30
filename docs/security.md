# Security

How TerminalChat protects your messages and your password, in plain language. This
is a **concepts** document - no commands. The exact algorithms live in the code
comments (`desktop/src-tauri/src/crypto.rs` and the matching `mobile/src/core/
crypto.ts`), which are byte-for-byte compatible so a message sealed on one client
opens on the other.

## The three protections at a glance

1. **End-to-end encryption** - only the two people can read messages.
2. **Password hashing** - your password is never stored as plain text.
3. **Encrypted local storage** - even the copy on your own disk is scrambled.

## 1. End-to-end encryption (messages in transit)

- Each **user** (not each device) has a permanent **X25519 key pair**: a public
  key everyone can know, and a private key kept secret. The two public keys are
  shared **in advance** inside the config, so the two users already trust each
  other - there is no risk of trusting a stranger on first contact.
- When you log in, the app combines your private key and the other person's public
  key to compute **one shared conversation key** (X25519 key agreement, then
  HKDF-SHA256). Both sides independently compute the *same* key without ever
  sending it anywhere. It proves that a message comes from one of the two people.
- On top of that every **device** makes a **new key pair each day** and announces the public
  half to the devices of both people. Every message is sealed with **AES-256-GCM** under a
  random key of its own, and that key is wrapped once for every device that should read it.
  Wrapping needs both: the device's key of the day and the conversation key.
- Replaced private keys are **deleted after 7 days**. From then on nobody can open what was
  recorded on its way, not even with the permanent keys of both people.
- A device that finds no key for itself, because it is new or was away for long, asks for the
  message again. Extra data (sender, recipient, message id, time) is bound into the seal,
  so a sealed message cannot be replayed in a different context or swapped for
  another.
- The **relay only ever sees the sealed version** - it has no keys and cannot read
  anything.

### Files

- Every file has its **own random key**, which only travels inside the encrypted message.
  The file is sealed with it (AES-256-GCM, in numbered blocks) before it leaves, so
  blocks cannot be read, changed or swapped on the way. The direct connection is encrypted
  once more by WebRTC.
- The texts that set up the connection are sealed with the conversation key, so nobody else
  can answer them, not even the relay.
- A direct connection has one consequence: **both computers learn each other's internet
  address**, as with a call in most messengers. The STUN servers of Cloudflare and Google
  see the address of an app too, but nothing about the chat or the file.
- A **live location** goes over the same direct connection, from phone to phone. Only the newest
  position is kept, in memory. The message in the chat only says that it is shared and until
  when. The map pictures come from OpenStreetMap, so its server sees which area is looked at,
  and from which internet address, but not who is there.
- A file from the other person is marked as coming from the internet, so Windows treats it
  with the same care as a download. Programs and scripts are not opened from the chat.

## 2. Password hashing

Your password is never stored directly. It is turned into a **hash** - a one-way
scramble that cannot be reversed - using **Argon2id** (a strong, slow,
memory-hard method: 64 MiB, 3 passes). There is one permanent hash per user,
created during provisioning by the keytool and stored in that user's config.

The same password also derives (via Argon2id with separate salts) the key that
unlocks your private key and the key that encrypts your local database. Every
login is verified by the app's core, which is what unlocks those - the UI never
stores or checks the password itself.

**Wrong passwords** cost time: after five in a row the login is closed for 30
seconds, then for 1, 5 and 15 minutes. The count survives a restart. It stops
someone who tries at your device; someone who copied the files is held back only by
Argon2id and the strength of your password.

**A PIN** is far too short to protect anything alone, so it never replaces the encryption:

- On the desktop it only opens a chat that was locked. After every start of the app the
  password is needed once. The PIN is stored sealed with the key of the database.
- On the phone it also works after a start. The keys that the password would give are sealed
  with a random key, which is kept in Android's secure storage and sealed with the PIN. A
  copy of the storage is useless without this phone. The **fingerprint** works the same way.
- After five wrong PINs only the password opens the chat.

**A new password**, set in Settings, encrypts your private key and all stored
messages again with new keys. It counts for that device only. The key pair stays the
same, so nothing changes for the other person. An app that was built with its
configuration inside (`build:all`) still contains the files for the old password, and
so does an old setup file: delete installers and setup files you no longer need.

## 3. Encrypted local storage

- **Messages on disk:** before any message is written to the local database, it is
  encrypted **again** with a **database key** derived from your password. So the
  database file is unreadable without your password. Each device keeps its own
  encrypted database.
- **Files on disk** stay sealed as they were sent; their keys are in the messages, so they
  are unreadable without your password too. "Open" makes a readable copy for the program
  that shows it, and "Save as" one where you want it. The first is removed when the app
  closes, the second is yours to look after.
- **Your private key on disk:** stored in `identity.json` **encrypted with your
  password** (AES-256-GCM). Useless to anyone who copies the file.
- **Small UI state** (look, recent emoji, the switches in Settings) is the only
  readable thing stored outside the encrypted database - and it holds no password, message
  text, or keys.

## What the relay can and cannot see

| The relay **can** see | The relay **cannot** see |
| --- | --- |
| That two users are connected, and on how many devices | Your password |
| That someone is typing | Reactions, pins and stars |
| Who is online / last seen | Your private key |
| Encrypted message blobs, ids, timestamps | The actual message text |
| Which user (and device) a blob is addressed to | Anything decrypted |
| That two apps are setting up a direct connection | Files, their names and sizes |

The relay authenticates apps with a per-user **token**, but it only ever stores
the token's **SHA-256 digest**, not the token itself - so even a full compromise
of the relay host does not reveal a usable token or any message content. The relay
also keeps everything in **RAM only**; a restart wipes all queued blobs.

## Link safety

When a message contains a web address, the shared message logic turns it into a
link carefully: only `http(s)`/`www.` addresses become links (never `javascript:`
or other schemes), every link is forced absolute, and links open in
the normal browser, never inside the app.

## Replies

A reply carries only the **id** of the message it answers, embedded inside the
normal content and sealed with the same AES-256-GCM encryption. The relay still
sees only ciphertext - the reply reference never leaves your device in the clear.

## Edits, deletions, reactions and pins

Each of these is a normal encrypted message whose content is an instruction, so the
relay cannot tell it from text. An app accepts an edit or a deletion only from the
person who wrote the original message. A star never leaves your device.

## Setup and backup files

- The **setup file** for the other person holds their relay token in readable form
  and their private key encrypted with their password. Send it privately, tell them
  the password separately, and delete the file afterwards.
- A **backup** is encrypted with AES-256-GCM under a key made from your password
  (Argon2id, with a new salt for every file). It shows nothing without the password,
  not even the usernames.
- An **automatic backup** uses the key of the local database, which is also made from your
  password, so the password is not kept anywhere. The file name contains your username.
  A message that was deleted stays in the backups of the days before for up to a week.
- An **exported chat** is a readable text with readable files. It is meant for other programs
  and people, so anyone who gets the folder can read it. The app asks for your password
  before it writes one.

## Demo and updates

- The **demo** has no keys and no connection. It stands in for the whole backend while it is
  open, so nothing of it is stored or sent, and it needs no password because it shows
  nothing of your chat.
- **Looking for updates** is the only time an app talks to GitHub, and only when you press the
  button. GitHub sees your internet address, as with any web page, but nothing about you or the
  chat. The app never downloads or installs anything by itself.
- The **apps on the release page** have no account inside. An app from `pnpm build:all` has one,
  so give it only to the person it was made for.
- Android accepts an update only with the same **signature** as the installed app. Whoever has
  `mobile/signing-key.json` can make one, so keep that file as safe as a password.

## Good habits

- Use a strong, unique password. There is **no password recovery** by design - the
  password is what unlocks all the encryption.
- Keep `identity.json` and the relay token private; distribute config out of band.
- Always use `wss://` (encrypted WebSocket) for a real, internet-facing relay.
  Plain `ws://` is for localhost/development only.

## Honest limitations

- This is a two-person tool with **manually shared keys**. It is not a
  general-purpose secure messenger and has **not** had a formal security audit.
- Old messages on their way are safe after 7 days, not at once: whoever steals the keys out of
  an unlocked device can open what was recorded in the last week, and what is stored on that
  device. The very first messages, before both apps have been online together, are sealed
  with the conversation key alone.
- The Argon2id password check and the encrypted key/database are what actually
  protect your data at rest; an unlocked, logged-in session on an unattended device
  is readable until the auto-lock locks it. On Windows, locking the computer locks
  the chat too, and the phone locks it after a minute away from the app.
- A photo you take in the app or send from the phone keeps what the camera wrote into it, which
  can be the place where it was taken.
- The phone app keeps a connection open in the background, so your internet provider can see
  that the phone talks to the relay, as with any messenger.
