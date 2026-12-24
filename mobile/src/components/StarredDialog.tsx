// The messages with a star, the newest first.

import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {StarOff} from 'lucide-react-native';
import {parseMessageContent, replyPreview} from '@shared/messageText';
import type {Message} from '@shared/types';
import {formatDateSeparator, formatTime} from '../lib/format';
import type {ThemeColors} from '../theme/theme';
import {Dialog} from './Dialog';

interface Props {
  colors: ThemeColors;
  peerName: string;
  messages: Message[];
  onShow: (id: string) => void;
  onUnstar: (message: Message) => void;
  onClose: () => void;
}

export function StarredDialog({colors, peerName, messages, onShow, onUnstar, onClose}: Props) {
  return (
    <Dialog colors={colors} title="Starred messages" onClose={onClose}>
      {messages.length === 0 && (
        <Text style={[styles.text, {color: colors.fgDim}]}>
          Nothing here yet. Hold a message to star it. Only you can see your stars.
        </Text>
      )}
      {messages.map(message => (
        <View key={message.id} style={[styles.item, {borderBottomColor: colors.border}]}>
          <Pressable style={styles.show} onPress={() => onShow(message.id)}>
            <Text style={[styles.name, {color: colors.accent}]}>
              {message.direction === 'out' ? 'You' : peerName}
              <Text style={[styles.time, {color: colors.fgFaint}]}>
                {'  '}
                {formatDateSeparator(message.timestamp)}, {formatTime(message.timestamp)}
              </Text>
            </Text>
            <Text style={[styles.text, {color: colors.fg}]} numberOfLines={3}>
              {replyPreview(parseMessageContent(message.content).body, 200)}
            </Text>
          </Pressable>
          <Pressable style={styles.unstar} onPress={() => onUnstar(message)} accessibilityLabel="Remove star">
            <StarOff size={18} color={colors.fgDim} />
          </Pressable>
        </View>
      ))}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  show: {
    flex: 1,
    paddingVertical: 10,
    gap: 2,
  },
  name: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  time: {
    fontWeight: '400',
  },
  text: {
    fontSize: 14,
    lineHeight: 20,
  },
  unstar: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
