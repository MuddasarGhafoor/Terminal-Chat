import React, {useEffect, useRef, useState} from 'react';
import {Animated, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent} from 'react-native';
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
}

const MAX_LINES = 400;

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
    case 'info':
    default:
      return TERMINAL.fg;
  }
}

export function Terminal({configError}: Props) {
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const runId = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const [contentHeight, setContentHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  useEffect(() => {
    const myRun = ++runId.current;
    let cancelled = false;

    const alive = () => !cancelled && runId.current === myRun;
    const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    const append = (line: TerminalLine) =>
      setLines(prev => {
        const next = prev.concat(line);
        return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
      });
    const updateLast = (text: string) =>
      setLines(prev => {
        if (prev.length === 0) return prev;
        const copy = prev.slice();
        copy[copy.length - 1] = {...copy[copy.length - 1], text};
        return copy;
      });

    const run = async () => {
      append(makeTerminalLine('ok', BANNER));
      if (configError) {
        append(makeTerminalLine('error', `config: ${configError}`));
      }

      for (const step of BOOT_SEQUENCE) {
        if (!alive()) return;
        if (step.type === 'line') {
          append(makeTerminalLine(step.kind, step.text));
          await sleep(step.pause ?? bootLineDelay());
        } else {
          append(makeTerminalLine('progress', `${step.label} ${progressBar(0)}`));
          let pct = 0;
          while (pct < 100) {
            if (!alive()) return;
            pct = Math.min(100, pct + progressIncrement());
            updateLast(`${step.label} ${progressBar(pct)}`);
            await sleep(progressFrameDelay());
          }
          append(makeTerminalLine('ok', `[  OK  ] ${step.done ?? 'done.'}`));
          await sleep(step.pause ?? bootLineDelay());
        }
      }

      if (!alive()) return;
      append(makeTerminalLine('ok', '[  OK  ] Boot sequence complete — system ready.'));

      while (alive()) {
        append(makeLine());
        await sleep(nextDelay());
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [configError]);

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
        onLayout={e => setViewportHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => {
          setContentHeight(h);
          scrollRef.current?.scrollToEnd({animated: false});
        }}>
        {lines.map(line => (
          <Text key={line.id} style={[styles.line, {color: colorForKind(line.kind)}]}>
            {line.text}
          </Text>
        ))}
      </ScrollView>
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
    padding: 14,
  },
  line: {
    fontFamily: FONT_MONO,
    fontSize: 12.5,
    lineHeight: 19,
  },
});
