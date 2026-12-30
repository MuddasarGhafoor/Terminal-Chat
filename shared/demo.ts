// The demo: a chat with a made-up friend, for people who want to see the app before they
// make an account. There is no server and no other person. The messages are only in
// memory, and are forgotten when the demo is left.
//
// It has the same functions as the real backend of both apps, which put it in the place
// of that (desktop/src/demo.ts and mobile/src/lib/demo.ts).

import { DEMO_PICTURE } from "./demoPicture";
import { analyzeEmoji, encodeFile, encodeReply, parseMessageContent, type FileInfo } from "./messageText";
import { fileKind, parseLocation } from "./files";
import { FILE_STATE, STATUS, type Message, type MessageStatus, type PeerStatus } from "./types";

export const DEMO_USER = "you";
export const DEMO_FRIEND = "sam";
/** In place of whether the friend is online. */
export const DEMO_STATE = "Made-up friend";
export const NOT_IN_DEMO = "This is not part of the demo.";
export const DEMO_NOTE = "This is the demo. What you change here is forgotten when you leave it.";

/** The search of the real app shows at most this many, too. */
const MAX_MATCHES = 300;

export interface DemoApp {
  uuid: () => string;
  /** A phone, and not a computer. */
  touch: boolean;
  fromBase64: (text: string) => Uint8Array;
  /** Keep the contents of a file, to show it later. */
  keep: (id: string, name: string, content: Uint8Array) => void;
  /** Forget them again. */
  drop: (id: string) => void;
  /** An error with a text for the person, the way the app throws them. */
  error: (text: string) => unknown;
  emit: {
    message: (message: Message) => void;
    updated: (message: Message) => void;
    status: (event: { ids: string[]; status: MessageStatus }) => void;
    typing: () => void;
  };
}

// ---- What the friend has to say -------------------------------------------------------

const CODE = "```js\nfunction greet(name) {\n  return `Hello ${name}`;\n}\n```";

const PACKING_LIST = "Packing list\n\n- tent\n- two sleeping bags\n- torch\n- something to eat\n- the good coffee\n";

/** Shown one after the other, whenever there is nothing better to say. */
const tips = (touch: boolean) => [
  `${touch ? "Hold" : "Right-click"} a message to answer, copy, pin, star, edit or delete it. Your own messages can also be deleted for both people.`,
  "This chat has three looks. Enter `/view light` for bubbles, and `/view terminal` for lines like in a console.",
  touch
    ? "Send me something: enter `/file` for a picture or a file, or `/photo` for the camera."
    : "Send me something: enter `/file`, or drop a picture on this window.",
  "Looking for something? `/search lunch` goes through the whole chat.",
  "You can record a voice message with `/voice`.",
  "In the settings you choose colours, the size of the text, and what stands next to a message.",
  `The real app locks itself when you are away, opens with a PIN${touch ? " or your fingerprint" : ""}, and can hide behind a busy terminal.`,
];

const SMALL_TALK = [
  "Sounds good!",
  "I see.",
  "That was all I know about this app. The rest is up to you!",
  "Tell me more. I have time, I am made up.",
];

interface Answer {
  text?: string;
  reaction?: string;
  /** Quote the message it answers. */
  quote?: boolean;
}

/** What the friend answers to a text; null when nothing in it says anything special. */
function answerToText(body: string): Answer | null {
  const text = body.toLowerCase();
  if (body.includes("```")) return { reaction: "👍", text: "Nice code! With *copy* above it, anyone can take all of it at once." };
  if (parseLocation(body)) return { text: "That is not far from me! Well, nothing is. I live in this app." };
  if (analyzeEmoji(body).emojiOnly) return { reaction: body.trim().split(/\s/)[0], text: "😄" };
  if (/\b(encrypt\w*|secure|security|safe|private|privacy|spy|hack\w*|server|relay)\b/.test(text)) {
    return {
      quote: true,
      text: "In the real app every message is encrypted on your device, and only your friend can open it. The relay in between passes on what it cannot read. Files go directly from device to device.",
    };
  }
  if (/\b(set ?up|install\w*|account|sign ?up|register|start using|real friend)\b/.test(text)) {
    return {
      quote: true,
      text: "To chat with a real friend, enter `/lock` to leave the demo, and then `setup`. One of you makes both accounts on a computer, and sends the other one a file.",
    };
  }
  if (/\b(who are you|real person|human|robot|bot|ai|made.up)\b/.test(text)) {
    return { quote: true, text: "I am made up. My answers come from a short list inside this app, and nobody reads what you write." };
  }
  if (/\b(thanks?|thank you|thx)\b/.test(text)) return { reaction: "❤️", text: "You are welcome!" };
  if (/\b(help|commands?|what can)\b/.test(text)) return { text: "Enter `/help`. It lists everything you can do here." };
  if (/^\W*(hi|hello|hey|salam|assalam\w*|good (morning|evening|afternoon))\b/.test(text)) return { text: "Hello! Nice to meet you." };
  if (/\b(bye|good night|see you)\b/.test(text)) return { reaction: "👋", text: "Bye! `/lock` takes you out of the demo." };
  return null;
}

