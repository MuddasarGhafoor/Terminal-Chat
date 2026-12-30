// The end of the terminal view: messages are typed right below the ones before, as in a
// console, like desktop/src/components/TerminalInput.tsx. The text begins below the name,
// as in every message. There are no buttons; what they do are commands such as /search and
// /settings (see shared/console.ts).

import {useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance} from 'react-native';
import {waitingText} from '@shared/console';
import {highlightTyped, typedLanguage} from '@shared/highlight';
import type {Look} from '@shared/types';

import {useCommands, type OuterCommand} from '../lib/useCommands';
import {useComposer, type ComposerProps} from '../lib/useComposer';
import {TERMINAL, useColors} from '../theme/theme';
import {CodeText} from './CodeText';
import {EmojiDialog} from './EmojiPicker';
import {LineStart} from './LineStart';
import {TargetPreview} from './TargetPreview';

interface Props extends ComposerProps {
  userName: string;
  look: Look;
  autoFocus: boolean;
  onCommand: (command: OuterCommand) => string | null;
}

export function TerminalInput(props: Props) {
  const {userName, peerName, target, onCancelTarget, look, autoFocus, error, waiting, onCommand} = props;
  const colors = useColors();
  const fieldRef = useRef<TextInputInstance>(null);
  const [picking, setPicking] = useState(false);
  const composer = useComposer(props, fieldRef);
  const {text, field, inCode, insert} = composer;
  const {output, enter} = useCommands(composer, onCommand, () => setPicking(true));
  const hasCode = text.includes('```');

  const font = {fontFamily: colors.font, fontSize: 13.5 * colors.scale, lineHeight: 20 * colors.scale};
  const small = {...font, fontSize: 12 * colors.scale, lineHeight: 18 * colors.scale};

  return (
    <View style={styles.box}>
      {waiting > 0 && <Text style={[small, styles.output, {color: TERMINAL.yellow}]}>{waitingText(waiting)}</Text>}
      {output && (
        <Text style={[small, styles.output, {color: output.error ? colors.danger : colors.fgDim}]}>{output.text}</Text>
      )}
      {error && <Text style={[small, styles.output, {color: colors.danger}]}>{error}</Text>}
      <Text style={font}>
        <LineStart name={userName} mine look={look} />
      </Text>
      <TargetPreview target={target} userName={userName} peerName={peerName} onCancel={onCancelTarget} />
      {hasCode && (
        <View style={[styles.codeBar, {backgroundColor: colors.codeBg}]}>
          <Text style={[small, {color: colors.fgDim}]}>
            {typedLanguage(text) ?? 'code'}
            {inCode && ' · Enter: new line'}
          </Text>
          <Pressable onPress={enter} hitSlop={12} accessibilityRole="button">
            <Text style={[small, {color: colors.fgDim}]}>[send]</Text>
          </Pressable>
        </View>
      )}
      <View style={hasCode && [styles.code, {backgroundColor: colors.codeBg}]}>
        <TextInput
          {...field}
          ref={fieldRef}
          style={[font, styles.field, {color: colors.fg}]}
          // Code gets its colours while it is typed.
          value={hasCode ? undefined : text}
          onSubmitEditing={enter}
          submitBehavior={inCode ? 'newline' : 'submit'}
          returnKeyType={inCode ? 'default' : 'send'}
          autoCorrect={!hasCode}
          autoFocus={autoFocus}
          cursorColor={colors.fg}
          selectionColor={`${colors.accent}66`}
          accessibilityLabel="Message">
          {hasCode ? <CodeText tokens={highlightTyped(text)} /> : undefined}
        </TextInput>
      </View>
      {/* A tap below the line brings the keyboard. */}
      <Pressable style={styles.rest} onPress={() => fieldRef.current?.focus()} accessible={false} />

      {picking && <EmojiDialog title="Emoji" onPick={insert} onClose={() => setPicking(false)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {paddingHorizontal: 12},
  output: {marginVertical: 6},
  code: {paddingHorizontal: 8, paddingBottom: 6},
  codeBar: {flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 4, marginTop: 4},
  field: {padding: 0, margin: 0, textAlignVertical: 'top'},
  rest: {height: 44},
});
