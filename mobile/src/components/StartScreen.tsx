// The first screen, and what is left when the chat is locked: a console with a few start
// lines that stays as it is until someone enters a command, like
// desktop/src/components/StartScreen.tsx. A fingerprint or a PIN can take the place of
// the password. With the decoy terminal switched on, that comes first, and again when
// nobody types for a while.

import {useCallback, useEffect, useRef, useState} from 'react';
import {
  BackHandler,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from 'react-native';
import {Eye, EyeOff} from 'lucide-react-native';
import {
  parseStart,
  passwordPrompt,
  pinPrompt,
  startHelp,
  startLines,
  startPrompt,
  unknownStart,
  versionLine,
  waitText,
} from '@shared/console';

import {version} from '../../package.json';
import {api, errorText, type Bootstrap, type LoginResult} from '../core/api';
import {startDemo} from '../lib/demo';
import {pickText} from '../lib/pick';
import {useBack} from '../lib/useBack';
import {FONT_MONO, TERMINAL} from '../theme/theme';
import {DecoyTerminal} from './DecoyTerminal';
import {Scroll} from './Scroll';

/** What the password was asked for. */
export type Goal = 'chat' | 'settings';

interface Props {
  bootstrap: Bootstrap;
  onAuthenticated: (result: LoginResult, goal: Goal) => void;
  /** The setup file was good; load the account. */
  onAccountReady: () => void;
}

interface Line {
  text: string;
  error?: boolean;
}

const MAX_LINES = 300;
/** The decoy terminal comes back after this long without a key. */
const DECOY_AFTER_MS = 90_000;

const SETUP = [
  'First-time setup. Create both accounts in the app for the computer, or ask the other person to do it.',
  'It makes a file with a name like setup-NAME.json for each account. Bring yours to this phone, and choose it now.',
  '',
];

export function StartScreen({bootstrap, onAuthenticated, onAccountReady}: Props) {
  const {username, configError, needsSetup} = bootstrap;
  const [lines, setLines] = useState<Line[]>(() => [
    ...startLines(version, needsSetup).map(text => ({text})),
    ...(configError ? [{text: configError, error: true}] : []),
  ]);
  const [input, setInput] = useState('');
  /** Set while the password is asked for. */
  const [goal, setGoal] = useState<Goal | null>(null);
  /** What can open the chat besides the password. */
  const [unlock, setUnlock] = useState({pin: false, fingerprint: false});
  /** The PIN is asked for, and not the password. */
  const [byPin, setByPin] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The password can be read. */
  const [shown, setShown] = useState(false);
  /** Seconds left after too many wrong passwords. */
  const [wait, setWait] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const fieldRef = useRef<TextInputInstance>(null);

  const print = (...added: Line[]) => setLines(prev => prev.concat(added).slice(-MAX_LINES));
  const say = (...texts: string[]) => print(...texts.map(text => ({text})));
  const complain = (text: string) => print({text, error: true});

  const waiting = goal !== null && wait > 0 && !byPin;
  const prompt = goal ? (byPin ? pinPrompt : passwordPrompt)(username) : startPrompt(username);

  // Without an account there is nothing to hide yet.
  const canHide = bootstrap.options.decoyTerminal && !needsSetup;
  const [hiding, setHiding] = useState(canHide);
  useEffect(() => {
    if (!canHide || hiding || busy) return;
    const timer = setTimeout(() => {
      setInput('');
      setGoal(null);
      setHiding(true);
      Keyboard.dismiss();
    }, DECOY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [canHide, hiding, busy, goal, input, lines]);

  const checkState = useCallback(async () => {
    const state = await api.loginState().catch(() => ({wait: 0, pin: false, fingerprint: false}));
    setWait(state.wait);
    setUnlock(state);
    if (!state.pin) setByPin(false);
    return state;
  }, []);

  // Ask every second instead of counting here: a wrong password can come from elsewhere.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void checkState(), 1000);
    return () => clearInterval(timer);
  }, [waiting, checkState]);

  const cancel = () => {
    if (busy) return;
    say(`${prompt}^C`);
    setInput('');
    setGoal(null);
  };
  useBack(goal !== null && !hiding, cancel);

  /** Open the chat; what was typed stays on the line as stars when that fails. */
  const open = async (next: Goal, result: Promise<LoginResult | null>, typed?: string) => {
    setBusy(true);
    try {
      const session = await result;
      if (session) {
        onAuthenticated(session, next);
        return;
      }
    } catch (err) {
      if (typed !== undefined) say(prompt + '*'.repeat(typed.length));
      complain(errorText(err));
      await checkState();
    }
    setInput('');
    setBusy(false);
  };

  const ask = async (next: Goal) => {
    const {pin, fingerprint} = await checkState();
    setByPin(pin);
    setShown(false);
    setGoal(next);
    if (fingerprint) await open(next, api.loginWithFingerprint());
  };

  const setup = async () => {
    say(...SETUP);
    setBusy(true);
    try {
      const file = await pickText();
      if (file) {
        await api.importSetup(file.text);
        onAccountReady();
        return;
      }
      say('No file was chosen. To try again, enter "setup".', '');
    } catch (err) {
      complain(errorText(err));
    }
    setBusy(false);
  };

  const run = (line: string) => {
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
        if (needsSetup) void setup();
        else if (configError) complain(configError);
        else void ask(command);
        break;
      case 'demo':
        onAuthenticated(startDemo(), 'chat');
        break;
      case 'setup':
        if (needsSetup) void setup();
        else say('This app already has an account.', '');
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

  const enter = () => {
    if (busy) return;
    if (!goal) {
      setInput('');
      run(input);
    } else if (input) {
      void open(goal, api.login(input), input);
    }
  };

  const toEnd = () => scrollRef.current?.scrollToEnd({animated: false});

  if (hiding) return <DecoyTerminal onExit={() => setHiding(false)} />;

  const word = (label: string, press: () => void) => (
    <Pressable onPress={press} hitSlop={10} disabled={busy} accessibilityRole="button">
      <Text style={[styles.text, styles.word]}>[{label}]</Text>
    </Pressable>
  );
  const Icon = shown ? EyeOff : Eye;

  return (
    <Scroll
      ref={scrollRef}
      fill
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
        <Text style={[styles.text, styles.error]}>{waitText(wait)}</Text>
      ) : (
        <View style={styles.row}>
          <Text style={styles.text}>{prompt}</Text>
          <View style={styles.fieldBox}>
            {/* A password shows as stars; the field itself would show dots. */}
            {goal && !shown && <Text style={[styles.text, styles.stars]}>{'*'.repeat(input.length)}</Text>}
            <TextInput
              // Another keyboard, and nothing left of the last field.
              key={goal ? (byPin ? 'pin' : 'password') : 'command'}
              ref={fieldRef}
              style={[styles.text, styles.field, goal && !shown && styles.hidden]}
              value={input}
              onChangeText={text => !busy && setInput(text)}
              onSubmitEditing={enter}
              submitBehavior="submit"
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={goal && byPin ? 'number-pad' : 'default'}
              secureTextEntry={goal !== null && !shown}
              maxLength={goal ? 400 : 200}
              cursorColor={TERMINAL.fg}
              accessibilityLabel={goal ? (byPin ? 'PIN' : 'Password') : 'Command'}
            />
          </View>
          {goal && input !== '' && (
            <Pressable
              onPress={() => setShown(!shown)}
              hitSlop={12}
              accessibilityLabel={shown ? 'Hide what is typed' : 'Show what is typed'}>
              <Icon size={17} color={TERMINAL.muted} />
            </Pressable>
          )}
        </View>
      )}
      {goal && (
        <View style={styles.words}>
          {unlock.fingerprint && word('fingerprint', () => void open(goal, api.loginWithFingerprint()))}
          {unlock.pin &&
            word(byPin ? 'password' : 'PIN', () => {
              setInput('');
              setByPin(!byPin);
            })}
          {word('cancel', cancel)}
        </View>
      )}
      {/* A tap anywhere below brings the keyboard. */}
      <Pressable style={styles.rest} onPress={() => fieldRef.current?.focus()} accessible={false} />
    </Scroll>
  );
}

const styles = StyleSheet.create({
  screen: {backgroundColor: TERMINAL.bg},
  content: {flexGrow: 1, paddingHorizontal: 12, paddingVertical: 10},
  text: {fontFamily: FONT_MONO, fontSize: 13, lineHeight: 19, color: TERMINAL.fg},
  error: {color: TERMINAL.red},
  row: {flexDirection: 'row'},
  fieldBox: {flex: 1},
  field: {padding: 0, margin: 0, height: 19},
  hidden: {color: 'transparent'},
  stars: {position: 'absolute', left: 0, right: 0},
  words: {flexDirection: 'row', gap: 18, marginTop: 10},
  word: {color: TERMINAL.muted},
  rest: {flex: 1, minHeight: 40},
});
