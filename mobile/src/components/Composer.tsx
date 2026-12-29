// Where text is typed below the bubbles, like desktop/src/components/Composer.tsx: reply
// or edit preview, buttons, the box, and send. Without a text, the last button records a
// voice message. A line that starts with / is a command (see shared/console.ts).

import {useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance} from 'react-native';
import {Check, File, Image, MapPin, Mic, Paperclip, SendHorizontal, Smile, Type, X, type LucideIcon} from 'lucide-react-native';
import {waitingText} from '@shared/console';
import {messagePreview} from '@shared/files';
import {highlightTyped, typedLanguage} from '@shared/highlight';

import {useCommands, type OuterCommand} from '../lib/useCommands';
import {FORMATS, useComposer, type ComposerProps} from '../lib/useComposer';
import {FONT_MONO, useColors} from '../theme/theme';
import {CodeText} from './CodeText';
import {EmojiPicker} from './EmojiPicker';

interface Props extends ComposerProps {
  onCommand: (command: OuterCommand) => string | null;
  /** Pick pictures and videos. */
  onPictures: () => void;
}

type Panel = 'emoji' | 'format' | 'attach';

export function Composer(props: Props) {
  const {peerName, target, onCancelTarget, error, waiting, onCommand, onPictures} = props;
  const colors = useColors();
  const fieldRef = useRef<TextInputInstance>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const composer = useComposer(props, fieldRef);
  const {text, busy, editing, field, insert, applyFormat} = composer;
  const {output, enter} = useCommands(composer, onCommand, () => setPanel('emoji'));
  const hasCode = text.includes('```');

  const toggle = (which: Panel) => {
    // The panel takes the place of the keyboard.
    if (panel !== which) fieldRef.current?.blur();
    setPanel(panel === which ? null : which);
  };
  const iconButton = (which: Panel, label: string, Icon: LucideIcon) => (
    <Pressable style={styles.icon} onPress={() => toggle(which)} accessibilityLabel={label}>
      <Icon size={22} color={panel === which ? colors.accent : colors.fgDim} />
    </Pressable>
  );
  const choice = (label: string, Icon: LucideIcon, run: () => void) => (
    <Pressable
      key={label}
      style={styles.choice}
      onPress={() => {
        setPanel(null);
        run();
      }}
      accessibilityRole="button">
      <Icon size={21} color={colors.fgDim} />
      <Text style={[styles.choiceText, {color: colors.fg}]}>{label}</Text>
    </Pressable>
  );
  const note = (words: string, color: string) => <Text style={[styles.note, {color}]}>{words}</Text>;

  const canRecord = !editing && !text.trim();
  const Icon = canRecord ? Mic : editing ? Check : SendHorizontal;

  return (
    <View style={{backgroundColor: colors.bgPanel, borderTopWidth: 1, borderTopColor: colors.border}}>
      {waiting > 0 && note(waitingText(waiting), colors.fgDim)}
      {output && (
        <Text style={[styles.note, {color: output.error ? colors.danger : colors.fgDim, fontFamily: FONT_MONO, fontSize: 12}]}>
          {output.text}
        </Text>
      )}
      {error && note(error, colors.danger)}
      {hasCode && (
        <Text style={[styles.note, {color: colors.fgDim, fontFamily: FONT_MONO}]}>{typedLanguage(text) ?? 'code'}</Text>
      )}
      {target && (
        <View style={[styles.reply, {backgroundColor: colors.bgElevated, borderLeftColor: colors.accent}]}>
          <View style={styles.replyBody}>
            <Text
              style={[
                styles.replyName,
                {color: !editing && target.message.direction === 'in' ? colors.peer : colors.accent},
              ]}>
              {editing ? 'Edit message' : target.message.direction === 'out' ? 'You' : peerName}
            </Text>
            <Text style={{color: colors.fgDim, fontSize: 13}} numberOfLines={1}>
              {messagePreview(target.message.content)}
            </Text>
          </View>
          <Pressable style={styles.icon} onPress={onCancelTarget} hitSlop={8} accessibilityLabel="Cancel">
            <X size={18} color={colors.fgDim} />
          </Pressable>
        </View>
      )}

      <View style={styles.row}>
        {iconButton('attach', 'Send a file or your location', Paperclip)}
        {iconButton('emoji', 'Emoji picker', Smile)}
        {iconButton('format', 'Format text', Type)}
        <TextInput
          {...field}
          ref={fieldRef}
          style={[
            styles.input,
            {
              backgroundColor: colors.bgElevated,
              color: colors.fg,
              borderColor: colors.line,
              fontSize: (hasCode ? 13 : 15) * colors.scale,
              fontFamily: hasCode ? FONT_MONO : undefined,
              maxHeight: hasCode ? 260 : 130,
            },
          ]}
          placeholder="Type your message here…"
          placeholderTextColor={colors.fgFaint}
          value={hasCode ? undefined : text}
          onFocus={() => setPanel(null)}
          autoCorrect={!hasCode}
          cursorColor={colors.accent}
          accessibilityLabel="Message">
          {hasCode ? <CodeText tokens={highlightTyped(text)} /> : undefined}
        </TextInput>
        <Pressable
          style={[styles.send, {backgroundColor: colors.accent, opacity: busy ? 0.5 : 1}]}
          onPress={canRecord ? () => onCommand({name: 'voice'}) : enter}
          disabled={busy}
          accessibilityLabel={canRecord ? 'Record a voice message' : editing ? 'Save message' : 'Send message'}>
          <Icon size={20} color={colors.accentFg} />
        </Pressable>
      </View>

      {panel && (
        <View style={[styles.panel, {borderTopColor: colors.line, backgroundColor: colors.bgElevated}]}>
          {panel === 'emoji' && <EmojiPicker onPick={insert} />}
          {panel === 'format' && FORMATS.map(format => choice(format.label, format.icon, () => applyFormat(format)))}
          {panel === 'attach' && (
            <>
              {choice('Pictures and videos', Image, onPictures)}
              {choice('Files', File, () => onCommand({name: 'file'}))}
              {choice('Your location', MapPin, () => onCommand({name: 'location'}))}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 8, paddingVertical: 8, gap: 2},
  icon: {width: 36, height: 42, alignItems: 'center', justifyContent: 'center'},
  input: {
    flex: 1,
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginHorizontal: 4,
  },
  send: {width: 44, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center'},
  note: {fontSize: 13, marginHorizontal: 12, marginTop: 8},
  reply: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 10,
    marginTop: 8,
    borderLeftWidth: 3,
    borderRadius: 7,
    paddingVertical: 4,
    paddingLeft: 10,
  },
  replyBody: {flex: 1},
  replyName: {fontSize: 12.5, fontWeight: '600'},
  panel: {borderTopWidth: 1, paddingHorizontal: 12, paddingBottom: 8},
  choice: {flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, paddingHorizontal: 4},
  choiceText: {fontSize: 15.5},
});
