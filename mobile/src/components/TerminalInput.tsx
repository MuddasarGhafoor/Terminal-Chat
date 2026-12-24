// The last line of the terminal view: messages are typed right below the ones
// before, and commands take the place of buttons, like
// desktop/src/components/TerminalInput.tsx.

import React, {useEffect, useRef, useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps} from 'react-native';
import {chatHelp, inputPrompt, parseChat, type ChatCommand} from '@shared/console';
import {parseMessageContent, replyPreview} from '@shared/messageText';
import type {LineStyle} from '@shared/types';
import {MAX_CHARS, useComposer, type ComposerProps} from '../lib/useComposer';
import {TERMINAL} from '../theme/theme';
import {EmojiPicker} from './EmojiPicker';

/** The commands that are not dealt with here. */
export type OuterCommand = Exclude<ChatCommand, {name: 'emoji' | 'help' | 'clear'}>;

interface Props extends ComposerProps {
  userName: string;
  lineStyle: LineStyle;
  /** Runs a command; the answer is shown above the line. */
  onCommand: (command: OuterCommand) => string | null;
}

// Enter sends, also in a field of several lines. React Native has this since
// 0.72, but its types do not know it yet.
const SEND_ON_ENTER = {submitBehavior: 'submit'} as TextInputProps;

export function TerminalInput(props: Props) {
  const {colors, userName, peerName, target, onCancelTarget, lineStyle, error, onCommand} = props;
  const {text, type, editing, submit} = useComposer(props);
  const fieldRef = useRef<TextInput>(null);
  /** The answer to the last command. */
  const [output, setOutput] = useState<{error: boolean; lines: string[]} | null>(null);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    if (target) fieldRef.current?.focus();
  }, [target]);

  const run = (command: ChatCommand) => {
    setOutput(null);
    if (command.name === 'help') {
      setOutput({error: false, lines: chatHelp(true)});
    } else if (command.name === 'emoji') {
      setPicking(true);
    } else if (command.name !== 'clear') {
      const answer = onCommand(command);
      if (answer) setOutput({error: false, lines: [answer]});
    }
  };

  const enter = () => {
    const line = text.trim();
    // An edit is always text.
    const parsed = editing ? {text: line} : parseChat(line);
    if ('error' in parsed) {
      setOutput({error: true, lines: [parsed.error]});
    } else if ('command' in parsed) {
      type('');
      run(parsed.command);
    } else {
      setOutput(null);
      void submit(parsed.text);
    }
  };

  const font = {fontFamily: colors.font, fontSize: 14 * colors.scale, lineHeight: 20 * colors.scale};
  const small = {...font, fontSize: 12 * colors.scale, lineHeight: 18 * colors.scale};

  return (
    <View style={styles.box}>
      {output && (
        <Text style={[small, styles.output, {color: output.error ? colors.danger : colors.fgDim}]}>
          {output.lines.join('\n')}
        </Text>
      )}
      {error && <Text style={[small, styles.output, {color: colors.danger}]}>{error}</Text>}
      {target && (
        <View style={styles.row}>
          <Text style={[small, styles.target]} numberOfLines={1}>
            {editing ? 'edit' : `reply to ${target.message.direction === 'out' ? userName : peerName}`}:{' '}
            {replyPreview(parseMessageContent(target.message.content).body)}
          </Text>
          <Pressable onPress={onCancelTarget} hitSlop={10} accessibilityLabel="Cancel">
            <Text style={[small, {color: colors.fgDim}]}> [cancel]</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.row}>
        <Text style={[font, {color: colors.accent}]}>{inputPrompt(lineStyle, userName)}</Text>
        <TextInput
          {...SEND_ON_ENTER}
          ref={fieldRef}
          style={[font, styles.field, {color: colors.fg}]}
          value={text}
          onChangeText={value => type(value, value.startsWith('/'))}
          onSubmitEditing={enter}
          returnKeyType="send"
          multiline
          autoFocus
          maxLength={MAX_CHARS}
          cursorColor={colors.fg}
          accessibilityLabel="Message"
        />
      </View>
      {/* A tap anywhere below brings the keyboard. */}
      <Pressable style={styles.rest} onPress={() => fieldRef.current?.focus()} accessible={false} />

      {picking && (
        <Modal transparent animationType="fade" onRequestClose={() => setPicking(false)}>
          <Pressable
            style={[styles.overlay, {backgroundColor: colors.overlay}]}
            onPress={() => setPicking(false)}>
            <Pressable style={styles.picker}>
              <EmojiPicker
                colors={colors}
                onPick={emoji => {
                  setPicking(false);
                  type(text + emoji);
                }}
              />
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {flexGrow: 1, paddingHorizontal: 14},
  output: {marginVertical: 6},
  row: {flexDirection: 'row'},
  target: {flexShrink: 1, color: TERMINAL.yellow},
  field: {
    flex: 1,
    padding: 0,
    margin: 0,
    textAlignVertical: 'top',
  },
  rest: {flex: 1, minHeight: 30},
  overlay: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  picker: {width: '100%', maxWidth: 360, alignSelf: 'center'},
});
