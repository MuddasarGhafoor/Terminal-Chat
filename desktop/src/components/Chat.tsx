// The chat interface: three fixed sections (top bar, message area, composer)
// plus the message menu and dialogs.
//
// It owns the loaded part of the history (older pages come in on scrolling up)
// and wires the backend event stream:
//   tc:message        -> append a message
//   tc:updated        -> replace an edited or deleted message
//   tc:status         -> upgrade outgoing tick state
//   tc:connection     -> reflect relay connectivity
//   tc:peer-presence  -> update the peer's presence in the top bar
//
// A dropped connection never leaves chat: the backend reconnects by itself.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText, on } from "../api";
import { encodeReply, parseMessageContent } from "@shared/messageText";
import type { ComposeTarget, LoginResult, Message, MessageStatus, PeerStatus, Theme } from "../types";
import { TopBar } from "./TopBar";
import { MessageList } from "./MessageList";
import { MessageMenu, type MenuPosition } from "./MessageMenu";
import { Composer } from "./Composer";
import { DeleteChatDialog } from "./DeleteChatDialog";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { SettingsDialog } from "./SettingsDialog";

const PAGE_SIZE = 60;
/** Bigger steps while looking for one old message. */
const JUMP_PAGE_SIZE = 500;
const SEARCH_DELAY_MS = 200;
const ERROR_MS = 6000;

interface ChatProps {
  session: LoginResult;
  theme: Theme;
  autoLock: number;
  draftRef: React.MutableRefObject<string>;
  onThemeChange: (theme: Theme) => void;
  onAutoLockChange: (minutes: number) => void;
  onExit: () => void;
}

type Dialog = { kind: "settings" | "deleteChat" } | { kind: "deleteMessage"; message: Message };

