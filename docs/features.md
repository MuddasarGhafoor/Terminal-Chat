# Features

Everything TerminalChat does, from the point of view of the two people using it.
This is a **concepts** document - no commands. Unless a section says "desktop
only", it works on **both** clients (desktop and mobile), which share accounts,
encryption, and the relay.

## Start screen & lock

- **Opens like a console.** The app shows its name and version, a few start lines and
  a prompt such as `C:\Users\alpha>`, and stays like that until you enter a command.
- **Commands.** `chat` opens the chat and `settings` the settings, after asking for
  your password. `help`, `version`, `clear` and `exit` do what they say. On desktop
  Tab finishes a word and the arrow keys bring back earlier commands.
- **Locking** goes back to the start screen **instantly**; the session keeps running
  underneath, so nothing is missed. Unsent text is kept.
- **Auto-lock.** The desktop locks the chat after 5 minutes without use
  (adjustable, or off). The phone does so after more than a minute away from the
  app.
- **Panic key (desktop only).** One key press locks the chat at once, also while
  another program is in front. The window stays open. It is F9 at first; choose another key, or none, in
  Settings.
- **Locks with Windows (desktop only).** Locking the computer, with Win+L or because
  it was left alone, locks the chat too. Settings can turn this off.
- **Tray and startup (desktop only).** Closing the window keeps the app running in
  the tray; a click on its icon brings it back. It can also start with Windows, hidden.
  Only one copy runs at a time.

## Authentication

- **Two permanent users.** Exactly two accounts, with no sign-up or profiles. They
  come baked into the installer, or from the setup screen below.
- **First-time setup (desktop only).** An app without an account makes one after the
  command `setup`. One
  person creates both accounts and gets two files: a setup file the other person
  opens in their app, and the configuration for the relay.
- **Sign in each launch.** An install belongs to one person, so the app only asks
  for the password, which shows as stars. It is verified with Argon2id and unlocks your keys and your
  local database.
- **Instant open.** The right password goes straight to the chat - no loading
  animation. A wrong one returns a generic "Authentication failed" after a short
  delay, and the app asks again.
- **Longer waits.** After five wrong passwords in a row the login is closed for 30
  seconds, then for 1, 5 and 15 minutes. Starting the app again does not help.
- **Change your password** in Settings. It counts for that device only: your other
  devices keep their password until you change it there too.

## Terminal view

- **Messages are lines**, and you type the next one right below them; there is no
  message box. A line starts with `Users\alpha\`, with the date and time
  (`12/24/2026|11:27:40\alpha\`), or with `11:27 alpha> `, as you choose in Settings.
- **Enter sends.** On desktop Shift+Enter starts a new line and Esc cancels a reply
  or an edit.
- **Commands** start with a slash. A text that starts with a command is sent by typing
  `//` first.

| Command | What it does |
| --- | --- |
| `/reply`, `/react EMOJI`, `/edit`, `/delete` | Answer or react to the last message, change or delete your own last one |
| `/copy`, `/pin`, `/star` | Copy (desktop only), pin or star the last message |
| `/search TEXT`, `/starred` | Find messages, or show the starred ones |
| `/emoji` | Pick an emoji |
| `/alerts on` or `off` | Notifications |
| `/view terminal`, `dark` or `light` | Change the view |
| `/settings`, `/lock` | Open the settings, or lock the chat |
| `/help`, `/clear` | Show all commands, or hide them again |

- **Any other message** has the same actions in its menu: right-click it, or press and
  hold it on the phone.
- **Bubbles instead.** The dark and light views show chat bubbles with a message box
  and buttons. Everything works the same in all views.

## Messaging

- **Two-person private chat**, **end-to-end encrypted** on every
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
  when a message is sent, it still gets the message the next time it connects. A
  device that stays away for more than 30 days is no longer waited for.

## Message display

- **Clickable links.** Web addresses become safe links that open in your browser
  without breaking the layout.
- **Big emoji.** An emoji-only message is enlarged (biggest for a single emoji);
  mixed text + emoji stays normal size.
- **Formatting.** `*bold*`, `_italic_`, `` `code` `` and blocks between lines of
  three backticks. The message box has buttons for them, and on desktop Ctrl+B,
  Ctrl+I and Ctrl+E work in every view.
- **"New messages" line.** Opening the chat starts at the first message you have not
  seen. When you scroll up, a button leads back down and counts what came in.
- **Compact messages.** The time sits beside short messages, so more of them fit.
- **Search highlighting.** Matches are highlighted inside the bubbles.

## Top bar

- **Peer identity on the left** - the other user's name with their live presence
  (Online / Offline / last seen / typing). No avatar.
- **Actions on the right**: Search, Starred messages, Notifications, View (on the
  phone only in the terminal view), Settings, Lock. The terminal view shows them as
  words, the other views as icons.
- **In-bar search.** Search opens a compact box right inside the top bar and
  filters/highlights history instantly.

## Notifications

- **Content-free alerts.** An incoming message shows "New message" - never a name or
  the text - whenever you are not looking at the chat. A click or tap opens the app,
  which still asks for the password when it is locked.
- **Per-device toggle.** The top bar turns notifications on or off
  **for this device only**. It is not synchronized - you can have them on for your
  laptop and off for your phone. Messages still sync; only the alerts are muted.

## Message box (dark and light views)

- **Auto-growing text box** that scrolls without a visible scrollbar.
- **Send** with Enter (Shift+Enter for a new line), paper-plane icon.
- **Full offline emoji picker** - all emoji, search, skin tones, and frequently
  used, with no network.

## Appearance

- **Three views**: terminal (at first), and chat bubbles in dark or light.
- **Accent colour and text size** of your choice. Everything is remembered per
  device.
- **Small animations** for new messages and dialogs, left out when Windows is set to
  show none.
- **Custom themed scrollbars**; on mobile the indicator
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
- **A full relay is no dead end (desktop only).** If the relay has no room for more
  messages, a line in the chat says how many are waiting. They are sent
  automatically as soon as there is room.

## Deliberate non-features

Registration, profiles, groups, channels, contacts, voice, video, file/image
attachments, stickers, and stories are **intentionally absent by design** and will
not be added. TerminalChat is a private line between exactly two people.
