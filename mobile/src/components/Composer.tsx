import React, {useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Bold, Check, Code, Italic, SendHorizontal, Smile, SquareCode, Type, X} from 'lucide-react-native';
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
  /** Called now and then while typing. */
  onTyping: () => void;
  error: string | null;
  /** Send or save; false means it failed and the text must stay. */
  onSubmit: (text: string) => Promise<boolean>;
}

const MAX_CHARS = 8000;
/** Tell the other person about typing at most this often. */
const TYPING_EVERY_MS = 5000;

/** Marks around the selected text, see parseFormatting in shared/messageText. */
const FORMATS = [
  {label: 'Bold', icon: Bold, before: '*', after: '*'},
  {label: 'Italic', icon: Italic, before: '_', after: '_'},
  {label: 'Code', icon: Code, before: '`', after: '`'},
  {label: 'Code block', icon: SquareCode, before: '```\n', after: '\n```'},
];

export function Composer({
  colors,
  peerName,
  target,
  onCancelTarget,
  draftRef,
  onTyping,
  error,
  onSubmit,
}: Props) {
  const [text, setText] = useState(draftRef.current);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<'emoji' | 'format' | null>(null);
  const [selection, setSelection] = useState({start: 0, end: 0});
  const typingSentAt = useRef(0);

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
    if (next.trim() && Date.now() - typingSentAt.current > TYPING_EVERY_MS) {
      typingSentAt.current = Date.now();
      onTyping();
    }
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const done = await onSubmit(trimmed);
    setBusy(false);
    if (!done) return;
    setPanel(null);
    // The next text is news again.
    typingSentAt.current = 0;
    // After an edit the draft returns by itself.
    if (!editing) type('');
  };

  const insertEmoji = (emoji: string) => {
    type(text + emoji);
  };

  const applyFormat = (before: string, after: string) => {
    const start = Math.min(selection.start, text.length);
    const end = Math.min(selection.end, text.length);
    type(text.slice(0, start) + before + text.slice(start, end) + after + text.slice(end));
  };

  const toggle = (which: 'emoji' | 'format') => setPanel(open => (open === which ? null : which));

  return (
    <View style={{backgroundColor: colors.bgPanel, borderTopColor: colors.border, borderTopWidth: 1}}>
      {panel === 'emoji' && <EmojiPicker colors={colors} onPick={insertEmoji} />}
      {panel === 'format' && (
        <View style={[styles.formats, {borderBottomColor: colors.border}]}>
          {FORMATS.map(({label, icon: Icon, before, after}) => (
            <Pressable
              key={label}
              style={styles.format}
              onPress={() => applyFormat(before, after)}
              accessibilityLabel={label}>
              <Icon size={19} color={colors.fgDim} />
              <Text style={[styles.formatLabel, {color: colors.fgDim}]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}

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
          onPress={() => toggle('emoji')}
          accessibilityLabel="Emoji picker">
          <Smile size={24} color={panel === 'emoji' ? colors.fg : colors.fgDim} />
        </Pressable>
        <Pressable style={styles.iconBtn} onPress={() => toggle('format')} accessibilityLabel="Format text">
          <Type size={20} color={panel === 'format' ? colors.fg : colors.fgDim} />
        </Pressable>

        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.bgElevated,
              color: colors.fg,
              borderColor: colors.border,
              fontFamily: colors.font,
              fontSize: 15 * colors.scale,
            },
          ]}
          placeholder="Type your message here…"
          placeholderTextColor={colors.fgFaint}
          value={text}
          onChangeText={type}
          multiline
          maxLength={MAX_CHARS}
          onSelectionChange={e => setSelection(e.nativeEvent.selection)}
          onFocus={() => setPanel(open => (open === 'emoji' ? null : open))}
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
    width: 34,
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
  },
  sendBtn: {
    width: 44,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formats: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  format: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 8,
  },
  formatLabel: {
    fontSize: 11.5,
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
