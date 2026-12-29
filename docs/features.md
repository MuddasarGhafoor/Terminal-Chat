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
- **Hidden from screenshots (desktop only).** A switch in Settings keeps the window out
  of screenshots, recordings and screen sharing; you still see it yourself. It is off
  at first.
- **Busy terminal (desktop only).** A switch in Settings hides the app behind made-up
  system messages that never end, when it starts and whenever it is locked. Ctrl+C ends
  them and shows the start screen; other keys do nothing. After a minute and a half
  without a key they come back. It is off at first.
- **Tray and startup (desktop only).** Closing the window keeps the app running in
  the tray; a click on its icon brings it back. It can also start with Windows, hidden.
  Only one copy runs at a time.

## Authentication

- **Two permanent users.** Exactly two accounts, with no sign-up or profiles. They
  come baked into the installer, or from the first-time setup below.
- **First-time setup (desktop only).** An app without an account makes one after the
  command `setup`, which asks one question per line and checks every answer at once. One
  person creates both accounts and gets two files: a setup file for the other person, and
  the configuration for the relay. The other person also enters `setup` and types the path
  of their file, or drops it on the window. Ctrl+C stops the setup.
- **Sign in each launch.** An install belongs to one person, so the app only asks
  for the password, which shows as stars; on desktop, the eye at the end of the line shows
  what you typed. It is verified with Argon2id and unlocks your keys and your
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
  message box. On desktop every line starts with `● 05:44 AM|alpha\`. On the phone
  it starts with `Users\alpha\` or with `11:27 alpha> `, as you choose in Settings.
- **The dot (desktop only)** says how far your message has come: grey for sent, yellow for
  delivered, blue for read, and a ring while it is being sent. A message you received
  always has a blue one.
- **Columns (desktop only).** Dot, time and name are always at the same place, the texts of
  both people start at the same point, and a long one goes on under itself. The icons for
  edited, pinned and starred have a column of their own at the right edge. When you point at
  a message, the words reply, react and more show up beside them. A reply, an edit
  and the notices of the app begin where the texts begin.
- **Time and dot on the right (desktop only).** Settings move one or both to the right edge.
  With both there the line starts with `alpha\`. The icons and buttons are left of them.
- **Reactions are a word (desktop only).** Below the message it says `[reacted]`. Point at it
  to see the emoji and whose it is, or click it to take yours back. The word react opens the
  quick reactions right there, and + all emoji.
- **Two colours.** Your own name has the accent colour, the other one a colour that is
  easy to tell apart from it.
- **Enter sends.** On desktop Shift+Enter starts a new line and Esc cancels a reply
  or an edit.
- **Bubbles instead.** The dark and light views show chat bubbles with a message box
  and buttons. Everything works the same in all views.

## Commands

A line that starts with a slash is an order to the app and is never sent. Commands do
the same as the buttons. On desktop they work in every view and Tab finishes them, on
the phone they work in the terminal view. A text that starts with a command is sent by
typing `//` first.

| Command | What it does |
| --- | --- |
| `/reply`, `/react EMOJI`, `/edit`, `/delete` | Answer or react to the last message, change or delete your own last one |
| `/copy`, `/pin`, `/star` | Copy (desktop only), pin or star the last message |
| `/search TEXT`, `/starred` | Find messages, or show the starred ones |
| `/emoji` | Pick an emoji |
| `/file`, `/location` | Send files, or where you are (desktop only) |
| `/alerts on` or `off` | Notifications |
| `/view terminal`, `dark` or `light` | Change the view |
| `/settings`, `/lock` | Open the settings, or lock the chat |
| `/help`, `/clear` | Show all commands, or hide them again |

Any other message has the same actions in its menu: right-click it, or press and hold
it on the phone.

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
  only for you, on that device. The starred messages are listed in Settings, by
  `/starred`, and by the star in the top bar of the dark and light views.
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

## Files, pictures, videos and location

Desktop only for now.

- **Send anything up to 2 GB.** Use the paperclip or `/file`, drop files on the chat, or
  paste them. The app asks before it sends.
- **Directly from app to app.** A file never goes through the relay, so it costs nothing
  there. It moves while both apps are running and were unlocked once, also when the chat
  is locked again or the window is closed to the tray.
- **Waits for the other person.** Until then the message says so, and the file goes out by
  itself later. The app keeps its own copy, so you can move or delete the original.
- **Goes on where it stopped** after a lost connection or a closed app. Both people can
  pause a file, and the sender can cancel it until it has arrived.
- **Small ones arrive by themselves**, up to 20 MB. Bigger ones wait for a click on
  Download.
- **In the dark and light views** pictures and videos show in the chat, sound has a
  player, and everything else is a card with Open and Save as.
