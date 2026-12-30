// The chat interface: top bar, message area and composer, plus the message menu
// and dialogs. In the terminal view the composer is the last line of the message
// area.
//
// It owns the loaded part of the history (older pages come in on scrolling up)
// and wires the backend event stream:
//   tc:message        -> append a message
//   tc:updated        -> replace a changed message (edit, reaction, pin, ...)
//   tc:status         -> upgrade outgoing tick state
//   tc:connection     -> reflect relay connectivity
//   tc:peer-presence  -> update the peer's presence in the top bar
//   tc:typing         -> show "typing" there for a moment
//   tc:waiting        -> say that messages wait for room on the relay
//
// A dropped connection never leaves chat: the backend reconnects by itself.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText, on } from "../api";
import { encodeReply, parseMessageContent } from "@shared/messageText";
import {
  THEMES,
  type ComposeTarget,
  type LoginResult,
  type Look,
  type Message,
  type MessageStatus,
  type PanicKey,
  type PeerStatus,
} from "../types";
import type { OuterCommand } from "../hooks/useCommands";
import { liveUntil } from "@shared/files";
import type { FileAction } from "@shared/fileStatus";
import { sendFile } from "../lib/sendFiles";
import { setMoving } from "../lib/transfers";
import { stopPlaying } from "../lib/voice";
import { TopBar } from "./TopBar";
import { MessageList, type Unread } from "./MessageList";
import { MessageMenu, type MenuPosition } from "./MessageMenu";
import { Composer } from "./Composer";
import { DeleteChatDialog } from "./DeleteChatDialog";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { EmojiDialog } from "./EmojiDialog";
import { PinnedBar } from "./PinnedBar";
import { Recorder } from "./Recorder";
import { SettingsPage } from "./SettingsPage";
import { FileDialog } from "./FileDialog";
import { LocationDialog } from "./LocationDialog";
import { SendFilesDialog } from "./SendFilesDialog";
import { StarredDialog } from "./StarredDialog";
import { TerminalInput } from "./TerminalInput";

const PAGE_SIZE = 60;
/** Bigger steps while looking for one old message. */
const JUMP_PAGE_SIZE = 500;
const SEARCH_DELAY_MS = 200;
/** The backend returns at most this many matches, the newest ones. */
const MAX_MATCHES = 300;
const ERROR_MS = 6000;
/** "typing" disappears this long after the last sign of it. */
const TYPING_MS = 7000;
/** As long as the animation of a new message. */
const FRESH_MS = 400;

interface ChatProps {
  session: LoginResult;
  look: Look;
  /** Start with the settings on top. */
  openSettings: boolean;
  autoLock: number;
  draftRef: React.MutableRefObject<string>;
  onLookChange: (look: Look) => void;
  onAutoLockChange: (minutes: number) => void;
  onPanicKeyChange: (key: PanicKey) => void;
  onDecoyChange: (enabled: boolean) => void;
  onLock: () => void;
}

type Dialog =
  | { kind: "starred" | "deleteChat" | "location" }
  | { kind: "deleteMessage" | "react" | "file"; message: Message }
  | { kind: "sendFiles"; files: File[] };

