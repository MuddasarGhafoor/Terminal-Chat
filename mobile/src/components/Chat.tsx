import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, StyleSheet, View} from 'react-native';
import {encodeReply, parseMessageContent} from '@shared/messageText';
import type {Look, Message, MessageStatus, PeerStatus, PresenceState} from '@shared/types';
import {core, errorText} from '../core/session';
import type {ThemeColors} from '../theme/theme';
import {TopBar} from './TopBar';
import {MessageList, type Unread} from './MessageList';
import {Composer, type ComposeTarget} from './Composer';
import {DeleteChatDialog} from './DeleteChatDialog';
import {MessageMenu} from './MessageMenu';
import {PinnedBar} from './PinnedBar';
import {SettingsDialog} from './SettingsDialog';
import {StarredDialog} from './StarredDialog';

const ERROR_MS = 6000;
/** "typing" disappears this long after the last sign of it. */
const TYPING_MS = 7000;
/** As long as the animation of a new message. */
const FRESH_MS = 400;

interface Props {
  colors: ThemeColors;
  look: Look;
  peerName: string;
  /** The first message that came in since the chat was last open. */
  firstUnreadId: string | null;
  draftRef: React.MutableRefObject<string>;
  onLookChange: (look: Look) => void;
  onExit: () => void;
}

