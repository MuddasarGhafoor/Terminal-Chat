import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Bold, Check, Code, Italic, SendHorizontal, Smile, SquareCode, Type, X} from 'lucide-react-native';
import {parseMessageContent, replyPreview} from '@shared/messageText';
import {MAX_CHARS, useComposer, type ComposerProps} from '../lib/useComposer';
import {EmojiPicker} from './EmojiPicker';

/** Marks around the selected text, see parseFormatting in shared/messageText. */
const FORMATS = [
  {label: 'Bold', icon: Bold, before: '*', after: '*'},
  {label: 'Italic', icon: Italic, before: '_', after: '_'},
  {label: 'Code', icon: Code, before: '`', after: '`'},
  {label: 'Code block', icon: SquareCode, before: '```\n', after: '\n```'},
];

export function Composer(props: ComposerProps) {
  const {colors, peerName, target, onCancelTarget, error} = props;
  const {text, type, busy, editing, submit} = useComposer(props);
  const [panel, setPanel] = useState<'emoji' | 'format' | null>(null);
  const [selection, setSelection] = useState({start: 0, end: 0});

  const send = async () => {
    if (await submit()) setPanel(null);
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
          onChangeText={value => type(value)}
          multiline
          maxLength={MAX_CHARS}
          onSelectionChange={e => setSelection(e.nativeEvent.selection)}
          onFocus={() => setPanel(open => (open === 'emoji' ? null : open))}
        />

        <Pressable
          style={[styles.sendBtn, {backgroundColor: colors.accent, opacity: text.trim() ? 1 : 0.5}]}
          onPress={() => void send()}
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
