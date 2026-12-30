// The chat interface: top bar, message area and composer, plus the message menu and
// dialogs, like desktop/src/components/Chat.tsx. In the terminal view the composer is the
// last line of the message area.
//
// It owns the loaded part of the history (older pages come in on scrolling up) and
// listens to the core for everything that is new. A dropped connection never leaves the
// chat: the core reconnects by itself.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState, Keyboard, StyleSheet, View, type ViewInstance} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {liveUntil} from '@shared/files';
import type {FileAction} from '@shared/fileStatus';
import {encodeReply, parseMessageContent} from '@shared/messageText';
import {THEMES, type Look, type Message, type MessageStatus, type PeerStatus} from '@shared/types';

import {api, errorText, on, type LoginResult, type NewFile} from '../core/api';
import {endShare, endShares, stopSharing} from '../lib/live';
import {pickFiles, pickPictures, takeWithCamera, type PickedFile} from '../lib/pick';
import {setMoving} from '../lib/transfers';
import {useBack} from '../lib/useBack';
import type {OuterCommand} from '../lib/useCommands';
import type {ComposeTarget} from '../lib/useComposer';
import {stopPlaying} from '../lib/voice';
import {useColors} from '../theme/theme';
import {Composer} from './Composer';
import {EmojiDialog} from './EmojiPicker';
import {FileDialog} from './FileDialog';
import {LiveDialog} from './LiveDialog';
import {LocationDialog} from './LocationDialog';
import {MessageList, type Unread} from './MessageList';
import {DeleteMessageDialog, MessageMenu} from './MessageMenu';
import {PinnedBar} from './PinnedBar';
import {ReactionBar, type Spot} from './ReactionRow';
import {Recorder} from './Recorder';
import {SendFilesDialog} from './SendFilesDialog';
import {SettingsPage} from './SettingsPage';
import {StarredDialog} from './StarredDialog';
import {TerminalInput} from './TerminalInput';
import {TopBar} from './TopBar';

const PAGE_SIZE = 60;
/** Bigger steps while looking for one old message. */
const JUMP_PAGE_SIZE = 500;
const SEARCH_DELAY_MS = 250;
/** The core returns at most this many matches, the newest ones. */
const MAX_MATCHES = 300;
const ERROR_MS = 6000;
/** "typing" disappears this long after the last sign of it. */
const TYPING_MS = 7000;
/** As long as the animation of a new message. */
const FRESH_MS = 400;
const FLASH_MS = 1600;

interface Props {
  session: LoginResult;
  look: Look;
  /** Start with the settings on top. */
  openSettings: boolean;
  draftRef: React.RefObject<string>;
  onLookChange: (look: Look) => void;
  onLock: () => void;
}

type Shown =
  | {kind: 'starred' | 'location'}
  | {kind: 'menu' | 'deleteMessage' | 'react' | 'file' | 'live'; message: Message}
  | {kind: 'reactions'; message: Message; at: Spot}
  | {kind: 'sendFiles'; files: PickedFile[]};

