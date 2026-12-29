// A block of code in a message, with a button that copies only the code. It is as wide
// as its code; what does not fit is scrolled sideways.

import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {highlightCode} from '@shared/highlight';

import {FONT_MONO, useColors} from '../theme/theme';
import {CodeText} from './CodeText';
import {FOLD_FROM, RestButton, SHOWN_LINES, useGrowing} from './LongText';

/** The button says so for this long. */
const COPIED_MS = 1500;

interface Props {
  code: string;
  lang?: string;
  /** The code with marked search matches, while something is searched. */
  children?: React.ReactNode;
}

export function CodeBlock({code, lang, children}: Props) {
  const colors = useColors();
  const [result, setResult] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const {onLayout, opening} = useGrowing();
  const lines = code.split('\n');
  const long = lines.length >= FOLD_FROM && !children;
  const shown = long && !open ? lines.slice(0, SHOWN_LINES).join('\n') : code;

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = () =>
    Clipboard.setStringAsync(code).then(
      () => setResult('copied'),
      () => setResult('not copied'),
    );
  const font = {fontFamily: FONT_MONO, fontSize: 12.5 * colors.scale, lineHeight: 18 * colors.scale};

  return (
    <View onLayout={onLayout} style={[styles.block, {backgroundColor: colors.codeBg, borderRadius: colors.radius * 0.7}]}>
      <View style={[styles.bar, {borderBottomColor: colors.border}]}>
        <Text style={[font, {color: colors.fgDim}]}>{lang ?? 'code'}</Text>
        <Pressable onPress={() => void copy()} hitSlop={10} accessibilityLabel="Copy code">
          <Text style={[font, {color: colors.fgDim}]}>{result ?? 'copy'}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal persistentScrollbar contentContainerStyle={styles.text}>
        <Text style={[font, {color: colors.fg}]}>{children ?? <CodeText tokens={highlightCode(shown, lang)} />}</Text>
      </ScrollView>
      {long && (
        <View style={[styles.rest, {borderTopColor: colors.border}]}>
          <RestButton open={open} rest={`show ${lines.length - SHOWN_LINES} more lines`} onPress={() => setOpen(opening(!open))} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {alignSelf: 'flex-start', maxWidth: '100%', marginVertical: 4, overflow: 'hidden'},
  bar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 24,
    borderBottomWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  text: {paddingHorizontal: 10, paddingTop: 7, paddingBottom: 10},
  rest: {borderTopWidth: 1, paddingHorizontal: 10, paddingVertical: 4},
});
