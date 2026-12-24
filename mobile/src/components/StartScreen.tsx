// The first screen, and what is left when the chat is locked: a console with a
// few start lines that stays as it is until someone enters a command, like
// desktop/src/components/StartScreen.tsx.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {
  parseStart,
  passwordPrompt,
  startHelp,
  startLines,
  startPrompt,
  unknownStart,
  versionLine,
  waitText,
} from '@shared/console';
import {version} from '../../package.json';
import {core, errorText, type Bootstrap} from '../core/session';
import {FONT_MONO, TERMINAL} from '../theme/theme';

/** What the password was asked for. */
export type Goal = 'chat' | 'settings';

interface Props {
  bootstrap: Bootstrap;
  onAuthenticated: (firstUnreadId: string | null, goal: Goal) => void;
}

interface Line {
  text: string;
  error?: boolean;
}

const MAX_LINES = 300;

export function StartScreen({bootstrap, onAuthenticated}: Props) {
  const {localUsername, configError} = bootstrap;
  const [lines, setLines] = useState<Line[]>(() => [
    ...startLines(version).map(text => ({text})),
    ...(configError ? [{text: configError, error: true}] : []),
  ]);
  const [input, setInput] = useState('');
  /** Set while the password is asked for. */
  const [goal, setGoal] = useState<Goal | null>(null);
  /** The password that is being checked, as stars. */
  const [checking, setChecking] = useState<string | null>(null);
  /** Seconds left after too many wrong passwords. */
  const [wait, setWait] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const fieldRef = useRef<TextInput>(null);

  const print = useCallback(
    (...added: Line[]) => setLines(prev => prev.concat(added).slice(-MAX_LINES)),
    [],
  );
  const say = (...texts: string[]) => print(...texts.map(text => ({text})));

  const waiting = goal !== null && wait > 0;
  const prompt = goal ? passwordPrompt(localUsername) : startPrompt(localUsername);

  const checkWait = useCallback(async () => setWait(await core.loginWait()), []);

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void checkWait(), 1000);
    return () => clearInterval(timer);
  }, [waiting, checkWait]);

  // The back button takes the question for the password back.
  useEffect(() => {
    if (!goal) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (checking === null) {
        print({text: `${prompt}^C`});
        setInput('');
        setGoal(null);
      }
      return true;
    });
    return () => subscription.remove();
  }, [goal, checking, prompt, print]);

  const run = async (line: string) => {
    say(prompt + line);
    const command = parseStart(line);
    if (command === null) return;
    if (typeof command === 'object') {
      say(...unknownStart(command.unknown), '');
      return;
    }
    switch (command) {
      case 'chat':
      case 'settings':
        if (configError) {
          print({text: configError, error: true});
        } else {
          await checkWait();
          setGoal(command);
        }
        break;
      case 'setup':
        say(configError ?? 'This app already has an account.', '');
        break;
      case 'help':
        say(...startHelp(), '');
        break;
      case 'version':
        say(versionLine(version), '');
        break;
      case 'clear':
        setLines([]);
        break;
      case 'exit':
        BackHandler.exitApp();
        break;
    }
  };

  const login = async (password: string, next: Goal) => {
    const stars = '*'.repeat(password.length);
    setChecking(stars);
    try {
      const {firstUnreadId} = await core.login(password);
      onAuthenticated(firstUnreadId, next);
    } catch (err) {
      await checkWait();
      print({text: prompt + stars}, {text: errorText(err), error: true});
      setChecking(null);
    }
  };

  const enter = () => {
    if (!goal) void run(input);
    else if (input) void login(input, goal);
    setInput('');
  };

  const toEnd = () => scrollRef.current?.scrollToEnd({animated: false});

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.screen}
      contentContainerStyle={styles.content}
      onContentSizeChange={toEnd}
      onLayout={toEnd}
      keyboardShouldPersistTaps="handled">
      {lines.map((line, i) => (
        <Text key={i} style={[styles.text, line.error && styles.error]}>
          {line.text || ' '}
        </Text>
      ))}
      {waiting ? (
        <>
          <Text style={[styles.text, styles.error]}>{waitText(wait)}</Text>
          <Pressable onPress={() => setGoal(null)} hitSlop={8}>
            <Text style={[styles.text, styles.cancel]}>[cancel]</Text>
          </Pressable>
        </>
      ) : checking !== null ? (
        <Text style={styles.text}>{prompt + checking}</Text>
      ) : (
        <View style={styles.row}>
          <Text style={styles.text}>{prompt}</Text>
          <View style={styles.fieldBox}>
            {/* A password shows as stars; the field itself would show dots. */}
            {goal && <Text style={[styles.text, styles.stars]}>{'*'.repeat(input.length)}</Text>}
            <TextInput
              // Another keyboard, and nothing left of the last field.
              key={goal ? 'password' : 'command'}
              ref={fieldRef}
              style={[styles.text, styles.field, goal && styles.hidden]}
              value={input}
              onChangeText={setInput}
              onSubmitEditing={enter}
              blurOnSubmit={false}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={goal !== null}
              maxLength={goal ? 256 : 200}
              cursorColor={TERMINAL.fg}
              accessibilityLabel={goal ? 'Password' : 'Command'}
            />
          </View>
        </View>
      )}
      {/* A tap anywhere below brings the keyboard. */}
      <Pressable style={styles.rest} onPress={() => fieldRef.current?.focus()} accessible={false} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: TERMINAL.bg},
  content: {flexGrow: 1, paddingHorizontal: 12, paddingVertical: 10},
  text: {
    fontFamily: FONT_MONO,
    fontSize: 13,
    lineHeight: 19,
    color: TERMINAL.fg,
  },
  error: {color: TERMINAL.red},
  cancel: {color: TERMINAL.muted},
  row: {flexDirection: 'row'},
  fieldBox: {flex: 1},
  field: {
    padding: 0,
    margin: 0,
    height: 19,
  },
  hidden: {color: 'transparent'},
  stars: {position: 'absolute', left: 0, right: 0},
  rest: {flex: 1, minHeight: 40},
});
