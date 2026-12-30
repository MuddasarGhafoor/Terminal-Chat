# Features

Everything TerminalChat does, from the point of view of the two people using it.
This is a **concepts** document - no commands. Unless something says "desktop
only" or "phone only", it works on **both** clients (desktop and mobile), which share
accounts, encryption, and the relay.

## Start screen & lock

- **Opens like a console.** The app shows its name and version, a few start lines and
  a prompt such as `C:\Users\alpha>`, and stays like that until you enter a command.
- **Commands.** `chat` opens the chat and `settings` the settings, after asking for
  your password, PIN or fingerprint. `help`, `version`, `clear` and `exit` do what they say. On desktop
  Tab finishes a word and the arrow keys bring back earlier commands.
- **Demo.** `demo` opens a chat with a made-up friend, to try everything without an account or
  a relay. The friend answers, reacts and reads. Nothing is sent anywhere, and all of it, the
  settings too, is forgotten when you lock the chat or close the app. With an account it
  works as well, and your real chat is not touched.
- **PIN.** Set 4 to 8 digits in Settings and you do not have to type the long password every
  time. On the desktop the password is needed once after each start of the app and the PIN
  opens the chat after that. On the phone the PIN also works right after the start. After
  five wrong PINs only the password helps.
- **Fingerprint (phone only).** A switch in Settings lets your fingerprint open the chat. It is
  off at first. Cancel it to use the PIN or the password.
- **Locking** goes back to the start screen **instantly**; the session keeps running
  underneath, so nothing is missed. Unsent text is kept.
- **Auto-lock.** The desktop locks the chat after 5 minutes without use
  (adjustable, or off). The phone does so after more than a minute away from the
  app, which is adjustable too.
- **Panic key (desktop only).** One key press locks the chat at once, also while
  another program is in front. The window stays open. It is F9 at first; choose another key, or none, in
  Settings.
- **Locks with Windows (desktop only).** Locking the computer, with Win+L or because
  it was left alone, locks the chat too. Settings can turn this off.
- **Hidden from screenshots.** A switch in Settings keeps the app out of screenshots,
  recordings and screen sharing; you still see it yourself. On the desktop it is off at
  first. On the phone it is on, and hides the chat in the list of recent apps too.
- **Busy terminal.** A switch in Settings hides the app behind made-up
  system messages that never end, when it starts and whenever it is locked. Ctrl+C, or
  holding a finger on the phone's screen, ends them and shows the start screen; anything else
  does nothing. After a minute and a half without a key they come back. It is off at first.
- **Tray and startup (desktop only).** Closing the window keeps the app running in
  the tray; a click on its icon brings it back. It can also start with Windows, hidden.
  Only one copy runs at a time.

## Authentication

- **Two permanent users.** Exactly two accounts, with no sign-up or profiles. They
  come baked into the installer, or from the first-time setup below.
- **First-time setup.** On the desktop an app without an account makes one after the
  command `setup`, which asks one question per line and checks every answer at once. One
  person creates both accounts and gets two files: a setup file for the other person, and
  the configuration for the relay. The other person also enters `setup` and types the path
  of their file, or drops it on the window. Ctrl+C stops the setup. A phone cannot create
  accounts: there `setup` asks for a setup file.