export function Chat({colors, look, peerName, firstUnreadId, draftRef, onLookChange, onExit}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [peer, setPeer] = useState<PeerStatus>(core.getPeerStatus());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dialog, setDialog] = useState<'settings' | 'starred' | 'deleteChat' | null>(null);
  const [pinned, setPinned] = useState<Message[]>([]);
  const [typing, setTyping] = useState(false);
  const [unread, setUnread] = useState<Unread | null>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(core.getNotificationsEnabled());
  const [target, setTarget] = useState<ComposeTarget | null>(null);
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Ticks can arrive before the call that returns their message does, so the
  // newest known status always wins.
  const statuses = useRef(new Map<string, MessageStatus>());
  const fresh = useRef(new Set<string>());
  const openedAt = useRef(Date.now());
  // The newest list for async code, without stale closures.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const latest = useCallback((m: Message): Message => {
    const status = statuses.current.get(m.id);
    return status !== undefined && status > m.status ? {...m, status} : m;
  }, []);

  const fail = useCallback((err: unknown) => {
    setError(errorText(err));
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  const upsert = useCallback((message: Message) => {
    const incoming = latest(message);
    if (!messagesRef.current.some(m => m.id === incoming.id)) {
      fresh.current.add(incoming.id);
      setTimeout(() => fresh.current.delete(incoming.id), FRESH_MS);
    }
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

  const receive = useCallback((message: Message) => {
    upsert(message);
    if (message.direction === 'out') return;
    setTyping(false);
    // Nobody saw it come in: the app is not on screen, or it was written before
    // the chat was opened and is only delivered now.
    if (AppState.currentState === 'active' && message.timestamp >= openedAt.current) return;
    setUnread(prev => {
      const first = messagesRef.current.find(m => m.id === prev?.firstId);
      return {
        firstId: first && first.timestamp <= message.timestamp ? first.id : message.id,
        lastId: message.id,
      };
    });
  }, [upsert]);

  const loadPinned = useCallback(() => {
    core.listPinned().then(setPinned, fail);
  }, [fail]);

  /** Show a changed message, if it is on screen. */
  const replace = useCallback((message: Message) => {
    const changed = latest(message);
    loadPinned();
    setMessages(prev => prev.map(m => (m.id === changed.id ? changed : m)));
  }, [latest, loadPinned]);

  // Initial load + presence refresh.
  useEffect(() => {
    let alive = true;
    core
      .listMessages()
      .then(msgs => {
        if (!alive) return undefined;
        setMessages(msgs.map(latest));
        if (firstUnreadId && msgs.some(m => m.id === firstUnreadId)) {
          setUnread({firstId: firstUnreadId, lastId: msgs[msgs.length - 1].id});
        }
        loadPinned();
        return core.chatOpened();
      })
      .catch(fail);
    setPeer(core.getPeerStatus());
    return () => {
      alive = false;
    };
  }, [latest, loadPinned, fail, firstUnreadId]);

  // Leaving the app ends the current "New messages": what comes in from here on
  // is new.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') setUnread(null);
    });
    return () => subscription.remove();
  }, []);

  // Subscribe to core events for the lifetime of the chat view.
  useEffect(() => {
    let typingTimer = setTimeout(() => undefined, 0);
    const unsub = [
      core.on('message', receive),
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
        if (state !== 'CHAT_ACTIVE') setTyping(false);
      }),
      core.on('typing', () => {
        setTyping(true);
        clearTimeout(typingTimer);
        typingTimer = setTimeout(() => setTyping(false), TYPING_MS);
      }),
    ];
    return () => {
      clearTimeout(typingTimer);
      for (const off of unsub) off();
    };
  }, [receive, replace, latest]);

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
    [target, upsert, replace, fail],
  );

  /** Run something that changes a message, and show the result. */
  const apply = useCallback((change: Promise<Message>) => change.then(replace, fail), [replace, fail]);
  const react = useCallback(
    (message: Message, emoji: string) => void apply(core.setReaction(message.id, emoji)),
    [apply],
  );

  const deleteMessage = async (message: Message, forEveryone: boolean) => {
    try {
      const left = await core.deleteMessage(message.id, forEveryone);
      if (left) {
        replace(left);
      } else {
        setMessages(prev => prev.filter(m => m.id !== message.id));
        loadPinned();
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
        typing={typing}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        notificationsEnabled={notificationsEnabled}
        onSearchChange={setSearchQuery}
        onToggleSearch={toggleSearch}
        onToggleNotifications={toggleNotifications}
        onStarred={() => setDialog('starred')}
        onSettings={() => setDialog('settings')}
        onReturnToTerminal={onExit}
      />

      <PinnedBar
        colors={colors}
        messages={pinned}
        onShow={jumpToMessage}
        onUnpin={message => void apply(core.setPinned(message.id, false))}
      />

      <MessageList
        colors={colors}
        messages={messages}
        query={searchQuery}
        peerName={peerName}
        flashId={flashId}
        unread={searchQuery.trim() ? null : unread}
        fresh={fresh.current}
        onMenu={setMenuFor}
        onReact={react}
        onJumpToMessage={jumpToMessage}
      />

      <Composer
        colors={colors}
        peerName={peerName}
        target={target}
        onCancelTarget={() => setTarget(null)}
        draftRef={draftRef}
        onTyping={() => core.sendTyping()}
        error={error}
        onSubmit={handleSubmit}
      />

      {menuFor && (
        <MessageMenu
          colors={colors}
          message={menuFor}
          onClose={() => setMenuFor(null)}
          onReact={emoji => react(menuFor, emoji)}
          onPin={() => void apply(core.setPinned(menuFor.id, !menuFor.pinned))}
          onStar={() => void apply(core.setStarred(menuFor.id, !menuFor.starred))}
          onReply={() => setTarget({kind: 'reply', message: menuFor})}
          onEdit={() => setTarget({kind: 'edit', message: menuFor})}
          onDelete={forEveryone => void deleteMessage(menuFor, forEveryone)}
        />
      )}

      {dialog === 'settings' && (
        <SettingsDialog
          colors={colors}
          look={look}
          onLookChange={onLookChange}
          onDeleteChat={() => setDialog('deleteChat')}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'starred' && (
        <StarredDialog
          colors={colors}
          peerName={peerName}
          messages={messages.filter(m => m.starred).reverse()}
          onShow={id => {
            setDialog(null);
            jumpToMessage(id);
          }}
          onUnstar={message => void apply(core.setStarred(message.id, false))}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'deleteChat' && (
        <DeleteChatDialog
          colors={colors}
          onClose={() => setDialog(null)}
          onConfirm={password => core.deleteChat(password)}
          onDeleted={() => {
            setMessages([]);
            setPinned([]);
            setTarget(null);
            setDialog(null);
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
