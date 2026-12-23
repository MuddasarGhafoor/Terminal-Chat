// The chat interface: three fixed sections (top bar, message area, composer)
// plus the search bar, delete dialog and developer dialog overlays.
//
// It owns the live message list and wires the backend event stream:
//   tc:message        -> append incoming message, mark read if in chat
//   tc:status         -> upgrade outgoing tick state
//   tc:connection     -> reflect relay connectivity
//   tc:peer-presence  -> update the peer's presence in the top bar
//
// A dropped connection never leaves chat: it only flips the peer to Offline
// and the backend reconnects automatically.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, on } from "../api";
import { encodeReply } from "@shared/messageText";
import type { LoginResult, Message, PeerStatus, Theme } from "../types";
import { TopBar } from "./TopBar";
import { MessageList } from "./MessageList";
import { Composer } from "./Composer";
import { DeleteChatDialog } from "./DeleteChatDialog";

interface ChatProps {
  session: LoginResult;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onExit: () => void;
}

export function Chat({ session, theme, onThemeChange, onExit }: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [peer, setPeer] = useState<PeerStatus>({
    state: session.peerPresence,
    lastSeen: null,
    connected: session.connected,
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showDelete, setShowDelete] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<number | null>(null);

  // Briefly highlight the referenced message when a reply quote is clicked.
  const jumpToMessage = useCallback((id: string) => {
    setFlashId(id);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashId(null), 1600);
  }, []);

  useEffect(() => () => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
  }, []);

  // Merge helper: upsert by id, keep ordering by timestamp.
  const upsert = useCallback((incoming: Message) => {
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === incoming.id);
      if (idx !== -1) {
        const copy = prev.slice();
        copy[idx] = incoming;
        return copy;
      }
      const next = prev.concat(incoming);
      next.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
      return next;
    });
  }, []);

  // Initial load + presence refresh + read receipts on entry.
  useEffect(() => {
    let alive = true;
    api.listMessages().then((msgs) => {
      if (alive) setMessages(msgs);
    });
    api.getPeerStatus().then((status) => {
      if (alive) setPeer(status);
    });
    // Reflect this device's notification preference on the toggle.
    api.getNotificationsEnabled().then((enabled) => {
      if (alive) setNotificationsEnabled(enabled);
    });
    // Entering the chat marks everything read.
    void api.markRead().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Subscribe to backend events for the lifetime of the chat view.
  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    let alive = true;
    const track = (p: Promise<() => void>) =>
      p.then((fn) => {
        if (alive) unlisteners.push(fn);
        else fn();
      });

    track(
      on.message((msg) => {
        upsert(msg);
        // We are in the chat interface, so acknowledge reads immediately.
        void api.markRead().catch(() => undefined);
      })
    );
    track(
      on.status(({ ids, status }) => {
        setMessages((prev) =>
          prev.map((m) => (ids.includes(m.id) ? { ...m, status } : m))
        );
      })
    );
    track(
      on.connection(({ connected }) => {
        setPeer((p) => ({ ...p, connected, state: connected ? p.state : "OFFLINE" }));
      })
    );
    track(
      on.peerPresence(({ state, lastSeen }) => {
        setPeer((p) => ({ ...p, state, lastSeen: lastSeen ?? p.lastSeen }));
      })
    );

    return () => {
      alive = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [upsert]);

  const handleSend = useCallback(
    async (text: string) => {
      // A reply embeds a lightweight reference to the original message id in the
      // content (see lib/messageText.ts); a normal message sends the text as-is.
      const content = replyTo ? encodeReply(replyTo.id, text) : text;
      try {
        const msg = await api.sendMessage(content);
        upsert(msg);
        setReplyTo(null);
      } catch (err) {
        // Surface as a transient system bubble-free error line in dev console;
        // the message stays unsent and the user can retry.
        console.error("send failed:", err);
      }
    },
    [upsert, replyTo]
  );

  const toggleSearch = () => {
    setSearchOpen((open) => {
      if (open) setSearchQuery("");
      return !open;
    });
  };

  // Flip this device's notification preference (device-local; not synchronized).
  const toggleNotifications = useCallback(() => {
    setNotificationsEnabled((prev) => {
      const next = !prev;
      void api.setNotificationsEnabled(next).catch(() => undefined);
      return next;
    });
  }, []);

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
        onToggleSearch={toggleSearch}
        onToggleNotifications={toggleNotifications}
        onToggleTheme={() => onThemeChange(theme === "dark" ? "light" : "dark")}
        onDelete={() => setShowDelete(true)}
        onReturnToTerminal={onExit}
      />

      <MessageList
        messages={messages}
        searchQuery={searchQuery}
        peerName={session.peerUsername}
        onReply={setReplyTo}
        onJumpToMessage={jumpToMessage}
        flashId={flashId}
      />

      <Composer
        onSend={handleSend}
        theme={theme}
        peerName={session.peerUsername}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
      />

      {showDelete && (
        <DeleteChatDialog
          onClose={() => setShowDelete(false)}
          onDeleted={() => {
            setMessages([]);
            setReplyTo(null);
            setShowDelete(false);
          }}
        />
      )}
    </div>
  );
}
