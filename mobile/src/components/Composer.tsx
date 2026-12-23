import React, {useEffect, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Check, SendHorizontal, Smile, X} from 'lucide-react-native';
import {parseMessageContent, replyPreview} from '@shared/messageText';
import type {Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {EmojiPicker} from './EmojiPicker';

/** What the text is for, besides a new message. */
export interface ComposeTarget {
  kind: 'reply' | 'edit';
  message: Message;
}

interface Props {
  colors: ThemeColors;
  peerName: string;
  target: ComposeTarget | null;
  onCancelTarget: () => void;
  /** Unsent text, which outlives this component while the chat is locked. */
  draftRef: React.MutableRefObject<string>;
  error: string | null;
  /** Send or save; false means it failed and the text must stay. */
  onSubmit: (text: string) => Promise<boolean>;
}

const MAX_CHARS = 8000;

export function Composer({colors, peerName, target, onCancelTarget, draftRef, error, onSubmit}: Props) {
  const [text, setText] = useState(draftRef.current);
  const [busy, setBusy] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);

  const editing = target?.kind === 'edit' ? target.message : null;

  // An edit borrows the input; the draft comes back when it ends.
  const editedId = editing?.id;
  useEffect(() => {
    if (!editing) return;
    setText(parseMessageContent(editing.content).body);
    return () => setText(draftRef.current);
    // Only when another message is edited, not when its ticks change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editedId]);

  const type = (value: string) => {
    const next = value.slice(0, MAX_CHARS);
    setText(next);
    if (!editing) draftRef.current = next;
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const done = await onSubmit(trimmed);
    setBusy(false);
    if (!done) return;
    setShowEmoji(false);
    // After an edit the draft returns by itself.
    if (!editing) type('');
  };

  const insertEmoji = (emoji: string) => {
    type(text + emoji);
  };

  return (
    <View style={{backgroundColor: colors.bgPanel, borderTopColor: colors.border, borderTopWidth: 1}}>
      {showEmoji && <EmojiPicker colors={colors} onPick={insertEmoji} />}

      {error && <Text style={[styles.error, {color: colors.danger}]}>{error}</Text>}

      {target && (
        <View style={[styles.reply, {backgroundColor: colors.bgElevated, borderLeftColor: colors.accent}]}>
          <View style={styles.replyBody}>
            <Text style={[styles.replyName, {color: colors.accent}]} numberOfLines={1}>
              {editing ? 'Edit message' : target.message.direction === 'out' ? 'You' : peerName}
            </Text>
            <Text style={[styles.replyText, {color: colors.fgDim}]} numberOfLines={1}>
              {replyPreview(parseMessageContent(target.message.content).body)}
            </Text>
          </View>
          <Pressable
            style={styles.replyClose}
            onPress={onCancelTarget}
            hitSlop={8}
            accessibilityLabel="Cancel">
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
          onChangeText={type}
          multiline
          maxLength={MAX_CHARS}
          onFocus={() => setShowEmoji(false)}
        />

        <Pressable
          style={[styles.sendBtn, {backgroundColor: colors.accent, opacity: text.trim() ? 1 : 0.5}]}
          onPress={() => void submit()}
          disabled={busy || !text.trim()}
          accessibilityLabel={editing ? 'Save message' : 'Send message'}>
          {editing ? (
            <Check size={20} color={colors.accentFg} />
          ) : (
            <SendHorizontal size={20} color={colors.accentFg} />
          )}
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
  error: {
    fontSize: 13,
    marginHorizontal: 12,
    marginTop: 8,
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
