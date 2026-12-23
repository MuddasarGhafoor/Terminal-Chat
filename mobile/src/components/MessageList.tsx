import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent} from 'react-native';
import {parseMessageContent} from '@shared/messageText';
import type {Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {formatDateSeparator, isDifferentDay} from '../lib/format';
import {MessageBubble} from './MessageBubble';
import {ScrollBar} from './ScrollBar';

interface Props {
  colors: ThemeColors;
  messages: Message[];
  query: string;
  peerName: string;
  flashId: string | null;
  onMenu: (message: Message) => void;
  onJumpToMessage: (id: string) => void;
}

export function MessageList({
  colors,
  messages,
  query,
  peerName,
  flashId,
  onMenu,
  onJumpToMessage,
}: Props) {
  const scrollRef = useRef<ScrollView>(null);
  const rowY = useRef<Map<string, number>>(new Map());
  const stickToBottom = useRef(true);
  const scrollY = useRef(new Animated.Value(0)).current;
  const [contentHeight, setContentHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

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
      scrollRef.current?.scrollTo({y: Math.max(0, y - 60), animated: true});
    }
  }, [flashId]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
    stickToBottom.current = distance < 80;
    scrollY.setValue(contentOffset.y);
  };

  const onContentSizeChange = (_w: number, h: number) => {
    setContentHeight(h);
    if (stickToBottom.current) {
      scrollRef.current?.scrollToEnd({animated: false});
    }
  };

  const onRowLayout = (id: string, e: LayoutChangeEvent) => {
    rowY.current.set(id, e.nativeEvent.layout.y);
  };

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
      onLayout={e => setViewportHeight(e.nativeEvent.layout.height)}
      onContentSizeChange={onContentSizeChange}
      keyboardShouldPersistTaps="handled">
      {filtered.length === 0 && (
        <Text style={[styles.empty, {color: colors.fgFaint}]}>
          {query.trim() ? 'No messages match your search.' : 'No messages yet. Say hello, end-to-end encrypted.'}
        </Text>
      )}

      {filtered.map((msg, i) => {
        const prev = filtered[i - 1];
        const showSeparator = !prev || isDifferentDay(prev.timestamp, msg.timestamp);
        return (
          <View key={msg.id} onLayout={e => onRowLayout(msg.id, e)}>
            {showSeparator && (
              <View style={styles.separator}>
                <Text style={[styles.separatorText, {backgroundColor: colors.bgPanel, color: colors.fgDim}]}>
                  {formatDateSeparator(msg.timestamp)}
                </Text>
              </View>
            )}
            <MessageBubble
              colors={colors}
              message={msg}
              peerName={peerName}
              query={query}
              flash={msg.id === flashId}
              resolveOriginal={resolveOriginal}
              onMenu={onMenu}
              onJumpToMessage={onJumpToMessage}
            />
          </View>
        );
      })}
    </ScrollView>
    <ScrollBar
      scrollY={scrollY}
      contentHeight={contentHeight}
      viewportHeight={viewportHeight}
      color={colors.fgFaint}
    />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingVertical: 12,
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
  separatorText: {
    fontSize: 12,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    overflow: 'hidden',
    textTransform: 'uppercase',
  },
});