- **Sign in each launch.** An install belongs to one person, so the app only asks
  for the password, which shows as stars; the eye at the end of the line shows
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
  message box. Every line starts with `● 05:44 AM|alpha\`.
- **The dot** says how far your message has come: grey for sent, yellow for
  delivered, blue for read, and a ring while it is being sent. A message you received
  always has a blue one.
- **Columns.** Dot, time and name are always at the same place, and the icons for edited,
  pinned and starred have a column of their own at the right edge. On the desktop the texts
  of both people start at the same point and a long one goes on under itself. When you point
  at a message there, the words reply, react and more show up beside the icons.
- **Two lines on the phone.** The first has the dot, time and name, then the icons to reply,
  react and for more, then those for edited, pinned and starred. The text, code or file starts
  on the next line and uses the whole width. So does what you type. Holding a message
  opens its menu as well.
- **Time and dot on the right.** Settings move one or both to the right edge.
  With both there the line starts with `alpha\`. The icons and buttons are left of them.
- **Reactions are a word.** Below the message it says `[reacted]`. Point at it to see the emoji
  and whose it is, or click it to take yours back. On the phone a tap shows them, with a word
  to take yours back. The quick reactions end with a + for all emoji.
- **Two colours.** Your own name has the accent colour, the other one a colour that is
  easy to tell apart from it.
- **Enter sends.** On the desktop Shift+Enter starts a new line and Esc cancels a reply
  or an edit.
- **Bubbles instead.** The dark and light views show chat bubbles with a message box
  and buttons. Everything works the same in all views.

## Commands

A line that starts with a slash is an order to the app and is never sent. Commands do
the same as the buttons and work in every view; on the desktop Tab finishes them. A text that starts with a command is sent by
typing `//` first.

| Command | What it does |
| --- | --- |
| `/reply`, `/react EMOJI`, `/edit`, `/delete` | Answer or react to the last message, change or delete your own last one |
| `/copy`, `/pin`, `/star` | Copy, pin or star the last message |
| `/search TEXT`, `/starred` | Find messages, or show the starred ones |
| `/emoji` | Pick an emoji |
| `/file`, `/location` | Send files, or where you are |
| `/photo`, `/video` | Take a photo or a video with the camera (phone only) |
| `/voice` | Record a voice message |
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
  deleted for everyone; any message can be deleted just for you. On the desktop,
  right-click a message; on the phone, press and hold it.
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
- **Long chats stay fast.** Only the newest messages are loaded;
  older ones appear as you scroll up. Search covers the whole history.

## Files, pictures, videos and location

- **Send anything up to 2 GB.** Use the paperclip or `/file`; on the desktop you can also drop
  files on the chat or paste them. The app asks before it sends.
- **Camera (phone only).** The camera button in the message box, or `/photo` and `/video`, opens
  the camera of the phone. You see the photo or video before it is sent.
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
- **Voice messages.** The microphone button or `/voice` records, and shows how long it is. Send
  it or throw it away. It travels like a file and plays right in the chat.
- **Location.** `/location` finds out where you are, shows how exact that is and
  asks before it sends. It is a normal message with a link to a map, so it also reaches
  someone who is offline.
- **Live location (phone only).** Share where you are for 15 minutes, 1 hour or 8 hours. The other
  person sees you move on a map in their phone. The positions go directly from phone to
  phone, never through the relay and never into a message, so both have to be online. Android
  shows a notification while you share, and you can stop at any time.
