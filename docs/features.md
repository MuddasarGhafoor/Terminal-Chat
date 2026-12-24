# Features

Everything TerminalChat does, from the point of view of the two people using it.
This is a **concepts** document - no commands. Unless a section says "desktop
only", it works on **both** clients (desktop and mobile), which share accounts,
encryption, and the relay. The secret reveal gesture is **Ctrl + Shift + Space
×3** on desktop and a **two-finger swipe down** on mobile.

## Disguise & terminal mode

- **Realistic Linux boot animation.** When the app opens (or when you return to
  the terminal), it plays a slowed, realistic boot sequence: status lines appear
  one by one, and install/download/update steps show a progress bar counting from
  0% to 100% before moving on.
- **Endless idle console.** After booting, it streams believable, non-repeating
  console activity forever, so it always looks like a working machine.
- **You can type in it.** The first key stops the activity, and simple commands
  such as `ls`, `cat` and `help` get an answer. They only pretend: nothing on your
  computer is read or changed. Left alone, the activity starts again.
- **Secret entry.** The reveal gesture opens the login. There is no on-screen hint
  - the disguise stays clean. The same gesture from chat returns to the terminal
  **instantly**, with no confirmation or delay; the session keeps running
  underneath, so nothing is missed. Unsent text is kept.
- **Neutral wording.** The window title, tray icon and notification texts say
  nothing about chatting.
- **Auto-lock.** The desktop returns to the terminal after 5 minutes without use
  (adjustable, or off). The phone does so after more than a minute away from the
  app.
- **Panic key (desktop only).** One key press hides the window at once, also while
  another program is in front. It is F9 at first; choose another key, or none, in
  Settings.
- **Tray and startup (desktop only).** Closing the window keeps the app running in
  the tray; the secret keys bring it back. It can also start with Windows, hidden.
  Only one copy runs at a time.

## Authentication

- **Two permanent users.** Exactly two accounts, with no sign-up or profiles. They
  come baked into the installer, or from the setup screen below.
- **First-time setup (desktop only).** An app without an account asks for one. One
  person creates both accounts and gets two files: a setup file the other person
  opens in their app, and the configuration for the relay.
- **Sign in each launch.** An install belongs to one person, so the login only asks
  for the password. It is verified with Argon2id and unlocks your keys and your
  local database.
- **Instant open.** A successful login goes straight to chat - no post-login
  loading animation. A wrong password returns a generic "Authentication failed"
  after a short delay.
- **Longer waits.** After five wrong passwords in a row the login is closed for 30
  seconds, then for 1, 5 and 15 minutes. Starting the app again does not help.
- **Change your password** in Settings. It counts for that device only: your other
  devices keep their password until you change it there too.

## Messaging

- **Two-person private chat**, WhatsApp-style, **end-to-end encrypted** on every
  message (see [security.md](security.md)).
- **Replies.** Answer any message; the reply shows a quoted preview, and tapping
  the quote jumps to and highlights the original. Only a lightweight reference is
  stored - the original is never duplicated.
- **Edit, copy, delete.** Your own messages can be edited (marked "edited") or
  deleted for everyone; any message can be deleted just for you. On desktop,
  right-click a message; on the phone, press and hold it. Copy is desktop only.
- **Reactions.** Answer a message with an emoji. Each person has one reaction per
  message, and choosing it again takes it back.
- **Pin and star.** A pinned message stays above the chat for both of you. A star is
  only for you, on that device; the star in the top bar lists your starred messages.
- **Typing.** You see when the other person is writing, while both have the chat
  open.
- **Delivery ticks:** `✓` sent, `✓✓` delivered, `✓✓✓` read.
  "Read" means the chat is open in a window that is in use, not minimized or in
  the background.
- **Day separators** (Today / Yesterday / date) between messages.
- **Crash-safe sending.** Messages are saved locally the moment you send, then
  delivered when possible - so nothing is lost if the app closes or the network
  drops.