export function Chat({session, look, openSettings, draftRef, onLookChange, onLock}: Props) {
  const colors = useColors();
  const {terminal} = colors;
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
  const [searchQuery, setSearchQuery] = useState('');
  /** The messages found, the newest first, and the one the search is at. */
  const [found, setFound] = useState<{query: string; ids: string[]; at: string | null} | null>(null);
  // Goes up whenever stored messages change, so an open search runs again.
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<Shown | null>(null);
  /** The settings are open; a dialog can be on top of them. */
  const [settings, setSettings] = useState(openSettings);
  const [pinned, setPinned] = useState<Message[]>([]);
  // Goes up whenever the pinned messages may have changed.
  const [pinRevision, setPinRevision] = useState(0);
  const [unread, setUnread] = useState<Unread | null>(null);
  const [typing, setTyping] = useState(false);
  const [waiting, setWaiting] = useState(session.waiting);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => api.options().notifications);
  const [target, setTarget] = useState<ComposeTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  /** A voice message is being recorded. */
  const [recording, setRecording] = useState(false);
  /** Messages that have just arrived. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());

  // The newest list for async code, without stale closures.
  const messagesRef = useRef(messages);
  const loading = useRef<Promise<boolean> | null>(null);
  /** The message to show, while older ones are loaded to reach it. */
  const wanted = useRef('');
  const statuses = useRef(new Map<string, MessageStatus>());
  const [openedAt] = useState(() => Date.now());

  const fail = useCallback((err: unknown) => setError(errorText(err)), []);

  /** Change the list, for async code and for the screen. */
  const change = useCallback((next: (list: Message[]) => Message[]) => {
    messagesRef.current = next(messagesRef.current);
    setMessages(messagesRef.current);
  }, []);

  // Nothing is heard from a locked chat.
  useEffect(() => stopPlaying, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    if (!flashId) return;
    const timer = setTimeout(() => setFlashId(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flashId]);

  useEffect(() => {
    if (settings) Keyboard.dismiss();
  }, [settings]);

  // Ticks can arrive before the call that returns their message does, so the newest known
  // status always wins.
  const latest = useCallback((m: Message): Message => {
    const status = statuses.current.get(m.id);
    return status !== undefined && status > m.status ? {...m, status} : m;
  }, []);

  // Add by id (or replace), keeping the order of the core.
  const upsert = useCallback(
    (message: Message) => {
      const incoming = latest(message);
      const {id} = incoming;
      const known = messagesRef.current.some(m => m.id === id);
      if (!known) {
        setFresh(prev => new Set(prev).add(id));
        setTimeout(() => setFresh(prev => new Set([...prev].filter(other => other !== id))), FRESH_MS);
      }
      change(prev =>
        known
          ? prev.map(m => (m.id === id ? incoming : m))
          : prev.concat(incoming).sort((a, b) => a.timestamp - b.timestamp || (a.id < b.id ? -1 : 1)),
      );
      setRevision(r => r + 1);
    },
    [latest, change],
  );

  /** A message from the other person, or from another device of yours. */
  const receive = useCallback(
    (message: Message) => {
      upsert(message);
      if (message.direction === 'out') return;
      setTyping(false);
      // Nobody saw it come in: either the app is not on screen, or it was written before
      // the chat was opened and is only delivered now.
      if (AppState.currentState === 'active' && message.timestamp >= openedAt) return;
      setUnread(prev => {
        const first = messagesRef.current.find(m => m.id === prev?.firstId);
        return {
          firstId: first && first.timestamp <= message.timestamp ? first.id : message.id,
          lastId: message.id,
        };
      });
    },
    [upsert, openedAt],
  );

  /** Show a changed message wherever it is on screen. */
  const replace = useCallback(
    (message: Message) => {
      const changed = latest(message);
      setPinRevision(r => r + 1);
      change(prev => prev.map(m => (m.id === changed.id ? changed : m)));
      setQuoted(prev => (changed.id in prev ? {...prev, [changed.id]: changed} : prev));
      setTarget(prev => (prev?.message.id === changed.id && changed.deleted ? null : prev));
      setRevision(r => r + 1);
    },
    [latest, change],
  );

  const loadNewest = useCallback(
    async (atLeast = 0) => {
      try {
        const page = await api.listMessages(Math.max(PAGE_SIZE, atLeast));
        change(() => page.messages.map(latest));
        setHasMore(page.hasMore);
        setQuoted({});
        setLoaded(true);
        setRevision(r => r + 1);
        setPinRevision(r => r + 1);
        return page.messages;
      } catch (err) {
        fail(err);
        return [];
      }
    },
    [fail, latest, change],
  );

  // Listen first, then load, so nothing that arrives in between is missed.
  useEffect(() => {
    let alive = true;
    let typingTimer: ReturnType<typeof setTimeout> | undefined;
    const offs = [
      on.message(receive),
      on.updated(replace),
      on.status(({ids, status}) => {
        for (const id of ids) {
          if ((statuses.current.get(id) ?? 0) < status) statuses.current.set(id, status);
        }
        const changed = new Set(ids);
        change(prev => prev.map(m => (changed.has(m.id) ? latest(m) : m)));
      }),
      on.connection(({connected}) => setPeer(p => ({...p, connected, state: connected ? p.state : 'OFFLINE'}))),
      on.peerPresence(({state, lastSeen}) => {
        setPeer(p => ({...p, state, lastSeen: lastSeen ?? p.lastSeen}));
        if (state !== 'CHAT_ACTIVE') setTyping(false);
      }),
      on.typing(() => {
        setTyping(true);
        clearTimeout(typingTimer);
        typingTimer = setTimeout(() => setTyping(false), TYPING_MS);
      }),
      on.waiting(setWaiting),
    ];
    // Enough to reach the first unread message, with a few before it.
    void loadNewest(session.unreadCount + 20).then(list => {
      if (!alive) return;
      const {firstUnreadId} = session;
      if (firstUnreadId && list.some(m => m.id === firstUnreadId)) {
        setUnread({firstId: firstUnreadId, lastId: list[list.length - 1].id});
      }
      try {
        api.chatOpened();
      } catch (err) {
        fail(err);
      }
    });
    api.getPeerStatus().then(status => alive && setPeer(status), fail);
    return () => {
      alive = false;
      clearTimeout(typingTimer);
      offs.forEach(off => off());
    };
  }, [session, receive, replace, loadNewest, latest, change, fail]);

  // Leaving the app ends the current "New messages": what comes in from here on is new.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => state === 'background' && setUnread(null));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!pinRevision) return;
    let alive = true;
    api.listPinned().then(list => alive && setPinned(list), fail);
    return () => {
      alive = false;
    };
  }, [pinRevision, fail]);

  /** Load older messages, one page at a time. False when there are none. */
  const loadBefore = useCallback(
    (size: number): Promise<boolean> => {
      loading.current ??= (async () => {
        try {
          const first = messagesRef.current[0];
          if (!first) return false;
          const page = await api.listMessages(size, first);
          // The list was loaded anew in the meantime.
          if (messagesRef.current[0]?.id !== first.id) return true;
          change(prev => page.messages.map(latest).concat(prev));
          setHasMore(page.hasMore);
          return page.messages.length > 0;
        } finally {
          loading.current = null;
        }
      })();
      return loading.current;
    },
    [change, latest],
  );

  const loadOlder = useCallback(() => void loadBefore(PAGE_SIZE).catch(fail), [loadBefore, fail]);

  // Look up quoted messages that are not loaded.
  useEffect(() => {
    const known = new Set(messages.map(m => m.id));
    const missing = new Set<string>();
    for (const m of messages) {
      const id = parseMessageContent(m.content).replyToId;
      if (id && !known.has(id) && !(id in quoted)) missing.add(id);
    }
    if (!missing.size) return;
    let alive = true;
    const ids = [...missing];
    api.getMessages(ids).then(list => {
      if (!alive) return;
      const entries: Record<string, Message | null> = Object.fromEntries(ids.map(id => [id, null]));
      for (const m of list) entries[m.id] = m;
      setQuoted(prev => ({...prev, ...entries}));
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
      const isLoaded = () => messagesRef.current.some(m => m.id === id);
      try {
        while (!isLoaded() && wanted.current === id && (await loadBefore(JUMP_PAGE_SIZE)));
        if (isLoaded() && wanted.current === id) setFlashId(id);
      } catch (err) {
        fail(err);
      }
    },
    [loadBefore, fail],
  );

  // Search the whole history, shortly after typing stops, and begin at the newest match.
  const query = searchQuery.trim();
  const foundRef = useRef(found);
  const showFound = useCallback((next: typeof found) => {
    foundRef.current = next;
    setFound(next);
  }, []);
  useEffect(() => {
    if (!query) return;
    let alive = true;
    const timer = setTimeout(() => {
      api.searchMessages(query).then(matches => {
        if (!alive) return;
        const ids = matches.map(m => m.id).reverse();
        const before = foundRef.current;
        // The same search again, because messages have changed: stay where it is.
        const again = before?.query === query;
        const at = again ? (ids.find(id => id === before.at) ?? null) : (ids[0] ?? null);
        showFound({query, ids, at});
        if (at && !again) void showMessage(at);
      }, fail);
    }, SEARCH_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, revision, showMessage, showFound, fail]);

  const search = (text: string) => {
    setSearchQuery(text);
    if (!text.trim()) showFound(null);
  };

  const stepSearch = (step: 1 | -1) => {
    if (!found?.ids.length) return;
    const {ids} = found;
    const index = found.at ? ids.indexOf(found.at) + step : 0;
    const at = ids[(index + ids.length) % ids.length];
    showFound({...found, at});
    void showMessage(at);
  };

  const closeSearch = useCallback(() => {
    wanted.current = '';
    setSearchOpen(false);
    setSearchQuery('');
    showFound(null);
  }, [showFound]);

  const jumpToMessage = useCallback(
    (id: string) => {
      closeSearch();
      void showMessage(id);
    },
    [closeSearch, showMessage],
  );

  /** Send, reply or save an edit. Returns false when the text must stay. */
  const handleSubmit = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        if (target?.kind === 'edit') {
          const {replyToId} = parseMessageContent(target.message.content);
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
    [target, upsert, replace, fail],
  );

  const cancelTarget = useCallback(() => setTarget(null), []);
  const closeDialog = useCallback(() => setDialog(null), []);
  const openMenu = useCallback((message: Message) => setDialog({kind: 'menu', message}), []);
  const reply = useCallback((message: Message) => setTarget({kind: 'reply', message}), []);
  const pageRef = useRef<ViewInstance>(null);
  const openReactions = useCallback((message: Message, button: ViewInstance) => {
    pageRef.current?.measureInWindow((left, top) =>
      button.measureInWindow((x, y, width, height) =>
        setDialog({kind: 'reactions', message, at: {x: x - left + width / 2, y: y - top, height}}),
      ),
    );
  }, []);
  const openLive = useCallback((message: Message) => setDialog({kind: 'live', message}), []);
  /** Run something that changes a message, and show the result. */
  const apply = useCallback((task: Promise<Message>) => task.then(replace, fail), [replace, fail]);
  const react = useCallback(
    (message: Message, emoji: string) => void apply(api.setReaction(message.id, emoji)),
    [apply],
  );
  const sendTyping = useCallback(() => {
    try {
      api.sendTyping();
    } catch {
      // It is only a hint.
    }
  }, []);
  const fileAction = useCallback(
    (message: Message, action: FileAction) => {
      switch (action) {
        case 'show':
          setDialog({kind: 'file', message});
          break;
        case 'open':
          void api.openFile(message.id).catch(fail);
          break;
        case 'save':
          void api.saveFile(message.id).catch(fail);
          break;
        case 'go':
        case 'pause':
          void setMoving(message, action === 'go').catch(fail);
          break;
        case 'cancel':
          // It has not arrived yet, so it is taken back for both.
          setDialog(null);
          void apply(api.deleteMessage(message.id, true) as Promise<Message>);
          break;
      }
    },
    [apply, fail],
  );
  const openLink = useCallback((url: string) => void api.openLink(url).catch(fail), [fail]);

  /** Something was sent that is no text. */
  const added = (message: Message) => {
    upsert(message);
    setUnread(null);
    setTarget(null);
  };
  const sendVoice = async (file: NewFile) => {
    const message = await api.sendFile(
      file,
      target?.message.id ?? null,
      () => false,
      () => undefined,
    );
    if (message) added(message);
  };
  const closeRecorder = useCallback(() => setRecording(false), []);

  const pick = (picker: () => Promise<PickedFile[]>) => {
    if (target?.kind === 'edit') return;
    picker().then(files => files.length > 0 && setDialog({kind: 'sendFiles', files}), fail);
  };

  const copy = (text: string) => {
    Clipboard.setStringAsync(text).catch(() => setError('The text could not be copied.'));
  };

  const deleteMessage = async (message: Message, forEveryone: boolean) => {
    setDialog(null);
    try {
      const left = await api.deleteMessage(message.id, forEveryone);
      endShare(message.id);
      if (left) {
        replace(left);
      } else {
        change(prev => prev.filter(m => m.id !== message.id));
        setQuoted(prev => ({...prev, [message.id]: null}));
        setRevision(r => r + 1);
        setPinRevision(r => r + 1);
      }
      setTarget(t => (t?.message.id === message.id ? null : t));
    } catch (err) {
      fail(err);
    }
  };

  // This phone only; not synchronized.
  const changeNotifications = (enabled: boolean) => {
    setNotificationsEnabled(enabled);
    void api.setOption('notifications', enabled).catch(fail);
  };

  /** The commands (see shared/console.ts) for what there are also buttons for. */
  const runCommand = (command: OuterCommand): string | null => {
    const mine = command.name === 'edit' || command.name === 'delete';
    const theirs = command.name === 'react' || command.name === 'reply';
    const textOnly = command.name === 'edit' || command.name === 'copy';
    const last = messages.findLast(m => {
      if (textOnly && (parseMessageContent(m.content).file || liveUntil(m) !== null)) return false;
      return !m.deleted && (mine ? m.direction === 'out' : !theirs || m.direction === 'in');
    });
    switch (command.name) {
      case 'react':
      case 'reply':
      case 'edit':
      case 'delete':
      case 'pin':
      case 'star':
      case 'copy':
        if (!last) return 'There is no message for that yet.';
        if (command.name === 'react') {
          if (command.emoji) react(last, command.emoji);
          else setDialog({kind: 'react', message: last});
        } else if (command.name === 'delete') setDialog({kind: 'deleteMessage', message: last});
        else if (command.name === 'pin') void apply(api.setPinned(last.id, !last.pinned));
        else if (command.name === 'star') void apply(api.setStarred(last.id, !last.starred));
        else if (command.name === 'copy') copy(parseMessageContent(last.content).body);
        else setTarget({kind: command.name, message: last});
        return null;
      case 'search':
        setSearchOpen(true);
        search(command.query);
        return null;
      case 'view': {
        const next = THEMES[(THEMES.indexOf(look.theme) + 1) % THEMES.length];
        onLookChange({...look, theme: command.theme ?? next});
        return null;
      }
      case 'alerts': {
        const enabled = command.on ?? !notificationsEnabled;
        changeNotifications(enabled);
        return `Notifications are ${enabled ? 'on' : 'off'}.`;
      }
      case 'settings':
        setSettings(true);
        return null;
      case 'starred':
      case 'location':
        setDialog({kind: command.name});
        return null;
      case 'file':
        pick(pickFiles);
        return null;
      case 'photo':
      case 'video':
        pick(() => takeWithCamera(command.name === 'video'));
        return null;
      case 'voice':
        if (target?.kind === 'edit') cancelTarget();
        stopPlaying();
        setRecording(true);
        return null;
      case 'lock':
        onLock();
        return null;
    }
  };

  // The back button first closes what is open. The settings and dialogs do it themselves.
  useBack(target !== null, cancelTarget);
  useBack(searchOpen, closeSearch);

  const composer = {
    onSubmit: handleSubmit,
    userName: session.username,
    peerName: session.peerUsername,
    target,
    onCancelTarget: cancelTarget,
    draftRef,
    onTyping: sendTyping,
    error,
    waiting,
    onCommand: runCommand,
  };
  const recorder = recording && (
    <Recorder
      userName={session.username}
      peerName={session.peerUsername}
      target={target}
      onCancelTarget={cancelTarget}
      look={look}
      onSend={sendVoice}
      onClose={closeRecorder}
    />
  );

  /** The message of a dialog as it is now. */
  const about = dialog && 'message' in dialog ? (originals.get(dialog.message.id) ?? dialog.message) : null;
  const content = about && !about.deleted ? parseMessageContent(about.content) : null;

  return (
    <View ref={pageRef} style={[styles.chat, {backgroundColor: colors.chatBg}]}>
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
        onSearchChange={search}
        onSearchStep={stepSearch}
        onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
        onToggleNotifications={() => changeNotifications(!notificationsEnabled)}
        onThemeChange={theme => onLookChange({...look, theme})}
        onStarred={() => setDialog({kind: 'starred'})}
        onSettings={() => setSettings(true)}
        onLock={onLock}
      />

      <PinnedBar
        messages={pinned}
        onShow={jumpToMessage}
        onUnpin={message => void apply(api.setPinned(message.id, false))}
      />

      <MessageList
        // The two views have messages of very different heights.
        key={terminal ? 'terminal' : 'bubbles'}
        messages={messages}
        originals={originals}
        searchQuery={found?.query ?? ''}
        matchId={found?.at ?? null}
        loaded={loaded}
        hasMore={hasMore}
        unread={unread}
        fresh={fresh}
        userName={session.username}
        peerName={session.peerUsername}
        look={look}
        flashId={flashId}
        onLoadOlder={loadOlder}
        onMenu={openMenu}
        onReply={reply}
        onReactions={openReactions}
        onReact={react}
        onJumpToMessage={jumpToMessage}
        onOpenLink={openLink}
        onFile={fileAction}
        onLive={openLive}>
        {terminal
          ? recorder || (
              <TerminalInput {...composer} look={look} autoFocus={!settings && !searchOpen} />
            )
          : null}
      </MessageList>

      {!terminal && (recorder || <Composer {...composer} onPictures={() => pick(pickPictures)} />)}

      {settings && (
        <SettingsPage
          userName={session.username}
          peerName={session.peerUsername}
          look={look}
          onLookChange={onLookChange}
          notificationsEnabled={notificationsEnabled}
          onNotificationsChange={changeNotifications}
          onStarred={() => setDialog({kind: 'starred'})}
          onDeleted={() => {
            endShares();
            setTarget(null);
            void loadNewest();
          }}
          onShowFile={message => setDialog({kind: 'file', message})}
          onJump={id => {
            setSettings(false);
            jumpToMessage(id);
          }}
          onRestored={() => void loadNewest()}
          onClose={() => setSettings(false)}
        />
      )}

      {dialog?.kind === 'menu' && about && (
        <MessageMenu
          message={about}
          onClose={closeDialog}
          onReact={emoji => react(about, emoji)}
          onMoreReactions={() => setDialog({kind: 'react', message: about})}
          onReply={() => reply(about)}
          onCopy={() => copy(parseMessageContent(about.content).body)}
          onEdit={() => setTarget({kind: 'edit', message: about})}
          onPin={() => void apply(api.setPinned(about.id, !about.pinned))}
          onStar={() => void apply(api.setStarred(about.id, !about.starred))}
          onDelete={() => setDialog({kind: 'deleteMessage', message: about})}
          onFile={action => fileAction(about, action)}
          onLive={() => openLive(about)}
        />
      )}

      {dialog?.kind === 'deleteMessage' && about && (
        <DeleteMessageDialog
          message={about}
          onDelete={forEveryone => void deleteMessage(about, forEveryone)}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === 'reactions' && about && (
        <ReactionBar
          message={about}
          at={dialog.at}
          onClose={closeDialog}
          onReact={emoji => react(about, emoji)}
          onMore={() => setDialog({kind: 'react', message: about})}
        />
      )}

      {dialog?.kind === 'react' && about && (
        <EmojiDialog title="React" onPick={emoji => react(about, emoji)} onClose={closeDialog} />
      )}

      {dialog?.kind === 'sendFiles' && (
        <SendFilesDialog
          files={dialog.files}
          peerName={session.peerUsername}
          replyTo={target?.message.id ?? null}
          onSent={added}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === 'location' && (
        <LocationDialog
          peerName={session.peerUsername}
          onOpenLink={openLink}
          onSend={handleSubmit}
          onShared={added}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === 'live' && about && (
        <LiveDialog
          message={about}
          peerName={session.peerUsername}
          clock={look.clock}
          onOpenLink={openLink}
          onStop={() => {
            closeDialog();
            void apply(stopSharing(about.id));
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === 'file' && about && content?.file && (
        <FileDialog
          message={about}
          file={content.file}
          name={content.body}
          peerName={session.peerUsername}
          clock={look.clock}
          onFile={fileAction}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === 'starred' && (
        <StarredDialog
          peerName={session.peerUsername}
          clock={look.clock}
          onShow={id => {
            closeDialog();
            setSettings(false);
            jumpToMessage(id);
          }}
          onUnstar={message => apply(api.setStarred(message.id, false))}
          onClose={closeDialog}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({chat: {flex: 1}});
