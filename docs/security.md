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
  sending it anywhere. The key is derived from the **sorted pair of usernames**, so
  every device a user owns derives the identical key - which is what lets a person
  read the conversation on both their laptop and their phone.
- Every message is sealed with **AES-256-GCM** using that key and a fresh random
  nonce. Extra data (sender, recipient, message id, time) is bound into the seal,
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
- **Small UI state** (look, recent emoji, the notification toggle) is the only
  thing stored outside the encrypted database - and it holds no password, message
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

## Good habits

- Use a strong, unique password. There is **no password recovery** by design - the
  password is what unlocks all the encryption.
- Keep `identity.json` and the relay token private; distribute config out of band.
- Always use `wss://` (encrypted WebSocket) for a real, internet-facing relay.
  Plain `ws://` is for localhost/development only.

## Honest limitations

- This is a two-person tool with **manually shared keys**. It is not a
  general-purpose secure messenger and has **not** had a formal security audit.
- There is no forward secrecy: the conversation key is static (derived once from
  the two identities). Compromise of a private key exposes past messages that were
  captured. This is a deliberate simplicity trade-off for a two-person tool.
- The Argon2id password check and the encrypted key/database are what actually
  protect your data at rest; an unlocked, logged-in session on an unattended device
  is readable until the auto-lock locks it. On Windows, locking the computer locks
  the chat too.
