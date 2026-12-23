# Features

Everything TerminalChat does, from the point of view of the two people using it.
This is a **concepts** document — no commands. Everything below works on **both**
clients (desktop and mobile), which share accounts, encryption, and the relay. The
only intentional difference is the secret reveal gesture: **Ctrl + Shift + Space
×3** on desktop, a **two-finger swipe down** on mobile.

## Disguise & terminal mode

- **Realistic Linux boot animation.** When the app opens (or when you return to
  the terminal), it plays a slowed, realistic boot sequence: status lines appear
  one by one, and install/download/update steps show a progress bar counting from
  0% to 100% before moving on.
- **Endless idle console.** After booting, it streams believable, non-repeating
  console activity forever, so it always looks like a working machine.
- **Secret entry.** The reveal gesture opens the login. There is no on-screen hint
  — the disguise stays clean. The same gesture from chat returns to the terminal
  **instantly**, with no confirmation or delay; the session keeps running
  underneath, so nothing is missed.

## Authentication

- **Two permanent users.** Exactly two pre-provisioned accounts. There is **no
  sign-up, profile, or setup screen** — every launch shows the same login.
- **Sign in each launch.** Username + password, verified with Argon2id, which
  unlocks your keys and your local database.
- **Instant open.** A successful login goes straight to chat — no post-login
  loading animation. A wrong username or password returns the same generic
  "Authentication failed" after a short delay.

## Messaging

- **Two-person private chat**, WhatsApp-style, **end-to-end encrypted** on every
  message (see [security.md](security.md)).
- **Replies.** Answer any message; the reply shows a quoted preview, and tapping
  the quote jumps to and highlights the original. Only a lightweight reference is
  stored — the original is never duplicated.
- **Delivery ticks:** `✓` sent, `✓✓` delivered, `✓✓✓` read.
- **Day separators** (Today / Yesterday / date) between messages.
- **Crash-safe sending.** Messages are saved locally the moment you send, then
  delivered when possible — so nothing is lost if the app closes or the network
  drops.
- **Offline delivery.** A message sent while the other person is offline is held
  by the relay and delivered when they come back online.

## Multi-device

- **Use your laptop and phone at the same time.** Each person can be signed in on
  more than one device simultaneously.
- **Everything stays in sync.** A message you send from one of your devices also
  appears on your other devices, and an incoming message arrives on all of them.
- **Online if reachable anywhere.** The other person shows **Online** if they are
  connected on *any* device, and only **Offline** once their last device drops —
  no flicker when they switch devices.
- **Delivered when every device has it.** The relay keeps a message until *all* of
  the recipient's known devices have received and stored it. If a phone is off
  when a message is sent, it still gets the message the next time it connects.

## Message display

- **Clickable links.** Web addresses become safe links that open in your browser
  without breaking the layout.
- **Big emoji.** An emoji-only message is enlarged (biggest for a single emoji);
  mixed text + emoji stays normal size.
- **Search highlighting.** Matches are highlighted inside the bubbles.

## Top bar

- **Peer identity on the left** — the other user's name with their live presence
  (Online / Offline / last seen) beneath it. No avatar.
- **Icon-only actions on the right** with tooltips: Search, Notifications, Theme,
  Delete chat, Return to terminal.
- **In-bar search.** Search opens a compact box right inside the top bar and
  filters/highlights history instantly.

## Notifications

- **Content-free alerts.** An incoming message shows a terminal-style notification
  (e.g. "Secure packet received") — never a name or the message text — whenever
  you are not looking at the chat, preserving the disguise. Tapping it opens only
  the terminal; you must still do the gesture and log in.
- **Per-device toggle.** A **Bell / BellOff** icon turns notifications on or off
  **for this device only**. It is not synchronized — you can have them on for your
  laptop and off for your phone. Messages still sync; only the alerts are muted.

## Composer (typing area)

- **Auto-growing text box** that scrolls without a visible scrollbar.
- **Send** with Enter (Shift+Enter for a new line), paper-plane icon.
- **Full offline emoji picker** — all emoji, search, skin tones, and frequently
  used, with no network.

## Appearance

- **Light and dark themes**, remembered between sessions, matched across desktop
  and mobile.
- **Custom themed scrollbars** in the terminal and chat; on mobile the indicator
  fades in while scrolling and out when idle.

## Privacy & storage

- **Encrypted local database** — even your own on-disk copy is unreadable without
  your password.
- **Password-confirmed delete** that only removes *your* local history; the other
  person's copy is untouched.
- **No cloud, no analytics, no third-party accounts.** The relay only ever sees
  ciphertext.

## Reliability

- **Automatic reconnect** to the relay; a dropped connection just shows the peer
  as Offline and recovers on its own without leaving the chat.

## Deliberate non-features

Registration, profiles, groups, channels, contacts, voice, video, file/image
attachments, stickers, and stories are **intentionally absent by design** and will
not be added. TerminalChat is a private line between exactly two people.
