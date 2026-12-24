// The idle Terminal view: a boot sequence, then an endless stream of console
// lines. It can also be typed in: a tap opens the keyboard, and the first key
// stops the stream, like Ctrl+C does in a real terminal. A small pretend shell
// (shared/shell.ts) answers. Left alone for a while, it goes back to the stream.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent} from 'react-native';
import {Shell} from '@shared/shell';
import {ScrollBar} from './ScrollBar';
import {
  BANNER,
  BOOT_SEQUENCE,
  bootLineDelay,
  makeLine,
  makeTerminalLine,
  nextDelay,
  progressBar,
  progressFrameDelay,
  progressIncrement,
  type TerminalLine,
  type TerminalLineKind,
} from '../lib/terminalFeed';
import {TERMINAL, FONT_MONO} from '../theme/theme';

interface Props {
  configError: string | null;
  /** Nothing lies on top of it, so it can be typed in. */
  active: boolean;
}

const MAX_LINES = 400;
/** Go back to the stream after this long without a key. */
const RESUME_AFTER_MS = 90_000;

/** What the screen is doing: starting up, following the log, or waiting for input. */
type Run = 'boot' | 'follow' | 'shell';

function colorForKind(kind: TerminalLineKind): string {
  switch (kind) {
    case 'ok':
      return TERMINAL.green;
    case 'warn':
      return TERMINAL.yellow;
    case 'error':
      return TERMINAL.red;
    case 'progress':
      return TERMINAL.cyan;
    case 'muted':
      return TERMINAL.muted;
    case 'prompt':
      return TERMINAL.prompt;
    case 'info':
    default:
      return TERMINAL.fg;
  }
}

export function Terminal({configError, active}: Props) {
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [run, setRun] = useState<{kind: Run; id: number}>({kind: 'boot', id: 0});
  const shell = useRef(new Shell());
  const [prompt, setPrompt] = useState(() => shell.current.prompt());
  const [input, setInput] = useState('');
  const inputRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const [contentHeight, setContentHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  const start = useCallback((kind: Run) => setRun(prev => ({kind, id: prev.id + 1})), []);

  const append = useCallback((...added: TerminalLine[]) => {
    setLines(prev => {
      const next = prev.concat(added);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, []);

  const print = useCallback(
    (kind: TerminalLineKind, ...texts: string[]) => append(...texts.map(text => makeTerminalLine(kind, text))),
    [append],
  );

  useEffect(() => {
    if (run.kind === 'shell') return;
    let cancelled = false;
    const alive = () => !cancelled;
    const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    const updateLast = (text: string) =>
      setLines(prev => {
        if (prev.length === 0) return prev;
        const copy = prev.slice();
        copy[copy.length - 1] = {...copy[copy.length - 1], text};
        return copy;
      });

    const boot = async () => {
      print('ok', BANNER);
      if (configError) print('error', `config: ${configError}`);

      for (const step of BOOT_SEQUENCE) {
        if (!alive()) return;
        if (step.type === 'line') {
          print(step.kind, step.text);
          await sleep(step.pause ?? bootLineDelay());
        } else {
          print('progress', `${step.label} ${progressBar(0)}`);
          let pct = 0;
          while (pct < 100) {
            if (!alive()) return;
            pct = Math.min(100, pct + progressIncrement());
            updateLast(`${step.label} ${progressBar(pct)}`);
            await sleep(progressFrameDelay());
          }
          if (!alive()) return;
          print('ok', `[  OK  ] ${step.done ?? 'done.'}`);
          await sleep(step.pause ?? bootLineDelay());
        }
      }
      if (alive()) print('ok', '[  OK  ] Boot sequence complete - system ready.');
    };

    void (async () => {
      if (run.kind === 'boot') await boot();
      while (alive()) {
        append(makeLine());
        await sleep(nextDelay());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [run, configError, append, print]);

  // Left alone, the shell goes back to following the log.
  useEffect(() => {
    if (run.kind !== 'shell') return;
    const timer = setTimeout(() => {
      setInput('');
      print('prompt', `${prompt} journalctl --follow`);
      start('follow');
    }, RESUME_AFTER_MS);
    return () => clearTimeout(timer);
  }, [run, input, lines, prompt, print, start]);

  useEffect(() => {
    if (!active) inputRef.current?.blur();
  }, [active]);

  const onChangeText = (text: string) => {
    // Stop the stream, so the screen stands still while someone types.
    if (run.kind !== 'shell') {
      print('info', '^C');
      start('shell');
    }
    setInput(text);
  };

  const submit = () => {
    if (run.kind !== 'shell') {
      onChangeText('');
      return;
    }
    const result = shell.current.run(input);
    if (result.clear) setLines([]);
    else print('prompt', `${prompt} ${input}`);
    print('info', ...result.lines);
    setPrompt(shell.current.prompt());
    setInput('');
    if (result.restart) start('boot');
    else if (result.follow) start('follow');
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.setValue(e.nativeEvent.contentOffset.y);
  };

  return (
    <View style={styles.container}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onLayout={e => setViewportHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => {
          setContentHeight(h);
          scrollRef.current?.scrollToEnd({animated: false});
        }}>
        <Pressable
          style={styles.screen}
          accessible={false}
          disabled={!active}
          onPress={() => {
            // Focus alone does not bring back a keyboard that was closed.
            inputRef.current?.blur();
            inputRef.current?.focus();
          }}>
          {lines.map(line => (
            <Text key={line.id} style={[styles.line, {color: colorForKind(line.kind)}]}>
              {line.text}
            </Text>
          ))}
          <Text style={[styles.line, {color: TERMINAL.fg}]}>
            {run.kind === 'shell' && (
              <>
                <Text style={{color: TERMINAL.prompt}}>{prompt}</Text> {input}
              </>
            )}
            <Text style={{backgroundColor: TERMINAL.green}}> </Text>
          </Text>
        </Pressable>
      </ScrollView>
      {/* The real input is invisible: the last line shows what is typed. */}
      <TextInput
        ref={inputRef}
        style={styles.input}
        value={input}
        onChangeText={onChangeText}
        onSubmitEditing={submit}
        blurOnSubmit={false}
        caretHidden
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        // Keeps the keyboard from suggesting and learning words.
        keyboardType="visible-password"
        maxLength={500}
        editable={active}
        accessibilityLabel="Terminal"
      />
      <ScrollBar
        scrollY={scrollY}
        contentHeight={contentHeight}
        viewportHeight={viewportHeight}
        color={TERMINAL.green}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: TERMINAL.bg,
  },
  scroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
  },
  screen: {
    flexGrow: 1,
    padding: 14,
  },
  input: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: 1,
    height: 1,
    padding: 0,
    opacity: 0,
  },
  line: {
    fontFamily: FONT_MONO,
    fontSize: 12.5,
    lineHeight: 19,
  },
});
