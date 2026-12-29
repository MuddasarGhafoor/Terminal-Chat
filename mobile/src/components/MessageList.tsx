// The messages with day separators. The list starts at its end, so the newest message
// stays in view by itself when something changes, and older pages that load above move
// nothing. A button counts new messages while somebody reads further up, and leads down.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {ChevronDown} from 'lucide-react-native';
import {formatDateSeparator, isDifferentDay} from '@shared/format';
import {parseMessageContent} from '@shared/messageText';
import type {Look, Message} from '@shared/types';

import {useColors} from '../theme/theme';
import {GrowContext} from './LongText';
import {MessageBubble, type BubbleActions} from './MessageBubble';

/** Messages that came in while nobody was looking. */
export interface Unread {
  /** The "New messages" line is above this one. */
  firstId: string;
  lastId: string;
}

interface Props extends BubbleActions {
  messages: Message[];
  /** Quoted messages by id; null = no longer stored. */
  originals: ReadonlyMap<string, Message | null>;
  /** Marked in the messages; empty when nothing is searched. */
  searchQuery: string;
  /** The match that is looked at. */
  matchId: string | null;
  /** The first page has arrived. */
  loaded: boolean;
  hasMore: boolean;
  unread: Unread | null;
  /** Ids of messages that have just arrived. */
  fresh: ReadonlySet<string>;
  userName: string;
  peerName: string;
  look: Look;
  /** What comes right below the newest message. */
  children?: React.ReactElement | null;
  /** Message to scroll to and highlight for a moment. */
  flashId: string | null;
  onLoadOlder: () => void;
}

/** Closer to the end than this counts as being there. */
const END_DISTANCE = 80;
/** Space above the "New messages" line when it is scrolled to. */
const LINE_MARGIN = 40;
/** The bar disappears this long after the last scrolling. */
const BAR_MS = 1200;
const MIN_BAR = 28;

const isAfter = (a: Message, b: Message) =>
  a.timestamp > b.timestamp || (a.timestamp === b.timestamp && a.id > b.id);

/** Moves a message into place when it has just arrived. */
function Arrive({fresh, children}: {fresh: boolean; children: React.ReactNode}) {
  const [progress] = useState(() => new Animated.Value(fresh ? 0 : 1));
  useEffect(() => {
    Animated.timing(progress, {toValue: 1, duration: 200, useNativeDriver: true}).start();
  }, [progress]);
  const translateY = progress.interpolate({inputRange: [0, 1], outputRange: [10, 0]});
  return <Animated.View style={{opacity: progress, transform: [{translateY}]}}>{children}</Animated.View>;
}