export function Chat({
  session,
  look,
  openSettings,
  autoLock,
  draftRef,
  onLookChange,
  onAutoLockChange,
  onPanicKeyChange,
  onDecoyChange,
  onLock,
}: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  // Quoted messages outside the loaded part; null = no longer stored.
  const [quoted, setQuoted] = useState<Record<string, Message | null>>({});
  const [peer, setPeer] = useState<PeerStatus>({
    state: session.peerPresence,
    lastSeen: null,
    connected: session.connected,
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  /** The messages found, the newest first, and the one the search is at. */
  const [found, setFound] = useState<{ query: string; ids: string[]; at: string | null } | null>(null);
  // Goes up whenever stored messages change, so an open search runs again.
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** The settings are open; a dialog can be on top of them. */
  const [settings, setSettings] = useState(openSettings);
  const [menu, setMenu] = useState<{ message: Message; at: MenuPosition; reactions: boolean } | null>(null);
  const [pinned, setPinned] = useState<Message[]>([]);
  // Goes up whenever the pinned messages may have changed.
  const [pinRevision, setPinRevision] = useState(0);
  const [unread, setUnread] = useState<Unread | null>(null);
  const [typing, setTyping] = useState(false);
  const [waiting, setWaiting] = useState(session.waiting);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [target, setTarget] = useState<ComposeTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  /** A voice message is being recorded. */
  const [recording, setRecording] = useState(false);

  // The newest list for async code, without stale closures.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const loading = useRef<Promise<boolean> | null>(null);
  /** The message to show, while older ones are loaded to reach it. */
  const wanted = useRef("");
  const statuses = useRef(new Map<string, MessageStatus>());
  const openedAt = useRef(Date.now());
  const fresh = useRef(new Set<string>());

  const fail = useCallback((err: unknown) => setError(errorText(err)), []);

  // Nothing is heard from a locked chat.
  useEffect(() => stopPlaying, []);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(null), ERROR_MS);
    return () => window.clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 1600);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  // Ticks can arrive before the command that returns their message does, so
  // the newest known status always wins.
  const latest = useCallback((m: Message): Message => {
    const status = statuses.current.get(m.id);
    return status !== undefined && status > m.status ? { ...m, status } : m;
  }, []);

  // Add by id (or replace), keeping the order of the backend.
  const upsert = useCallback((message: Message) => {
    const incoming = latest(message);
    if (!messagesRef.current.some((m) => m.id === incoming.id)) {
      fresh.current.add(incoming.id);
      window.setTimeout(() => fresh.current.delete(incoming.id), FRESH_MS);
    }
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === incoming.id);
      if (idx !== -1) {
        const copy = prev.slice();
        copy[idx] = incoming;
        return copy;
      }
      const next = prev.concat(incoming);
      next.sort((a, b) => a.timestamp - b.timestamp || (a.id < b.id ? -1 : 1));
      return next;
    });
    setRevision((r) => r + 1);
  }, [latest]);

  /** A message from the other person, or from another device of yours. */
  const receive = useCallback((message: Message) => {
    upsert(message);
    if (message.direction === "out") return;
    setTyping(false);
    // Nobody saw it come in: either nobody is at the window, or it was written
    // before the chat was opened and is only delivered now.
    if (document.hasFocus() && message.timestamp >= openedAt.current) return;
    setUnread((prev) => {
      const list = messagesRef.current;
      const first = list.find((m) => m.id === prev?.firstId);
      return {
        firstId: first && first.timestamp <= message.timestamp ? first.id : message.id,
        lastId: message.id,
      };
    });
  }, [upsert]);

  /** Show a changed message wherever it is on screen. */
  const replace = useCallback((message: Message) => {
    const changed = latest(message);
    setPinRevision((r) => r + 1);
    const swap = (list: Message[]) => list.map((m) => (m.id === changed.id ? changed : m));
    setMessages(swap);
    setQuoted((prev) => (changed.id in prev ? { ...prev, [changed.id]: changed } : prev));
    setTarget((prev) => (prev?.message.id === changed.id && changed.deleted ? null : prev));
    setRevision((r) => r + 1);
  }, [latest]);

  const loadNewest = useCallback(async (atLeast = 0) => {
    try {
      const page = await api.listMessages(Math.max(PAGE_SIZE, atLeast));
      setMessages(page.messages.map(latest));
      setHasMore(page.hasMore);
      setQuoted({});
      setLoaded(true);
      setRevision((r) => r + 1);
      setPinRevision((r) => r + 1);
      return page.messages;
    } catch (err) {
      fail(err);
      return [];
    }
  }, [fail, latest]);

  // Subscribe first, then load, so nothing that arrives in between is missed.
  useEffect(() => {
    let alive = true;
    let typingTimer = 0;
    const subscriptions = Promise.all([
      on.message(receive),
      on.updated(replace),
      on.status(({ ids, status }) => {
        const changed = new Set(ids);
        for (const id of ids) {
          if ((statuses.current.get(id) ?? 0) < status) statuses.current.set(id, status);
        }
        setMessages((prev) => prev.map((m) => (changed.has(m.id) && m.status < status ? { ...m, status } : m)));
      }),
      on.connection(({ connected }) => {
        setPeer((p) => ({ ...p, connected, state: connected ? p.state : "OFFLINE" }));
      }),
      on.peerPresence(({ state, lastSeen }) => {
        setPeer((p) => ({ ...p, state, lastSeen: lastSeen ?? p.lastSeen }));
        if (state !== "CHAT_ACTIVE") setTyping(false);
      }),
      on.typing(() => {
        setTyping(true);
        window.clearTimeout(typingTimer);
        typingTimer = window.setTimeout(() => setTyping(false), TYPING_MS);
      }),
      on.waiting(setWaiting),
    ]);
    void subscriptions.then(() => {
      if (!alive) return;
      // Enough to reach the first unread message, with a few before it.
      void loadNewest(session.unreadCount + 20).then((list) => {
        if (!alive) return;
        const { firstUnreadId } = session;
        if (firstUnreadId && list.some((m) => m.id === firstUnreadId)) {
          setUnread({ firstId: firstUnreadId, lastId: list[list.length - 1].id });
        }
        api.chatOpened().catch(fail);
      });
      api.getPeerStatus().then((status) => alive && setPeer(status), fail);
      api.getNotificationsEnabled().then((on) => alive && setNotificationsEnabled(on), fail);
    });
    return () => {
      alive = false;
      window.clearTimeout(typingTimer);
      void subscriptions.then((fns) => fns.forEach((fn) => fn()));
    };
  }, [session, receive, replace, loadNewest, fail]);

  // Leaving the window ends the current "New messages": what comes in from here
  // on is new.
  useEffect(() => {
    const clear = () => setUnread(null);
    window.addEventListener("blur", clear);
    return () => window.removeEventListener("blur", clear);
  }, []);

  useEffect(() => {
    if (!pinRevision) return;
    let alive = true;
    api.listPinned().then((found) => alive && setPinned(found), fail);
    return () => {
      alive = false;
    };
  }, [pinRevision, fail]);

  /** Load older messages, one page at a time. False when there are none. */
  const loadBefore = useCallback((size: number): Promise<boolean> => {
    loading.current ??= (async () => {
      try {
        const first = messagesRef.current[0];
        if (!first) return false;
        const page = await api.listMessages(size, first);
        // The list was loaded anew in the meantime.
        if (messagesRef.current[0]?.id !== first.id) return true;
        messagesRef.current = page.messages.concat(messagesRef.current);
        setMessages((prev) => page.messages.concat(prev));
        setHasMore(page.hasMore);
        return page.messages.length > 0;
      } finally {
        loading.current = null;
      }
    })();
    return loading.current;
  }, []);

  const loadOlder = useCallback(() => void loadBefore(PAGE_SIZE).catch(fail), [loadBefore, fail]);

  // Look up quoted messages that are not loaded.
  useEffect(() => {
    const known = new Set(messages.map((m) => m.id));
    const missing = new Set<string>();
    for (const m of messages) {
      const id = parseMessageContent(m.content).replyToId;
      if (id && !known.has(id) && !(id in quoted)) missing.add(id);
    }
    if (!missing.size) return;
    let alive = true;
    const ids = [...missing];
    api.getMessages(ids).then((found) => {
      if (!alive) return;
      const entries: Record<string, Message | null> = Object.fromEntries(ids.map((id) => [id, null]));
      for (const m of found) entries[m.id] = m;
      setQuoted((prev) => ({ ...prev, ...entries }));
    }, fail);
    return () => {
      alive = false;
    };
  }, [messages, quoted, fail]);

  const originals = useMemo(() => {
    const map = new Map(Object.entries(quoted));
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages, quoted]);

  /** Show one message in the chat, loading older pages until it is there. */
  const showMessage = useCallback(
    async (id: string) => {
      wanted.current = id;
      const isLoaded = () => messagesRef.current.some((m) => m.id === id);
      try {
        while (!isLoaded() && wanted.current === id && (await loadBefore(JUMP_PAGE_SIZE)));
        if (isLoaded() && wanted.current === id) setFlashId(id);
      } catch (err) {
        fail(err);
      }
    },
    [loadBefore, fail]
  );

  // Search the whole history in the backend, shortly after typing stops, and
  // begin at the newest match.
  const query = searchQuery.trim();
  const foundRef = useRef(found);
  foundRef.current = found;
  useEffect(() => {
    if (!query) {
      setFound(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      api.searchMessages(query).then((matches) => {
        if (!alive) return;
        const ids = matches.map((m) => m.id).reverse();
        const before = foundRef.current;
        // The same search again, because messages have changed: stay where it is.
        const again = before?.query === query;
        const at = again ? (ids.find((id) => id === before.at) ?? null) : (ids[0] ?? null);
        setFound({ query, ids, at });
        if (at && !again) void showMessage(at);
      }, fail);
    }, SEARCH_DELAY_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query, revision, showMessage, fail]);

  const stepSearch = (step: 1 | -1) => {
    if (!found?.ids.length) return;
    const { ids } = found;
    const index = found.at ? ids.indexOf(found.at) + step : 0;
    const at = ids[(index + ids.length) % ids.length];
    setFound({ ...found, at });
    void showMessage(at);
  };

  const closeSearch = useCallback(() => {
    wanted.current = "";
    setSearchOpen(false);
    setSearchQuery("");
    setFound(null);
  }, []);

  const jumpToMessage = useCallback(
    (id: string) => {
      closeSearch();
      void showMessage(id);
    },
    [closeSearch, showMessage]
  );

  /** Send, reply or save an edit. Returns false when the text must stay. */
  const handleSubmit = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        if (target?.kind === "edit") {
          const { replyToId } = parseMessageContent(target.message.content);
          const content = replyToId ? encodeReply(replyToId, text) : text;
          replace(await api.editMessage(target.message.id, content));
        } else {
          upsert(await api.sendMessage(target ? encodeReply(target.message.id, text) : text));
          setUnread(null);
        }
        setTarget(null);
        setError(null);
        return true;
      } catch (err) {
        fail(err);
        return false;
      }
    },
    [target, upsert, replace, fail]
  );

  const handleReply = useCallback((message: Message) => setTarget({ kind: "reply", message }), []);
  const cancelTarget = useCallback(() => setTarget(null), []);
  const openMenu = useCallback(
    (message: Message, at: MenuPosition, reactions = false) => setMenu({ message, at, reactions }),
    []
  );
  /** Run a command that changes a message, and show the result. */
  const apply = useCallback((change: Promise<Message>) => change.then(replace, fail), [replace, fail]);
  const react = useCallback(
    (message: Message, emoji: string) => void apply(api.setReaction(message.id, emoji)),
    [apply]
  );
  const sendTyping = useCallback(() => void api.sendTyping().catch(() => undefined), []);
  const fileAction = useCallback(
    (message: Message, action: FileAction) => {
      switch (action) {
        case "show":
          setDialog({ kind: "file", message });
          break;
        case "open":
          void api.openFile(message.id).catch(fail);
          break;
        case "save":
          void api.saveFile(message.id).catch(fail);
          break;
        case "go":
        case "pause":
          void setMoving(message, action === "go").catch(fail);
          break;
        case "cancel":
          // It has not arrived yet, so it is taken back for both.
          setDialog(null);
          void apply(api.deleteMessage(message.id, true) as Promise<Message>);
          break;
      }
    },
    [apply, fail]
  );
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeDialog = useCallback(() => setDialog(null), []);
  const closeSettings = useCallback(() => setSettings(false), []);
  const openLink = useCallback((url: string) => void api.openLink(url).catch(fail), [fail]);

  const sendVoice = async (file: File, seconds: number) => {
    const message = await sendFile(file, target?.message.id, () => false, () => undefined, seconds);
    if (!message) return;
    upsert(message);
    setUnread(null);
    setTarget(null);
  };
  const closeRecorder = useCallback(() => setRecording(false), []);

  const pickRef = useRef<HTMLInputElement>(null);
  const sendFiles = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length && target?.kind !== "edit") setDialog({ kind: "sendFiles", files });
  };
  // Files can also be dropped anywhere on the chat, or pasted.
  const [dropping, setDropping] = useState(false);
  const covered = settings || dialog !== null;
  const canDrop = (e: React.DragEvent) => !covered && e.dataTransfer.types.includes("Files");
  const sendFilesRef = useRef(sendFiles);
  sendFilesRef.current = sendFiles;
  useEffect(() => {
    if (covered) return;
    const onPaste = (e: ClipboardEvent) => {
      // Text copied from Word also comes with a picture of it.
      if (!e.clipboardData?.files.length || e.clipboardData.types.includes("text/plain")) return;
      e.preventDefault();
      sendFilesRef.current(e.clipboardData.files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [covered]);

  const copy = (text: string) => {
    navigator.clipboard.writeText(text).catch(() => setError("The text could not be copied."));
  };

  const deleteMessage = async (message: Message, forEveryone: boolean) => {
    setDialog(null);
    try {
      const left = await api.deleteMessage(message.id, forEveryone);
      if (left) {
        replace(left);
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== message.id));
        setQuoted((prev) => ({ ...prev, [message.id]: null }));
        setRevision((r) => r + 1);
        setPinRevision((r) => r + 1);
      }
      setTarget((t) => (t?.message.id === message.id ? null : t));
    } catch (err) {
      fail(err);
    }
  };

  // This device only; not synchronized.
  const changeNotifications = (enabled: boolean) => {
    setNotificationsEnabled(enabled);
    void api.setNotificationsEnabled(enabled).catch(fail);
  };

  const terminal = look.theme === "terminal";

  /** The commands (see shared/console.ts) for what there are also buttons for. */
  const runCommand = (command: OuterCommand): string | null => {
    const mine = command.name === "edit" || command.name === "delete";
    const theirs = command.name === "react" || command.name === "reply";
    const last = messages.reduce<Message | null>((found, m) => {
      const textOnly = command.name === "edit" || command.name === "copy";
      if (textOnly && (parseMessageContent(m.content).file || liveUntil(m) !== null)) return found;
      const fits = !m.deleted && (mine ? m.direction === "out" : !theirs || m.direction === "in");
      return fits ? m : found;
    }, null);
    switch (command.name) {
      case "react":
      case "reply":
      case "edit":
      case "delete":
      case "pin":
      case "star":
      case "copy":
        if (!last) return "There is no message for that yet.";
        if (command.name === "react") {
          if (command.emoji) react(last, command.emoji);
          else setDialog({ kind: "react", message: last });
        } else if (command.name === "delete") setDialog({ kind: "deleteMessage", message: last });
        else if (command.name === "pin") void apply(api.setPinned(last.id, !last.pinned));
        else if (command.name === "star") void apply(api.setStarred(last.id, !last.starred));
        else if (command.name === "copy") copy(parseMessageContent(last.content).body);
        else setTarget({ kind: command.name, message: last });
        return null;
      case "search":
        setSearchOpen(true);
        setSearchQuery(command.query);
        return null;
      case "view": {
        const next = THEMES[(THEMES.indexOf(look.theme) + 1) % THEMES.length];
        onLookChange({ ...look, theme: command.theme ?? next });
        return null;
      }
      case "alerts": {
        const enabled = command.on ?? !notificationsEnabled;
        changeNotifications(enabled);
        return `Notifications are ${enabled ? "on" : "off"}.`;
      }
      case "settings":
        setSettings(true);
        return null;
      case "starred":
      case "location":
        setDialog({ kind: command.name });
        return null;
      case "file":
        pickRef.current?.click();
        return null;
      case "photo":
      case "video":
        return "The camera can be used in the phone app. To send a file, enter /file.";
      case "voice":
        if (target?.kind === "edit") cancelTarget();
        stopPlaying();
        setRecording(true);
        return null;
      case "lock":
        onLock();
        return null;
    }
  };

  const composer = {
    onSubmit: handleSubmit,
    peerName: session.peerUsername,
    target,
    onCancelTarget: cancelTarget,
    draftRef,
    onTyping: sendTyping,
    error,
    waiting,
    onCommand: runCommand,
  };

  const recorder = recording ? (
    <Recorder userName={session.username} look={look} onSend={sendVoice} onClose={closeRecorder} />
  ) : null;

  const shownFile =
    dialog?.kind === "file" ? (messages.find((m) => m.id === dialog.message.id) ?? dialog.message) : null;
  const shownContent = shownFile && !shownFile.deleted ? parseMessageContent(shownFile.content) : null;

  return (
    <div
      className="chat"
      onDragOver={(e) => canDrop(e) && setDropping(true)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (canDrop(e)) sendFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={pickRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          sendFiles(e.target.files);
          // So the same file can be picked again.
          e.target.value = "";
        }}
      />
      {dropping && <div className="drop-hint">Drop files to send them to {session.peerUsername}</div>}

      <TopBar
        peer={peer}
        peerName={session.peerUsername}
        typing={typing}
        look={look}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        position={
          found && {
            current: found.at ? found.ids.indexOf(found.at) + 1 : 0,
            total: found.ids.length,
            more: found.ids.length >= MAX_MATCHES,
          }
        }
        notificationsEnabled={notificationsEnabled}
        onSearchChange={setSearchQuery}
        onSearchStep={stepSearch}
        onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
        onToggleNotifications={() => changeNotifications(!notificationsEnabled)}
        onThemeChange={(theme) => onLookChange({ ...look, theme })}
        onStarred={() => setDialog({ kind: "starred" })}
        onSettings={() => setSettings(true)}
        onLock={onLock}
      />

      <PinnedBar
        messages={pinned}
        onShow={jumpToMessage}
        onUnpin={(message) => void apply(api.setPinned(message.id, false))}
      />

      <MessageList
        messages={messages}
        originals={originals}
        searchQuery={found?.query ?? ""}
        matchId={found?.at ?? null}
        loaded={loaded}
        hasMore={hasMore}
        unread={unread}
        fresh={fresh.current}
        userName={session.username}
        peerName={session.peerUsername}
        terminal={terminal}
        clock={look.clock}
        tickStyle={look.tickStyle}
        hidden={look.hidden}
        atRight={look.atRight}
        flashId={flashId}
        onLoadOlder={loadOlder}
        onReply={handleReply}
        onMenu={openMenu}
        onReact={react}
        onJumpToMessage={jumpToMessage}
        onOpenLink={openLink}
        onFile={fileAction}
      >
        {terminal && (recorder ?? <TerminalInput {...composer} userName={session.username} look={look} />)}
      </MessageList>

      {!terminal && (recorder ?? <Composer {...composer} theme={look.theme} />)}

      {menu && (
        <MessageMenu
          message={menu.message}
          at={menu.at}
          reactionsOnly={menu.reactions}
          onClose={closeMenu}
          onReact={(emoji) => react(menu.message, emoji)}
          onMoreReactions={() => setDialog({ kind: "react", message: menu.message })}
          onReply={() => handleReply(menu.message)}
          onCopy={() =>
            copy(window.getSelection()?.toString() || parseMessageContent(menu.message.content).body)
          }
          onEdit={() => setTarget({ kind: "edit", message: menu.message })}
          onPin={() => void apply(api.setPinned(menu.message.id, !menu.message.pinned))}
          onStar={() => void apply(api.setStarred(menu.message.id, !menu.message.starred))}
          onDelete={() => setDialog({ kind: "deleteMessage", message: menu.message })}
          onFile={(action) => fileAction(menu.message, action)}
        />
      )}

      {settings && (
        <SettingsPage
          userName={session.username}
          peerName={session.peerUsername}
          onShowFile={(message) => setDialog({ kind: "file", message })}
          onJump={(id) => {
            setSettings(false);
            jumpToMessage(id);
          }}
          look={look}
          autoLock={autoLock}
          onLookChange={onLookChange}
          onAutoLockChange={onAutoLockChange}
          onPanicKeyChange={onPanicKeyChange}
          onDecoyChange={onDecoyChange}
          notificationsEnabled={notificationsEnabled}
          onNotificationsChange={changeNotifications}
          onStarred={() => setDialog({ kind: "starred" })}
          onDeleteChat={() => setDialog({ kind: "deleteChat" })}
          onRestored={() => void loadNewest()}
          covered={dialog !== null}
          onClose={closeSettings}
        />
      )}

      {dialog?.kind === "deleteMessage" && (
        <DeleteMessageDialog
          message={dialog.message}
          onDelete={(forEveryone) => void deleteMessage(dialog.message, forEveryone)}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "react" && (
        <EmojiDialog
          theme={look.theme}
          label="React"
          onPick={(emoji) => {
            closeDialog();
            react(dialog.message, emoji);
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "sendFiles" && (
        <SendFilesDialog
          files={dialog.files}
          peerName={session.peerUsername}
          replyTo={target?.message.id}
          terminal={terminal}
          onSent={(message) => {
            upsert(message);
            setUnread(null);
            setTarget(null);
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "location" && (
        <LocationDialog peerName={session.peerUsername} onOpenLink={openLink} onSend={handleSubmit} onClose={closeDialog} />
      )}

      {shownFile && shownContent?.file && (
        <FileDialog
          message={shownFile}
          file={shownContent.file}
          name={shownContent.body}
          peerName={session.peerUsername}
          clock={look.clock}
          onFile={fileAction}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "starred" && (
        <StarredDialog
          peerName={session.peerUsername}
          clock={look.clock}
          onShow={(id) => {
            closeDialog();
            setSettings(false);
            jumpToMessage(id);
          }}
          onUnstar={(message) => apply(api.setStarred(message.id, false))}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "deleteChat" && (
        <DeleteChatDialog
          onClose={closeDialog}
          onDeleted={() => {
            setTarget(null);
            closeDialog();
            setSettings(false);
            void loadNewest();
          }}
        />
      )}
    </div>
  );
}