- **Offline delivery.** A message sent while the other person is offline is held
  by the relay and delivered when they come back online. If the relay restarts in
  between, the app sends everything unread again.
- **Long chats stay fast (desktop only).** Only the newest messages are loaded;
  older ones appear as you scroll up. Search covers the whole history.

## Multi-device

- **Use your laptop and phone at the same time.** Each person can be signed in on
  more than one device simultaneously.
- **Everything stays in sync.** A message you send from one of your devices also
  appears on your other devices, and an incoming message arrives on all of them.
- **Online if reachable anywhere.** The other person shows **Online** if they are
  connected on *any* device, and only **Offline** once their last device drops -
  no flicker when they switch devices.
- **Delivered when every device has it.** The relay keeps a message until *all* of
  the recipient's known devices have received and stored it. If a phone is off
  when a message is sent, it still gets the message the next time it connects.

## Message display

- **Clickable links.** Web addresses become safe links that open in your browser
  without breaking the layout.
- **Big emoji.** An emoji-only message is enlarged (biggest for a single emoji);
  mixed text + emoji stays normal size.
- **Formatting.** `*bold*`, `_italic_`, `` `code` `` and blocks between lines of
  three backticks. The composer has buttons for them, and on desktop Ctrl+B, Ctrl+I
  and Ctrl+E.
- **"New messages" line.** Opening the chat starts at the first message you have not
  seen. When you scroll up, a button leads back down and counts what came in.
- **Compact messages.** The time sits beside short messages, so more of them fit.
- **Search highlighting.** Matches are highlighted inside the bubbles.

## Top bar

- **Peer identity on the left** - the other user's name with their live presence
  (Online / Offline / last seen / typing) beneath it. No avatar.
- **Icon-only actions on the right** with tooltips: Search, Starred messages,
  Notifications, Settings, Return to terminal.
- **In-bar search.** Search opens a compact box right inside the top bar and
  filters/highlights history instantly.

## Notifications

- **Content-free alerts.** An incoming message shows a terminal-style notification
  (e.g. "Secure packet received") - never a name or the message text - whenever
  you are not looking at the chat, preserving the disguise. Tapping it opens only
  the terminal; you must still do the gesture and log in.
- **Per-device toggle.** A **Bell / BellOff** icon turns notifications on or off
  **for this device only**. It is not synchronized - you can have them on for your
  laptop and off for your phone. Messages still sync; only the alerts are muted.

## Composer (typing area)

- **Auto-growing text box** that scrolls without a visible scrollbar.
- **Send** with Enter (Shift+Enter for a new line), paper-plane icon.
- **Full offline emoji picker** - all emoji, search, skin tones, and frequently
  used, with no network.

## Appearance

- **Three themes**: light, dark, and a terminal theme that shows the chat as lines
  of a console.
- **Accent colour and text size** of your choice. Everything is remembered per
  device.
- **Small animations** for new messages and dialogs, left out when Windows is set to
  show none.
- **Custom themed scrollbars** in the terminal and chat; on mobile the indicator
  fades in while scrolling and out when idle.

## Privacy & storage

- **Encrypted local database** - even your own on-disk copy is unreadable without
  your password.
- **Encrypted backup (desktop only).** Save the whole chat to one encrypted file and
  restore it later, also on a new computer. Your password opens it.
- **Password-confirmed delete**, in Settings, that only removes *your* local history; the other
  person's copy is untouched.
- **No cloud, no analytics, no third-party accounts.** The relay only ever sees
  ciphertext.

## Reliability

- **Automatic reconnect** to the relay; a dropped connection shows "Connecting…"
  and recovers on its own without leaving the chat. A connection that died without
  an error is noticed within a minute.

## Deliberate non-features

Registration, profiles, groups, channels, contacts, voice, video, file/image
attachments, stickers, and stories are **intentionally absent by design** and will
not be added. TerminalChat is a private line between exactly two people.