export function MessageList({
  messages,
  originals,
  searchQuery,
  matchId,
  loaded,
  hasMore,
  unread,
  fresh,
  userName,
  peerName,
  look,
  children,
  flashId,
  onLoadOlder,
  ...actions
}: Props) {
  const colors = useColors();
  const {terminal} = colors;
  const list = useRef<FlatList<Message>>(null);
  const offset = useRef(0);
  const [atEnd, setAtEnd] = useState(true);
  /** The newest message that was on screen; later ones are counted. */
  const [seen, setSeen] = useState<Message | null>(null);
  // The last of the new messages that were already shown from the line on.
  const begun = useRef<string | null>(null);
  /** The newest first. */
  const data = useMemo(() => [...messages].reverse(), [messages]);
  const last = data[0];

  // --- the bar at the side ---------------------------------------------------------------
  const [barTop] = useState(() => new Animated.Value(0));
  const [barShown] = useState(() => new Animated.Value(0));
  const [barHeight, setBarHeight] = useState(0);
  const barTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(barTimer.current), []);

  const reached = (end: boolean) => {
    if (end !== atEnd) setAtEnd(end);
    if (end && last && seen?.id !== last.id) setSeen(last);
  };

  const onScroll = ({nativeEvent}: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, contentSize, layoutMeasurement} = nativeEvent;
    offset.current = contentOffset.y;
    const end = contentOffset.y < END_DISTANCE;
    if (end && !atEnd) begun.current = last?.id ?? null;
    reached(end);

    const room = contentSize.height - layoutMeasurement.height;
    if (room < 1) return;
    const height = Math.max(MIN_BAR, layoutMeasurement.height ** 2 / contentSize.height);
    if (Math.abs(height - barHeight) > 2) setBarHeight(height);
    barTop.setValue((1 - Math.max(0, Math.min(1, contentOffset.y / room))) * (layoutMeasurement.height - height));
    Animated.timing(barShown, {toValue: 1, duration: 100, useNativeDriver: true}).start();
    clearTimeout(barTimer.current);
    barTimer.current = setTimeout(
      () => Animated.timing(barShown, {toValue: 0, duration: 400, useNativeDriver: true}).start(),
      BAR_MS,
    );
  };

  const toEnd = (animated: boolean) => list.current?.scrollToOffset({offset: 0, animated});

  // Whoever sends something wants to see it, and whoever is at the end stays there.
  const lastId = last?.id;
  useEffect(() => {
    if (!last) return;
    const mine = last.direction === 'out' && fresh.has(last.id);
    if (!atEnd && !mine) return;
    setSeen(last);
    if (offset.current > 0) toEnd(true);
    // Only when there is a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId]);

  // Begin at the "New messages" line when they do not all fit.
  useEffect(() => {
    if (!unread || !atEnd || unread.lastId !== lastId || begun.current === lastId) return;
    const index = data.findIndex(m => m.id === unread.firstId);
    if (index < 0) return;
    begun.current = lastId;
    setSeen(data[index + 1] ?? null);
    // The line is at the top of the message, which is the far end in this list.
    list.current?.scrollToIndex({index, viewPosition: 1, viewOffset: LINE_MARGIN, animated: false});
  }, [unread, data, lastId, atEnd]);

  // Go to the message that somebody looks for.
  const wanted = useRef<number | null>(null);
  useEffect(() => {
    if (!flashId) return;
    const index = data.findIndex(m => m.id === flashId);
    if (index < 0) return;
    wanted.current = index;
    list.current?.scrollToIndex({index, viewPosition: 0.5, animated: false});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashId]);

  const newBelow = atEnd ? 0 : data.filter(m => m.direction === 'in' && (!seen || isAfter(m, seen))).length;

  const grow = useCallback(
    (by: number) => list.current?.scrollToOffset({offset: offset.current + by, animated: false}),
    [],
  );

  const renderItem = ({item, index}: {item: Message; index: number}) => {
    const before = data[index + 1];
    const {replyToId} = parseMessageContent(item.content);
    return (
      <View>
        {(!before || isDifferentDay(before.timestamp, item.timestamp)) && (
          <View style={[styles.day, terminal && styles.dayPlain]}>
            <Text
              style={[
                styles.dayText,
                {color: colors.fgDim, fontFamily: colors.font},
                !terminal && [styles.dayPill, {backgroundColor: colors.bgPanel}],
              ]}>
              {formatDateSeparator(item.timestamp)}
            </Text>
          </View>
        )}
        {item.id === unread?.firstId && (
          <View style={styles.news}>
            <View style={[styles.newsLine, {backgroundColor: colors.accent}]} />
            <Text style={{color: colors.accent, fontSize: 12.5, fontFamily: colors.font}}>New messages</Text>
            <View style={[styles.newsLine, {backgroundColor: colors.accent}]} />
          </View>
        )}
        <Arrive fresh={fresh.has(item.id)}>
          <MessageBubble
            {...actions}
            message={item}
            original={replyToId ? originals.get(replyToId) : undefined}
            searchQuery={searchQuery}
            userName={userName}
            peerName={peerName}
            look={look}
            match={item.id === matchId}
            flash={item.id === flashId}
          />
        </Arrive>
      </View>
    );
  };

  return (
    <View style={styles.fill}>
      <GrowContext.Provider value={grow}>
        <FlatList
          ref={list}
          inverted
          data={data}
          keyExtractor={message => message.id}
          renderItem={renderItem}
          // What is below the messages is above them in a list that starts at its end.
          ListHeaderComponent={children ?? undefined}
          ListFooterComponent={
            loaded && !data.length ? (
              <Text style={[styles.empty, {color: colors.fgFaint, fontFamily: colors.font}, terminal && styles.emptyPlain]}>
                No messages yet. Say hello, end-to-end encrypted.
              </Text>
            ) : undefined
          }
          contentContainerStyle={[styles.content, terminal && styles.contentFromTop]}
          initialNumToRender={30}
          maxToRenderPerBatch={20}
          windowSize={11}
          onEndReachedThreshold={1}
          onEndReached={() => hasMore && onLoadOlder()}
          onScroll={onScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          // At the end nothing has to be held: everything stays there by itself.
          maintainVisibleContentPosition={atEnd ? undefined : {minIndexForVisible: 0}}
          onScrollToIndexFailed={({index, averageItemLength}) => {
            // It was never drawn. Go near it, and then to it.
            list.current?.scrollToOffset({offset: index * averageItemLength, animated: false});
            setTimeout(() => {
              if (wanted.current === index || wanted.current === null) {
                list.current?.scrollToIndex({index, viewPosition: 0.5, animated: false});
              }
            }, 60);
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={terminal ? 'none' : 'interactive'}
        />
      </GrowContext.Provider>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.bar,
          {height: barHeight, backgroundColor: colors.fgFaint, opacity: barShown, transform: [{translateY: barTop}]},
        ]}
      />
      {!atEnd && (
        <Pressable
          style={[
            styles.jump,
            {backgroundColor: colors.bgElevated, borderColor: colors.line, borderRadius: terminal ? 0 : 22},
          ]}
          onPress={() => toEnd(true)}
          accessibilityLabel={newBelow ? `Newest messages, ${newBelow} new` : 'Newest messages'}>
          <ChevronDown size={22} color={colors.fgDim} />
          {newBelow > 0 && (
            <View style={[styles.count, {backgroundColor: colors.accent, borderRadius: terminal ? 0 : 10}]}>
              <Text style={[styles.countText, {color: colors.accentFg}]}>{newBelow > 99 ? '99+' : newBelow}</Text>
            </View>
          )}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1},
  content: {flexGrow: 1, paddingVertical: 12},
  // A console fills from the top.
  contentFromTop: {justifyContent: 'flex-end'},
  empty: {textAlign: 'center', marginVertical: 40, fontSize: 14, paddingHorizontal: 12},
  emptyPlain: {textAlign: 'left', marginVertical: 6, fontSize: 13},
  day: {alignItems: 'center', marginVertical: 10},
  dayPlain: {alignItems: 'flex-start', marginTop: 8, marginBottom: 2, paddingHorizontal: 12},
  dayText: {fontSize: 12.5},
  dayPill: {paddingHorizontal: 11, paddingVertical: 4, borderRadius: 8, overflow: 'hidden'},
  news: {flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 8, paddingHorizontal: 12},
  newsLine: {flex: 1, height: 1, opacity: 0.6},
  bar: {position: 'absolute', top: 0, right: 2, width: 4, borderRadius: 2},
  jump: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    width: 44,
    height: 44,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {position: 'absolute', top: -7, right: -5, minWidth: 20, height: 20, paddingHorizontal: 5, justifyContent: 'center'},
  countText: {fontSize: 11.5, fontWeight: '700', textAlign: 'center'},
});