- **All files on one page**, in Settings: how much space they need, sorted by kind, size or age.
  Clean-up removes the old ones from this device; the messages stay, and what the other
  person sent can be downloaded again while they still have it.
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
- **Code blocks.** A block keeps its indentation, scrolls long lines
  sideways and has a button that copies only the code. It is only as wide as its code, and
  the scrollbar is below it. The opening line can name the
  language, such as ` ```js `. Keywords, strings, numbers and comments have colours. While
  you type a block on the desktop, Enter starts a new line with the same indentation, Tab moves the text
  in, and Ctrl+Enter sends; after the closing backticks Enter sends too.
- **Long messages.** A text or a block of code of 16 lines or more shows its
  first 12, and a button shows the rest and hides it again. While you search, everything
  that was found is shown whole.
- **"New messages" line.** Opening the chat starts at the first message you have not
  seen. When you scroll up, a button leads back down and counts what came in.
- **Compact messages.** The time sits beside short messages, so more of them fit.
- **Search highlighting.** Matches are highlighted inside the messages.

## Top bar

- **Peer identity on the left** - the other user's name with their live presence
  (Online / Offline / last seen / typing). No avatar.
- **Actions on the right**: Search, Starred messages, Notifications, View, Settings, Lock.
  The terminal view shows words instead of icons, and only search, settings and lock; the
  rest is in Settings.
- **In-bar search.** Search opens a compact box right inside the top bar, counts the matches
  ("1 of 5") and goes from one to the next in the chat. On the desktop Enter goes to an older
  one and Shift+Enter to a newer one.

## Notifications

- **Content-free alerts.** An incoming message shows "New message" - never a name or
  the text - whenever you are not looking at the chat. A click or tap opens the app,
  which still asks for the password when it is locked.
- **Messages while the phone app is closed (phone only).** The app keeps its own connection to
  the relay in the background, without Google or any other push service. Android shows a small
  permanent notification for that. Some phones stop such apps to save battery; Settings has
  a button to allow it, and a switch to turn the connection off.
- **Number on the icon (desktop only).** The icon on the taskbar shows how many messages
  are new, and the one in the tray gets a red dot. Opening the chat clears both. Before
  the login the number is not known, so the mark is empty.
- **Per-device toggle.** Settings or the top bar turn notifications on or off
  **for this device only**. It is not synchronized - you can have them on for your
  laptop and off for your phone. Messages still sync; only the alerts are muted.

## Message box (dark and light views)

- **Auto-growing text box** that gets a thin scrollbar when the text is long.
- **One line on the phone**: the emoji button at the left end of the box, the paperclip and the camera
  at the right end. The round button beside it records, or sends as soon as there is text.
- **Send** with Enter on the desktop (Shift+Enter for a new line), or with the paper plane.
- **Full offline emoji picker** - all emoji, search, skin tones, and frequently
  used, with no network.

## Appearance

- **Settings are a page** over the whole window: the sections on the left (on the phone in a
  list), and what belongs together in a box of its own. Escape, or back, returns to the chat.
- **Three views**: terminal (at first), and chat bubbles in dark or light.
- **Accent colour and text size** of your choice. Everything is remembered per
  device.
- **Settings for each view.** The terminal view and the bubble views keep
  their own: what is shown with the messages, clock, colour and text size. So the time can
  be hidden in one and shown in the other. Dark and light share theirs.
- **12-hour or 24-hour clock**, for every time the app shows.
- **Less beside the messages.** The time, the ticks, the reactions, and the
  marks for edited, pinned and starred can be hidden, all or one by one.
- **Dots instead of ticks**, for the dark and light views: one dot in three
  colours, as in the terminal view.
- **Small animations** for new messages and dialogs, left out when Windows is set to
  show none.
- **Own scrollbars, lists and calendar** in the colours of the app, everywhere. On the phone
  the bar fades in while you scroll and out when you stop.

## Privacy & storage

- **Encrypted local database** - even your own on-disk copy is unreadable without
  your password.
- **Encrypted backup.** Save the whole chat to one encrypted file and
  restore it later, also on a new computer or phone: the files of both apps are the same.
  Your password opens it. Files are not part of it, only their names.
- **Automatic backup.** On the desktop every night at 12, and when the app or the
  computer is shut down, the chat is saved to the same kind of file. The last 7 days are
  kept, one file for each. That needs a login since the app was started; a locked chat is
  fine. The phone saves one a day into a folder you choose. Settings can turn it off.
- **Export the chat.** Choose what you want: messages, pictures, videos, voice messages, other
  files, and from which time. You get a folder with a readable text and the files. It is
  **not encrypted**, so the app asks for your password first.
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
- **A full relay is no dead end.** If the relay has no room for more
  messages, a line in the chat says how many are waiting. They are sent
  automatically as soon as there is room.

## Updates

- **Look for updates** in Settings asks the release page of the project on GitHub for the newest
  version, only when you press the button. If there is one, a button opens the page in the
  browser. The app installs nothing by itself.
- An app that was made for one person, with the account inside, says that a new version
  exists but does not offer the public one.

## Deliberate non-features

Registration, profiles, groups, channels, contacts, voice and video calls, stickers,
and stories are **intentionally absent by design** and will not be added. TerminalChat is a private line between exactly two people.
