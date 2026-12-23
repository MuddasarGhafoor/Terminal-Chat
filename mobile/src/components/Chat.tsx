import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {encodeReply} from '@shared/messageText';
import type {Message, MessageStatus, PeerStatus, PresenceState, Theme} from '@shared/types';
import {core} from '../core/session';
import type {ThemeColors} from '../theme/theme';
import {TopBar} from './TopBar';
import {MessageList} from './MessageList';
import {Composer} from './Composer';
import {DeleteChatDialog} from './DeleteChatDialog';

interface Props {
  colors: ThemeColors;
  theme: Theme;
  peerName: string;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function Chat({colors, theme, peerName, onToggleTheme, onExit}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [peer, setPeer] = useState<PeerStatus>(core.getPeerStatus());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showDelete, setShowDelete] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(core.getNotificationsEnabled());
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const upsert = useCallback((incoming: Message) => {
    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === incoming.id);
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
    void core.listMessages().then(msgs => {
      if (alive) setMessages(msgs);
    });
    setPeer(core.getPeerStatus());
    void core.markRead();
    return () => {
      alive = false;
    };
  }, []);

  // Subscribe to core events for the lifetime of the chat view.
  useEffect(() => {
    const unsub = [
      core.on('message', msg => {
        upsert(msg);
        void core.markRead();
      }),
      core.on('status', ({ids, status}: {ids: string[]; status: MessageStatus}) => {
        setMessages(prev => prev.map(m => (ids.includes(m.id) ? {...m, status} : m)));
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
  }, [upsert]);

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  const handleSend = useCallback(
    async (text: string) => {
      const content = replyTo ? encodeReply(replyTo.id, text) : text;
      try {
        const msg = await core.sendMessage(content);
        upsert(msg);
        setReplyTo(null);
      } catch {
        // The message stays stored locally as pending and re-sends on reconnect.
      }
    },
    [replyTo, upsert],
  );

  const jumpToMessage = useCallback((id: string) => {
    setFlashId(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1600);
  }, []);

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
        onReply={setReplyTo}
        onJumpToMessage={jumpToMessage}
      />

      <Composer
        colors={colors}
        peerName={peerName}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSend={handleSend}
      />

      {showDelete && (
        <DeleteChatDialog
          colors={colors}
          onClose={() => setShowDelete(false)}
          onConfirm={password => core.deleteChat(password)}
          onDeleted={() => {
            setMessages([]);
            setReplyTo(null);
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