function answerToFile(name: string, { voice }: FileInfo): Answer {
  if (voice !== undefined) return { reaction: "👍", text: "I cannot really hear it, but your friend could play it right here." };
  switch (fileKind(name)) {
    case "picture":
      return { reaction: "❤️", text: "Great picture! In the real app it goes directly to the device of your friend. No server keeps it." };
    case "video":
      return { reaction: "😮", text: "A video! Files can have up to 2 GB in the real app." };
    default:
      return { text: "Got it. At least as far as somebody can who is made up." };
  }
}

// ---- A sound ----------------------------------------------------------------------------

const RATE = 11_025;
const SOUND_SECONDS = 4;

/** Four soft notes, as a WAV file. */
function sound(): Uint8Array {
  const length = RATE * SOUND_SECONDS;
  const bytes = new Uint8Array(44 + length);
  const view = new DataView(bytes.buffer);
  const word = (at: number, text: string) => [...text].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  word(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // plain samples
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // bits
  word(36, "data");
  view.setUint32(40, length, true);
  const notes = [523.25, 659.25, 783.99, 1046.5];
  for (let i = 0; i < length; i++) {
    const t = i / RATE;
    let level = 0;
    notes.forEach((pitch, n) => {
      const since = t - n * 0.6;
      if (since > 0) level += Math.sin(2 * Math.PI * pitch * since) * Math.exp(-2.4 * since) * Math.min(1, since * 80);
    });
    bytes[44 + i] = 128 + Math.round(level * 38);
  }
  return bytes;
}

// ---- The chat -----------------------------------------------------------------------------

export type Demo = ReturnType<typeof createDemo>;

export function createDemo(app: DemoApp) {
  let messages: Message[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let answering: ReturnType<typeof setTimeout>[] = [];
  const left = { tips: tips(app.touch), talk: [...SMALL_TALK] };

  const after = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
    return timer;
  };

  const find = (id: string): Message => {
    const message = messages.find((m) => m.id === id);
    if (!message) throw app.error("The message is no longer here.");
    return message;
  };

  /** Messages never change; a new one takes the place. */
  const change = (id: string, what: Partial<Message>): Message => {
    const next = { ...find(id), ...what };
    messages = messages.map((m) => (m.id === id ? next : m));
    return next;
  };

  const has = (id: string) => messages.some((m) => m.id === id);
  const tell = (id: string, what: Partial<Message>) => has(id) && app.emit.updated(change(id, what));

  const make = (direction: "in" | "out", content: string, more: Partial<Message> = {}): Message => ({
    id: app.uuid(),
    direction,
    content,
    timestamp: Date.now(),
    status: direction === "in" ? STATUS.READ : STATUS.PENDING,
    edited: false,
    deleted: false,
    myReaction: null,
    peerReaction: null,
    pinned: false,
    starred: false,
    ...more,
  });

  // --- what was said before -----------------------------------------------------------------

  const begin = () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(20, 10, 0, 0);
    let at = yesterday.getTime();
    const say = (direction: "in" | "out", content: string, more: Partial<Message> = {}) => {
      const message = make(direction, content, { timestamp: at, status: STATUS.READ, ...more });
      messages.push(message);
      at += 60_000;
      return message.id;
    };
    const file = (name: string, content: Uint8Array, info: Omit<FileInfo, "size"> = {}) => {
      const id = say("in", encodeFile(null, { size: content.length, ...info }, name), {
        fileHere: true,
        fileState: FILE_STATE.GO,
      });
      app.keep(id, name, content);
      return id;
    };

    say(
      "in",
      "Hi! I am Sam, a made-up friend. This is a demo: there is no server, and nothing you write leaves this device.",
      { myReaction: "👋" }
    );
    const question = say("out", "So I can try everything here?");
    say("in", encodeReply(question, "Yes! Write, react, send files, change the look. When you leave the demo, all of it is forgotten."));
    say("in", "Texts can be *bold*, _italic_ or `code`. Links work too: https://en.wikipedia.org/wiki/Terminal_emulator");
    say("out", CODE, { peerReaction: "🔥" });
    file("Evening in the hills.webp", app.fromBase64(DEMO_PICTURE), { width: 900, height: 600 });
    say("out", "What a view! Let us go there.", { starred: true });

    at = Math.max(at, Date.now() - 9 * 60_000);
    file("Voice message.wav", sound(), { voice: SOUND_SECONDS });
    file("Packing list.txt", Uint8Array.from(PACKING_LIST, (c) => c.charCodeAt(0)));
    say("out", "Lunch at 13:00 tomorrow, then we drive?", { edited: true, pinned: true, peerReaction: "👍" });
    say("in", "Perfect. We meet here:");
    say("in", "My location: https://www.google.com/maps?q=46.55829,7.83537");
    at = Date.now();
    say("in", "Now it is your turn. Write something, or enter `/help` to see what you can do.");
  };

  // --- the friend -----------------------------------------------------------------------------

  /** Take the next one of a list. The last one stays. */
  const next = (list: string[]) => (list.length > 1 ? list.shift()! : list[0]);

  function answer(message: Message) {
    const { body, file } = parseMessageContent(message.content);
    const special = file ? answerToFile(body, file) : answerToText(body);
    const { text, reaction, quote }: Answer = special ?? { text: next(left.tips.length > 1 ? left.tips : left.talk) };
    // Whoever writes several lines gets one answer, to the last one.
    answering.forEach(clearTimeout);
    answering = [];
    const start = 1500;
    if (reaction) answering.push(after(start, () => tell(message.id, { peerReaction: reaction })));
    if (!text) return;
    answering.push(
      after(start + 200, app.emit.typing),
      after(start + 900 + Math.min(2600, text.length * 22), () => {
        const said = make("in", quote && has(message.id) ? encodeReply(message.id, text) : text);
        messages.push(said);
        app.emit.message(said);
      })
    );
  }

  /** Yours is on its way: the ticks come one by one, and then an answer. */
  function sent(message: Message): Message {
    messages.push(message);
    ([STATUS.SENT, STATUS.DELIVERED, STATUS.READ] as const).forEach((status, i) =>
      after(250 + i * 400, () => {
        if (!has(message.id)) return;
        change(message.id, { status });
        app.emit.status({ ids: [message.id], status });
      })
    );
    if (message.fileState !== undefined) after(1200, () => tell(message.id, { fileState: FILE_STATE.ARRIVED }));
    answer(message);
    return message;
  }

  const own = (id: string, what: string) => {
    const message = find(id);
    if (message.direction !== "out") throw app.error(`Only your own messages can be ${what}.`);
    return message;
  };

  const forget = (id: string) => {
    if (has(id) && find(id).fileHere) app.drop(id);
  };

  begin();

  return {
    // --- like the real backends --------------------------------------------------------------

    listMessages: async (limit: number, before?: Message) => {
      const end = before ? messages.findIndex((m) => m.id === before.id) : messages.length;
      const from = Math.max(0, end - limit);
      return { messages: messages.slice(from, Math.max(0, end)), hasMore: from > 0 };
    },

    getMessages: async (ids: string[]) => ids.flatMap((id) => messages.find((m) => m.id === id) ?? []),

    searchMessages: async (query: string) => {
      const needle = query.trim().toLowerCase();
      return messages
        .filter((m) => !m.deleted && parseMessageContent(m.content).body.toLowerCase().includes(needle))
        .slice(-MAX_MATCHES);
    },

    sendMessage: async (content: string) => sent(make("out", content)),

    /** The app has kept the contents already, under this id. */
    sendFile: async (id: string, name: string, info: FileInfo, replyTo: string | null) =>
      sent(make("out", encodeFile(replyTo, info, name), { id, fileHere: true, fileState: FILE_STATE.GO })),

    editMessage: async (id: string, content: string) => {
      own(id, "edited");
      return change(id, { content, edited: true });
    },

    deleteMessage: async (id: string, forEveryone: boolean): Promise<Message | null> => {
      if (forEveryone) own(id, "deleted for everyone");
      forget(id);
      if (!forEveryone) {
        messages = messages.filter((m) => m.id !== id);
        return null;
      }
      return change(id, {
        content: "",
        deleted: true,
        edited: false,
        pinned: false,
        starred: false,
        myReaction: null,
        peerReaction: null,
        fileHere: undefined,
        fileState: undefined,
      });
    },

    setReaction: async (id: string, emoji: string) => change(id, { myReaction: emoji || null }),
    setPinned: async (id: string, pinned: boolean) => change(id, { pinned }),
    setStarred: async (id: string, starred: boolean) => change(id, { starred }),
    listPinned: async () => messages.filter((m) => m.pinned).reverse(),
    listStarred: async () => messages.filter((m) => m.starred).reverse(),

    getPeerStatus: async (): Promise<PeerStatus> => ({ state: "CHAT_ACTIVE", lastSeen: null, connected: true }),

    listFiles: async () => messages.filter((m) => !m.deleted && parseMessageContent(m.content).file).reverse(),

    /** Their messages stay. Returns how many were removed. */
    removeFiles: async (ids: string[]) => {
      const here = ids.filter((id) => has(id) && find(id).fileHere);
      for (const id of here) {
        app.drop(id);
        // The friend no longer has it either: nothing in the demo can be fetched again.
        tell(id, { fileHere: false, fileState: FILE_STATE.GONE });
      }
      return here.length;
    },

    // --- the demo itself -------------------------------------------------------------------------

    session: {
      username: DEMO_USER,
      peerUsername: DEMO_FRIEND,
      firstUnreadId: null,
      unreadCount: 0,
      peerPresence: "CHAT_ACTIVE" as const,
      connected: true,
      waiting: 0,
    },

    /** Nothing more is said, and nothing is left. */
    end: () => {
      timers.forEach(clearTimeout);
      messages.forEach((m) => m.fileHere && app.drop(m.id));
      messages = [];
    },
  };
}
