import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {encodeReply, parseMessageContent} from '@shared/messageText';
import type {Message, MessageStatus, PeerStatus, PresenceState, Theme} from '@shared/types';
import {core, MessageError} from '../core/session';
import type {ThemeColors} from '../theme/theme';
import {TopBar} from './TopBar';
import {MessageList} from './MessageList';
import {Composer, type ComposeTarget} from './Composer';
import {DeleteChatDialog} from './DeleteChatDialog';
import {MessageMenu} from './MessageMenu';

const ERROR_MS = 6000;

interface Props {
  colors: ThemeColors;
  theme: Theme;
  peerName: string;
  draftRef: React.MutableRefObject<string>;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function Chat({colors, theme, peerName, draftRef, onToggleTheme, onExit}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [peer, setPeer] = useState<PeerStatus>(core.getPeerStatus());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showDelete, setShowDelete] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(core.getNotificationsEnabled());
  const [target, setTarget] = useState<ComposeTarget | null>(null);
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Ticks can arrive before the call that returns their message does, so the
  // newest known status always wins.
  const statuses = useRef(new Map<string, MessageStatus>());

  const latest = useCallback((m: Message): Message => {
    const status = statuses.current.get(m.id);
    return status !== undefined && status > m.status ? {...m, status} : m;
  }, []);

  const fail = useCallback((err: unknown) => {
    setError(err instanceof MessageError ? err.message : 'Something went wrong.');
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  const upsert = useCallback((message: Message) => {
    const incoming = latest(message);
    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === incoming.id);
      if (idx !== -1) {
        const copy = prev.slice();
        copy[idx] = incoming;
        return copy;
      }
      const next = prev.concat(incoming);
      next.sort((a, b) => a.timestamp - b.timestamp || (a.id < b.id ? -1 : 1));
      return next;
    });
  }, [latest]);

  /** Show a changed message, if it is on screen. */
  const replace = useCallback((message: Message) => {
    const changed = latest(message);
    setMessages(prev => prev.map(m => (m.id === changed.id ? changed : m)));
  }, [latest]);

  // Initial load + presence refresh.
  useEffect(() => {
    let alive = true;
    core.listMessages().then(msgs => {
      if (alive) setMessages(msgs.map(latest));
    }, fail);
    setPeer(core.getPeerStatus());
    return () => {
      alive = false;
    };
  }, [latest, fail]);

  // Subscribe to core events for the lifetime of the chat view.
  useEffect(() => {
    const unsub = [
      core.on('message', upsert),
      core.on('updated', replace),
      core.on('status', ({ids, status}: {ids: string[]; status: MessageStatus}) => {
        for (const id of ids) {
          if ((statuses.current.get(id) ?? 0) < status) statuses.current.set(id, status);
        }
        setMessages(prev => prev.map(m => (ids.includes(m.id) ? latest(m) : m)));
      }),
      core.on('connection', (connected: boolean) => {
        setPeer(p => ({...p, connected, state: connected ? p.state : ('OFFLINE' as PresenceState)}));
      }),
      core.on('peerPresence', ({state, lastSeen}: {state: PresenceState; lastSeen: number | null}) => {
        setPeer(p => ({...p, state, lastSeen: lastSeen ?? p.lastSeen}));
      }),
    ];
    return () => {
      for (const off of unsub) off();
    };
  }, [upsert, replace, latest]);

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  /** Send, reply or save an edit. Returns false when the text must stay. */
  const handleSubmit = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        if (target?.kind === 'edit') {
          const {replyToId} = parseMessageContent(target.message.content);
          const content = replyToId ? encodeReply(replyToId, text) : text;
          replace(await core.editMessage(target.message.id, content));
        } else {
          upsert(await core.sendMessage(target ? encodeReply(target.message.id, text) : text));
        }
        setTarget(null);
        setError(null);
        return true;
      } catch (err) {
        fail(err);
        return false;
      }
    },
    [target, upsert, replace, fail],
  );

  const deleteMessage = async (message: Message, forEveryone: boolean) => {
    try {
      const left = await core.deleteMessage(message.id, forEveryone);
      if (left) {
        replace(left);
      } else {
        setMessages(prev => prev.filter(m => m.id !== message.id));
      }
      setTarget(t => (t?.message.id === message.id ? null : t));
    } catch (err) {
      fail(err);
    }
  };

  const jumpToMessage = useCallback(
    (id: string) => {
      const show = () => {
        setFlashId(id);
        flashTimer.current = setTimeout(() => setFlashId(null), 1600);
      };
      if (flashTimer.current) clearTimeout(flashTimer.current);
      if (!searchOpen) {
        show();
        return;
      }
      // Search may hide the original: leave it and let the full list lay out.
      setSearchOpen(false);
      setSearchQuery('');
      flashTimer.current = setTimeout(show, 400);
    },
    [searchOpen],
  );

  const toggleSearch = () => {
    setSearchOpen(open => {
      if (open) setSearchQuery('');
      return !open;
    });
  };

  const toggleNotifications = useCallback(() => {
    setNotificationsEnabled(prev => {
      const next = !prev;
      void core.setNotificationsEnabled(next);
      return next;
    });
  }, []);

  return (
    <View style={[styles.container, {backgroundColor: colors.chatBg}]}>
      <TopBar
        colors={colors}
        peer={peer}
        peerName={peerName}
        theme={theme}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        notificationsEnabled={notificationsEnabled}
        onSearchChange={setSearchQuery}
        onToggleSearch={toggleSearch}
        onToggleNotifications={toggleNotifications}
        onToggleTheme={onToggleTheme}
        onDelete={() => setShowDelete(true)}
        onReturnToTerminal={onExit}
      />

      <MessageList
        colors={colors}
        messages={messages}
        query={searchQuery}
        peerName={peerName}
        flashId={flashId}
        onMenu={setMenuFor}
        onJumpToMessage={jumpToMessage}
      />

      <Composer
        colors={colors}
        peerName={peerName}
        target={target}
        onCancelTarget={() => setTarget(null)}
        draftRef={draftRef}
        error={error}
        onSubmit={handleSubmit}
      />

      {menuFor && (
        <MessageMenu
          colors={colors}
          message={menuFor}
          onClose={() => setMenuFor(null)}
          onReply={() => setTarget({kind: 'reply', message: menuFor})}
          onEdit={() => setTarget({kind: 'edit', message: menuFor})}
          onDelete={forEveryone => void deleteMessage(menuFor, forEveryone)}
        />
      )}

      {showDelete && (
        <DeleteChatDialog
          colors={colors}
          onClose={() => setShowDelete(false)}
          onConfirm={password => core.deleteChat(password)}
          onDeleted={() => {
            setMessages([]);
            setTarget(null);
            setShowDelete(false);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