export function Chat({
  session,
  theme,
  autoLock,
  draftRef,
  onThemeChange,
  onAutoLockChange,
  onExit,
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
  const [results, setResults] = useState<Message[] | null>(null);
  // Goes up whenever stored messages change, so an open search runs again.
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<{ message: Message; at: MenuPosition } | null>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [target, setTarget] = useState<ComposeTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  // The newest list for async code, without stale closures.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const loadingOlder = useRef(false);
  const statuses = useRef(new Map<string, MessageStatus>());

  const fail = useCallback((err: unknown) => setError(errorText(err)), []);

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

  /** Show a changed message wherever it is on screen. */
  const replace = useCallback((message: Message) => {
    const changed = latest(message);
    const swap = (list: Message[]) => list.map((m) => (m.id === changed.id ? changed : m));
    setMessages(swap);
    setQuoted((prev) => (changed.id in prev ? { ...prev, [changed.id]: changed } : prev));
    setRevision((r) => r + 1);
  }, [latest]);

  const loadNewest = useCallback(async () => {
    try {
      const page = await api.listMessages(PAGE_SIZE);
      setMessages(page.messages.map(latest));
      setHasMore(page.hasMore);
      setQuoted({});
      setLoaded(true);
      setRevision((r) => r + 1);
    } catch (err) {
      fail(err);
    }
  }, [fail, latest]);

  // Subscribe first, then load, so nothing that arrives in between is missed.
  useEffect(() => {
    let alive = true;
    const subscriptions = Promise.all([
      on.message(upsert),
      on.updated(replace),
      on.status(({ ids, status }) => {
        const changed = new Set(ids);
        for (const id of ids) {
          if ((statuses.current.get(id) ?? 0) < status) statuses.current.set(id, status);
        }
        const upgrade = (list: Message[]) =>
          list.map((m) => (changed.has(m.id) && m.status < status ? { ...m, status } : m));
        setMessages(upgrade);
        setResults((prev) => prev && upgrade(prev));
      }),
      on.connection(({ connected }) => {
        setPeer((p) => ({ ...p, connected, state: connected ? p.state : "OFFLINE" }));
      }),
      on.peerPresence(({ state, lastSeen }) => {
        setPeer((p) => ({ ...p, state, lastSeen: lastSeen ?? p.lastSeen }));
      }),
    ]);
    void subscriptions.then(() => {
      if (!alive) return;
      void loadNewest();
      api.getPeerStatus().then((status) => alive && setPeer(status), fail);
      api.getNotificationsEnabled().then((on) => alive && setNotificationsEnabled(on), fail);
    });
    return () => {
      alive = false;
      void subscriptions.then((fns) => fns.forEach((fn) => fn()));
    };
  }, [upsert, replace, loadNewest, fail]);

  const loadOlder = useCallback(async () => {
    if (loadingOlder.current || !messagesRef.current.length) return;
    loadingOlder.current = true;
    try {
      const page = await api.listMessages(PAGE_SIZE, messagesRef.current[0]);
      setMessages((prev) => page.messages.concat(prev));
      setHasMore(page.hasMore);
    } catch (err) {
      fail(err);
    } finally {
      loadingOlder.current = false;
    }
  }, [fail]);

  // Look up quoted messages that are not loaded.
  const shown = results ?? messages;
  useEffect(() => {
    const known = new Set(messages.map((m) => m.id));
    const missing = new Set<string>();
    for (const m of shown) {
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
  }, [shown, messages, quoted, fail]);

  const originals = useMemo(() => {
    const map = new Map(Object.entries(quoted));
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages, quoted]);

  // Search the whole history in the backend, shortly after typing stops.
  const query = searchQuery.trim();
  useEffect(() => {
    if (!query) {
      setResults(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      api.searchMessages(query).then((found) => alive && setResults(found), fail);
    }, SEARCH_DELAY_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query, revision, fail]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    setResults(null);
  }, []);

  /** Show one message in the chat, loading older pages until it is there. */
  const jumpToMessage = useCallback(
    async (id: string) => {
      closeSearch();
      if (loadingOlder.current) return;
      loadingOlder.current = true;
      try {
        let list = messagesRef.current;
        let more = list.length > 0;
        while (more && !list.some((m) => m.id === id)) {
          const page = await api.listMessages(JUMP_PAGE_SIZE, list[0]);
          list = page.messages.concat(list);
          more = page.hasMore;
          const older = page.messages;
          setMessages((prev) => older.concat(prev));
          setHasMore(page.hasMore);
        }
        if (list.some((m) => m.id === id)) setFlashId(id);
      } catch (err) {
        fail(err);
      } finally {
        loadingOlder.current = false;
      }
    },
    [closeSearch, fail]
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
  const openMenu = useCallback((message: Message, at: MenuPosition) => setMenu({ message, at }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeDialog = useCallback(() => setDialog(null), []);
  const openLink = useCallback((url: string) => void api.openLink(url).catch(fail), [fail]);

  const copy = (message: Message) => {
    const selected = window.getSelection()?.toString();
    const text = selected || parseMessageContent(message.content).body;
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
      }
      setTarget((t) => (t?.message.id === message.id ? null : t));
    } catch (err) {
      fail(err);
    }
  };

  // Flip this device's notification preference (device-local; not synchronized).
  const toggleNotifications = () => {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    void api.setNotificationsEnabled(next).catch(fail);
  };

  return (
    <div className="chat">
      <TopBar
        peer={peer}
        peerName={session.peerUsername}
        theme={theme}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        notificationsEnabled={notificationsEnabled}
        onSearchChange={setSearchQuery}
        onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
        onToggleNotifications={toggleNotifications}
        onToggleTheme={() => onThemeChange(theme === "dark" ? "light" : "dark")}
        onSettings={() => setDialog({ kind: "settings" })}
        onDelete={() => setDialog({ kind: "deleteChat" })}
        onReturnToTerminal={onExit}
      />

      {/* Search results are a different list, so they start with a fresh
          scroll position. */}
      <MessageList
        key={results ? "search" : "chat"}
        messages={shown}
        originals={originals}
        searchQuery={results ? query : ""}
        loaded={loaded}
        hasMore={hasMore && !results}
        peerName={session.peerUsername}
        flashId={flashId}
        onLoadOlder={loadOlder}
        onReply={handleReply}
        onMenu={openMenu}
        onJumpToMessage={jumpToMessage}
        onOpenLink={openLink}
      />

      <Composer
        onSubmit={handleSubmit}
        theme={theme}
        peerName={session.peerUsername}
        target={target}
        onCancelTarget={cancelTarget}
        draftRef={draftRef}
        error={error}
      />

      {menu && (
        <MessageMenu
          message={menu.message}
          at={menu.at}
          onClose={closeMenu}
          onShowInChat={results ? () => void jumpToMessage(menu.message.id) : null}
          onReply={() => handleReply(menu.message)}
          onCopy={() => copy(menu.message)}
          onEdit={() => setTarget({ kind: "edit", message: menu.message })}
          onDelete={() => setDialog({ kind: "deleteMessage", message: menu.message })}
        />
      )}

      {dialog?.kind === "deleteMessage" && (
        <DeleteMessageDialog
          message={dialog.message}
          onDelete={(forEveryone) => void deleteMessage(dialog.message, forEveryone)}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "settings" && (
        <SettingsDialog
          autoLock={autoLock}
          onAutoLockChange={onAutoLockChange}
          onRestored={loadNewest}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "deleteChat" && (
        <DeleteChatDialog
          onClose={closeDialog}
          onDeleted={() => {
            setTarget(null);
            closeDialog();
            void loadNewest();
          }}
        />
      )}
    </div>
  );
}
