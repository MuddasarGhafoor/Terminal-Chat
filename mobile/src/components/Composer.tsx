import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {SendHorizontal, Smile, X} from 'lucide-react-native';
import {parseMessageContent, replyPreview} from '@shared/messageText';
import type {Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {EmojiPicker} from './EmojiPicker';

interface Props {
  colors: ThemeColors;
  peerName: string;
  replyTo: Message | null;
  onCancelReply: () => void;
  onSend: (text: string) => void;
}

const MAX_CHARS = 8000;

export function Composer({colors, peerName, replyTo, onCancelReply, onSend}: Props) {
  const [text, setText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);

  const doSend = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText('');
    setShowEmoji(false);
  };

  const insertEmoji = (emoji: string) => {
    setText(prev => (prev + emoji).slice(0, MAX_CHARS));
  };

  return (
    <View style={{backgroundColor: colors.bgPanel, borderTopColor: colors.border, borderTopWidth: 1}}>
      {showEmoji && <EmojiPicker colors={colors} onPick={insertEmoji} />}

      {replyTo && (
        <View style={[styles.reply, {backgroundColor: colors.bgElevated, borderLeftColor: colors.accent}]}>
          <View style={styles.replyBody}>
            <Text style={[styles.replyName, {color: colors.accent}]} numberOfLines={1}>
              {replyTo.direction === 'out' ? 'You' : peerName}
            </Text>
            <Text style={[styles.replyText, {color: colors.fgDim}]} numberOfLines={1}>
              {replyPreview(parseMessageContent(replyTo.content).body)}
            </Text>
          </View>
          <Pressable
            style={styles.replyClose}
            onPress={onCancelReply}
            hitSlop={8}
            accessibilityLabel="Cancel reply">
            <X size={18} color={colors.fgDim} />
          </Pressable>
        </View>
      )}

      <View style={styles.row}>
        <Pressable
          style={styles.iconBtn}
          onPress={() => setShowEmoji(s => !s)}
          hitSlop={8}
          accessibilityLabel="Emoji picker">
          <Smile size={24} color={showEmoji ? colors.fg : colors.fgDim} />
        </Pressable>

        <TextInput
          style={[styles.input, {backgroundColor: colors.bgElevated, color: colors.fg, borderColor: colors.border}]}
          placeholder="Type your message here…"
          placeholderTextColor={colors.fgFaint}
          value={text}
          onChangeText={value => setText(value.slice(0, MAX_CHARS))}
          multiline
          maxLength={MAX_CHARS}
          onFocus={() => setShowEmoji(false)}
        />

        <Pressable
          style={[styles.sendBtn, {backgroundColor: colors.accent, opacity: text.trim() ? 1 : 0.5}]}
          onPress={doSend}
          disabled={!text.trim()}
          accessibilityLabel="Send message">
          <SendHorizontal size={20} color={colors.accentFg} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 130,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 9,
    fontSize: 15,
  },
  sendBtn: {
    width: 44,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reply: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 10,
    marginTop: 8,
    borderLeftWidth: 3,
    borderRadius: 7,
    paddingVertical: 6,
    paddingLeft: 10,
    paddingRight: 6,
    gap: 8,
  },
  replyBody: {
    flex: 1,
  },
  replyName: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  replyText: {
    fontSize: 13,
  },
  replyClose: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
