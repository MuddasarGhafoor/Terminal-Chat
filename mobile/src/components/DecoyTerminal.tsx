// Made-up console output that never ends, instead of the start screen (a setting), like
// desktop/src/components/DecoyTerminal.tsx. Holding the screen ends it.

import {useEffect, useRef, useState} from 'react';
import {AppState, Pressable, ScrollView, StyleSheet, Text, type ScrollViewInstance} from 'react-native';
import {BANNER, BOOT_STEPS, logLine, pauseMs, progressBar, type FeedKind, type FeedLine} from '@shared/decoyFeed';

import {FONT_MONO, TERMINAL} from '../theme/theme';

/** Older lines are dropped. */
const MAX_LINES = 90;

const COLORS: Partial<Record<FeedKind, string>> = {
  ok: TERMINAL.green,
  muted: TERMINAL.muted,
  error: TERMINAL.red,
  warn: TERMINAL.yellow,
  progress: TERMINAL.cyan,
};

export function DecoyTerminal({onExit}: {onExit: () => void}) {
  const [lines, setLines] = useState<FeedLine[]>([{kind: 'plain', text: BANNER}]);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let alive = true;
    const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
    const print = (kind: FeedKind, text: string) =>
      alive && setLines(prev => [...prev, {kind, text}].slice(-MAX_LINES));
    const rewrite = (text: string) =>
      alive && setLines(prev => [...prev.slice(0, -1), {...prev[prev.length - 1], text}]);

    void (async () => {
      for (const step of BOOT_STEPS) {
        await sleep(pauseMs(180, 520));
        if (!alive) return;
        if (step.kind !== 'progress') {
          print(step.kind, step.text);
          continue;
        }
        print('plain', `${step.text} ...`);
        print('progress', progressBar(0));
        for (let percent = 0; percent < 100 && alive; percent += pauseMs(3, 13)) {
          rewrite(progressBar(percent));
          await sleep(pauseMs(45, 150));
        }
        rewrite(progressBar(100));
        print('ok', `[  OK  ] ${step.done}`);
      }
      while (alive) {
        await sleep(pauseMs(320, 1050));
        if (AppState.currentState !== 'active') continue;
        const {kind, text} = logLine();
        print(kind, text);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.screen}
      contentContainerStyle={styles.content}
      onContentSizeChange={() => scrollRef.current?.scrollToEnd({animated: false})}
      showsVerticalScrollIndicator={false}>
      <Pressable style={styles.lines} onLongPress={onExit} delayLongPress={700}>
        {lines.map((line, i) => (
          <Text key={i} style={[styles.text, {color: COLORS[line.kind] ?? TERMINAL.fg}]}>
            {line.text}
          </Text>
        ))}
        <Text style={styles.text}>█</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: TERMINAL.bg},
  content: {flexGrow: 1},
  lines: {flex: 1, paddingHorizontal: 12, paddingVertical: 10},
  text: {fontFamily: FONT_MONO, fontSize: 11.5, lineHeight: 17, color: TERMINAL.fg},
});
