// Where text is typed below the bubbles: a rounded box with emoji, the text, and what can
// be added to it, and one button beside it. Without a text that button records a voice
// message, and the camera is in the box; with one it sends, and the text can be formatted.
// A line that starts with / is a command (see shared/console.ts).

import {useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance} from 'react-native';
import {
  Camera,
  Check,
  File,
  Image,
  MapPin,
  Mic,
  Paperclip,
  SendHorizontal,
  Smile,
  Type,
  Video,
  type LucideIcon,
} from 'lucide-react-native';
import {waitingText} from '@shared/console';
import {highlightTyped, typedLanguage} from '@shared/highlight';

import {useCommands, type OuterCommand} from '../lib/useCommands';
import {FORMATS, useComposer, type ComposerProps} from '../lib/useComposer';
import {FONT_MONO, useColors} from '../theme/theme';
import {CodeText} from './CodeText';
import {EmojiPicker} from './EmojiPicker';
import {TargetPreview} from './TargetPreview';

interface Props extends ComposerProps {
  userName: string;
  onCommand: (command: OuterCommand) => string | null;
  /** Pick pictures and videos. */
  onPictures: () => void;
}

type Panel = 'emoji' | 'format' | 'attach';

export function Composer(props: Props) {
  const {userName, peerName, target, onCancelTarget, error, waiting, onCommand, onPictures} = props;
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

  const empty = !text.trim();
  const canRecord = !editing && empty;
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

      <View style={styles.row}>
        <View style={[styles.box, {backgroundColor: colors.bgElevated, borderColor: colors.line}]}>
          <TargetPreview target={target} userName={userName} peerName={peerName} onCancel={onCancelTarget} />
          <View style={styles.line}>
            {iconButton('emoji', 'Emoji picker', Smile)}
            <TextInput
              {...field}
              ref={fieldRef}
              style={[
                styles.input,
                {
                  color: colors.fg,
                  fontSize: (hasCode ? 13 : 16) * colors.scale,
                  fontFamily: hasCode ? FONT_MONO : undefined,
                  maxHeight: hasCode ? 260 : 130,
                },
              ]}
              placeholder="Message"
              placeholderTextColor={colors.fgFaint}
              value={hasCode ? undefined : text}
              onFocus={() => setPanel(null)}
              autoCorrect={!hasCode}
              cursorColor={colors.accent}
              accessibilityLabel="Message">
              {hasCode ? <CodeText tokens={highlightTyped(text)} /> : undefined}
            </TextInput>
            {!empty && iconButton('format', 'Format text', Type)}
            {!editing && iconButton('attach', 'Send a file or your location', Paperclip)}
            {empty && !editing && (
              <Pressable style={styles.icon} onPress={() => onCommand({name: 'photo'})} accessibilityLabel="Take a photo">
                <Camera size={22} color={colors.fgDim} />
              </Pressable>
            )}
          </View>
        </View>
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
              {choice('Take a photo', Camera, () => onCommand({name: 'photo'}))}
              {choice('Record a video', Video, () => onCommand({name: 'video'}))}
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
  row: {flexDirection: 'row', alignItems: 'flex-end', padding: 8, gap: 7},
  box: {flex: 1, borderWidth: 1, borderRadius: 23, overflow: 'hidden'},
  // The icons stay at the last line of a long text.
  line: {flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 5},
  icon: {width: 38, height: 44, alignItems: 'center', justifyContent: 'center'},
  input: {flex: 1, minHeight: 44, paddingHorizontal: 4, paddingVertical: 10},
  send: {width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center'},
  note: {fontSize: 13, marginHorizontal: 12, marginTop: 8},
  panel: {borderTopWidth: 1, paddingHorizontal: 12, paddingBottom: 8},
  choice: {flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, paddingHorizontal: 4},
  choiceText: {fontSize: 15.5},
});
