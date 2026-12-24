import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent} from 'react-native';
import {ChevronDown} from 'lucide-react-native';
import {parseMessageContent} from '@shared/messageText';
import type {LineStyle, Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {formatDateSeparator, isDifferentDay} from '../lib/format';
import {MessageBubble} from './MessageBubble';
import {ScrollBar} from './ScrollBar';

/** The messages below the "New messages" line. */
export interface Unread {
  firstId: string;
  lastId: string;
}

interface Props {
  colors: ThemeColors;
  messages: Message[];
  query: string;
  userName: string;
  peerName: string;
  /** How a line of the terminal view starts. */
  lineStyle: LineStyle;
  /** What comes right below the newest message. */
  children?: React.ReactNode;
  flashId: string | null;
  unread: Unread | null;
  /** Ids of messages that have just arrived. */
  fresh: ReadonlySet<string>;
  onMenu: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onJumpToMessage: (id: string) => void;
}

/** Closer to the end than this counts as being there. */
const END_DISTANCE = 80;
/** Space above the "New messages" line when it is scrolled to. */
const LINE_MARGIN = 40;

const isAfter = (a: Message, b: Message) =>
  a.timestamp > b.timestamp || (a.timestamp === b.timestamp && a.id > b.id);

/** Moves a message into place when it has just arrived. */
function Arrive({fresh, children}: {fresh: boolean; children: React.ReactNode}) {
  const progress = useRef(new Animated.Value(fresh ? 0 : 1)).current;
  useEffect(() => {
    Animated.timing(progress, {toValue: 1, duration: 200, useNativeDriver: true}).start();
  }, [progress]);
  const translateY = progress.interpolate({inputRange: [0, 1], outputRange: [10, 0]});
  return <Animated.View style={{opacity: progress, transform: [{translateY}]}}>{children}</Animated.View>;
}

export function MessageList({
  colors,
  messages,
  query,
  userName,
  peerName,
  lineStyle,
  children,
  flashId,
  unread,
  fresh,
  onMenu,
  onReact,
  onJumpToMessage,
}: Props) {
  const scrollRef = useRef<ScrollView>(null);
  const rowY = useRef<Map<string, number>>(new Map());
  const stickToBottom = useRef(true);
  const scrollY = useRef(new Animated.Value(0)).current;
  const [contentHeight, setContentHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [atEnd, setAtEnd] = useState(true);
  // The newest message that was on screen; later ones are counted.
  const seen = useRef<Message | null>(null);
  // The last of the new messages that were already shown from the line on.
  const begun = useRef<string | undefined>(undefined);
  const last = messages[messages.length - 1];

  const reachedEnd = (end: boolean) => {
    stickToBottom.current = end;
    if (end && last) seen.current = last;
    setAtEnd(end);
  };

  const byId = useMemo(() => {
    const map = new Map<string, Message>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(m => parseMessageContent(m.content).body.toLowerCase().includes(q));
  }, [messages, query]);

  // Scroll to the flashed (jumped-to) message.
  useEffect(() => {
    if (!flashId) return;
    const y = rowY.current.get(flashId);
    if (y !== undefined) {
      stickToBottom.current = false;
      setAtEnd(false);
      scrollRef.current?.scrollTo({y: Math.max(0, y - 60), animated: true});
    }
  }, [flashId]);

  // Whoever sends something wants to see it.
  useEffect(() => {
    if (!last || last.direction !== 'out' || !fresh.has(last.id)) return;
    stickToBottom.current = true;
    scrollRef.current?.scrollToEnd({animated: true});
  }, [last, fresh]);

  // Begin at the "New messages" line when they do not all fit.
  useEffect(() => {
    if (!unread || !viewportHeight || !stickToBottom.current) return;
    if (unread.lastId !== last?.id || unread.lastId === begun.current) return;
    const y = rowY.current.get(unread.firstId);
    if (y === undefined || contentHeight - y + LINE_MARGIN <= viewportHeight) return;
    begun.current = unread.lastId;
    stickToBottom.current = false;
    seen.current = messages[messages.findIndex(m => m.id === unread.firstId) - 1] ?? null;
    setAtEnd(false);
    scrollRef.current?.scrollTo({y: Math.max(0, y - LINE_MARGIN), animated: false});
  }, [unread, contentHeight, viewportHeight, messages, last]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
    const end = distance < END_DISTANCE;
    if (end && !stickToBottom.current) begun.current = last?.id;
    reachedEnd(end);
    scrollY.setValue(contentOffset.y);
  };

  const onContentSizeChange = (_w: number, h: number) => {
    setContentHeight(h);
    if (stickToBottom.current) {
      scrollRef.current?.scrollToEnd({animated: false});
      reachedEnd(true);
    }
  };

  const onRowLayout = (id: string, e: LayoutChangeEvent) => {
    rowY.current.set(id, e.nativeEvent.layout.y);
  };

  const newBelow = atEnd
    ? 0
    : messages.filter(m => m.direction === 'in' && (!seen.current || isAfter(m, seen.current))).length;

  const resolveOriginal = (id: string) => byId.get(id);

  return (
    <View style={{flex: 1, backgroundColor: colors.chatBg}}>
    <ScrollView
      ref={scrollRef}
      style={{flex: 1, backgroundColor: colors.chatBg}}
      contentContainerStyle={styles.content}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      onLayout={e => {
        setViewportHeight(e.nativeEvent.layout.height);
        // The keyboard came or went.
        if (stickToBottom.current) scrollRef.current?.scrollToEnd({animated: false});
      }}
      onContentSizeChange={onContentSizeChange}
      keyboardShouldPersistTaps="handled">
      {filtered.length === 0 && (
        <Text
          style={[
            styles.empty,
            {color: colors.fgFaint, fontFamily: colors.font},
            colors.terminal && styles.emptyPlain,
          ]}>
          {query.trim() ? 'No messages match your search.' : 'No messages yet. Say hello, end-to-end encrypted.'}
        </Text>
      )}

      {filtered.map((msg, i) => {
        const prev = filtered[i - 1];
        const showSeparator =
          !(colors.terminal && lineStyle === 'full') &&
          (!prev || isDifferentDay(prev.timestamp, msg.timestamp));
        return (
          <View key={msg.id} onLayout={e => onRowLayout(msg.id, e)}>
            {showSeparator && (
              <View style={[styles.separator, colors.terminal && styles.separatorPlain]}>
                <Text
                  style={[
                    styles.separatorText,
                    {color: colors.fgDim, fontFamily: colors.font},
                    colors.terminal ? styles.separatorTextPlain : {backgroundColor: colors.bgPanel},
                  ]}>
                  {formatDateSeparator(msg.timestamp)}
                </Text>
              </View>
            )}
            {msg.id === unread?.firstId && (
              <View style={styles.newLine}>
                <View style={[styles.newRule, {backgroundColor: colors.accent}]} />
                <Text style={[styles.newText, {color: colors.accent}]}>New messages</Text>
                <View style={[styles.newRule, {backgroundColor: colors.accent}]} />
              </View>
            )}
            <Arrive fresh={fresh.has(msg.id)}>
              <MessageBubble
                colors={colors}
                message={msg}
                userName={userName}
                peerName={peerName}
                lineStyle={lineStyle}
                query={query}
                flash={msg.id === flashId}
                resolveOriginal={resolveOriginal}
                onMenu={onMenu}
                onReact={onReact}
                onJumpToMessage={onJumpToMessage}
              />
            </Arrive>
          </View>
        );
      })}
      {children}
    </ScrollView>
    <ScrollBar
      scrollY={scrollY}
      contentHeight={contentHeight}
      viewportHeight={viewportHeight}
      color={colors.fgFaint}
    />
    {!atEnd && (
      <Pressable
        style={[styles.jump, {backgroundColor: colors.bgElevated, borderColor: colors.border}]}
        onPress={() => scrollRef.current?.scrollToEnd({animated: true})}
        accessibilityLabel={newBelow ? `Newest messages, ${newBelow} new` : 'Newest messages'}>
        <ChevronDown size={22} color={colors.fgDim} />
        {newBelow > 0 && (
          <View style={[styles.jumpCount, {backgroundColor: colors.accent}]}>
            <Text style={[styles.jumpText, {color: colors.accentFg}]}>{newBelow > 99 ? '99+' : newBelow}</Text>
          </View>
        )}
      </Pressable>
    )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingVertical: 12,
  },
  emptyPlain: {
    textAlign: 'left',
    marginTop: 0,
    marginBottom: 6,
    paddingHorizontal: 14,
  },
  empty: {
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
    paddingHorizontal: 24,
  },
  separator: {
    alignItems: 'center',
    marginVertical: 12,
  },
  separatorPlain: {
    alignItems: 'flex-start',
    marginTop: 8,
    marginBottom: 2,
    paddingHorizontal: 14,
  },
  separatorTextPlain: {paddingHorizontal: 0, paddingVertical: 0},
  separatorText: {
    fontSize: 12,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    overflow: 'hidden',
    textTransform: 'uppercase',
  },
  newLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 10,
    paddingHorizontal: 12,
  },
  newRule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  newText: {
    fontSize: 12,
    fontWeight: '600',
  },
  jump: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  jumpCount: {
    position: 'absolute',
    top: -7,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