- **In the terminal view** a file is one line of text. Clicking it shows the picture or the
  player, or the choice to open or save it.
- **Programs and scripts** can be saved, but are never opened from the chat.
- **Location.** `/location` finds out where the computer is, shows how exact that is and
  asks before it sends. It is a normal message with a link to a map, so it also reaches
  someone who is offline.
- If the networks of both people do not allow a direct connection, the file waits and the
  app keeps trying.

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
- **Code blocks (desktop only).** A block keeps its indentation, scrolls long lines
  sideways and has a button that copies only the code. It is only as wide as its code, and
  the scrollbar is below it. The opening line can name the
  language, such as ` ```js `. Keywords, strings, numbers and comments have colours. While
  you type a block, Enter starts a new line with the same indentation, Tab moves the text
  in, and Ctrl+Enter sends; after the closing backticks Enter sends too.
- **Long messages (desktop only).** A text or a block of code of 16 lines or more shows its
  first 12, and a button shows the rest and hides it again. While you search, everything
  that was found is shown whole.
- **"New messages" line.** Opening the chat starts at the first message you have not
  seen. When you scroll up, a button leads back down and counts what came in.
- **Compact messages.** The time sits beside short messages, so more of them fit.
- **Search highlighting.** Matches are highlighted inside the messages.

## Top bar

- **Peer identity on the left** - the other user's name with their live presence
  (Online / Offline / last seen / typing). No avatar.
- **Actions on the right**: Search, Starred messages, Notifications, View (on the
  phone only in the terminal view), Settings, Lock. The terminal view shows words instead
  of icons, and on desktop only search, settings and lock; the rest is in Settings.
- **In-bar search.** Search opens a compact box right inside the top bar. The phone
  shows only the matching messages. The desktop stays in the chat, counts the matches
  ("1 of 5") and goes from one to the next: Enter to an older one, Shift+Enter to a
  newer one.

## Notifications

- **Content-free alerts.** An incoming message shows "New message" - never a name or
  the text - whenever you are not looking at the chat. A click or tap opens the app,
  which still asks for the password when it is locked.
- **Number on the icon (desktop only).** The icon on the taskbar shows how many messages
  are new, and the one in the tray gets a red dot. Opening the chat clears both. Before
  the login the number is not known, so the mark is empty.
- **Per-device toggle.** Settings or the top bar turn notifications on or off
  **for this device only**. It is not synchronized - you can have them on for your
  laptop and off for your phone. Messages still sync; only the alerts are muted.

## Message box (dark and light views)

- **Auto-growing text box** that scrolls without a visible scrollbar.
- **Send** with Enter (Shift+Enter for a new line), paper-plane icon.
- **Full offline emoji picker** - all emoji, search, skin tones, and frequently
  used, with no network.

## Appearance

- **Settings are a page (desktop only)** over the whole window: the sections on the left,
  and what belongs together in a box of its own. Escape goes back to the chat.
- **Three views**: terminal (at first), and chat bubbles in dark or light.
- **Accent colour and text size** of your choice. Everything is remembered per
  device.
- **Settings for each view (desktop only).** The terminal view and the bubble views keep
  their own: what is shown with the messages, clock, colour and text size. So the time can
  be hidden in one and shown in the other. Dark and light share theirs.
- **12-hour or 24-hour clock (desktop only)**, for every time the app shows.
- **Less beside the messages (desktop only).** The time, the ticks, the reactions, and the
  marks for edited, pinned and starred can be hidden, all or one by one.
- **Dots instead of ticks (desktop only)**, for the dark and light views: one dot in three
  colours, as in the terminal view.
- **Small animations** for new messages and dialogs, left out when Windows is set to
  show none.
- **Custom themed scrollbars**; on mobile the indicator
  fades in while scrolling and out when idle.

## Privacy & storage

- **Encrypted local database** - even your own on-disk copy is unreadable without
  your password.
- **Encrypted backup (desktop only).** Save the whole chat to one encrypted file and
  restore it later, also on a new computer. Your password opens it. Files are not part of
  it, only their names.
- **Automatic backup (desktop only).** Every night at 12, and when the app or the
  computer is shut down, the chat is saved to the same kind of file. The last 7 days are
  kept, one file for each. That needs a login since the app was started; a locked chat is
  fine. Settings can turn it off.
- **Password-confirmed delete**, in Settings, that only removes *your* local history and its
  automatic backups; the other person's copy and backups you saved yourself are untouched.
- **Log file (desktop only).** Technical events and errors are written to a small file on
  your computer, to find out what went wrong. Messages and passwords never are.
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

Registration, profiles, groups, channels, contacts, voice and video calls, stickers,
and stories are **intentionally absent by design** and will not be added. TerminalChat is a private line between exactly two people.
