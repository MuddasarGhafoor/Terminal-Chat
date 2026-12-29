// A long message shows its first lines, and a button for the rest.

import React, {createContext, useContext, useRef, useState} from 'react';
import {Pressable, Text, View, type LayoutChangeEvent, type StyleProp, type TextStyle} from 'react-native';

import {useColors} from '../theme/theme';

/** A long text or code shows this many lines ... */
export const SHOWN_LINES = 12;
/** ... but is shown whole when it has only a few more. */
export const FOLD_FROM = SHOWN_LINES + 4;

/** Shorter texts have fewer lines than that on the smallest phone. */
const mayBeLong = (text: string) => text.length > 250 || text.split('\n').length >= FOLD_FROM;

/** Tells the list that something in it has become so much higher. */
export const GrowContext = createContext<(by: number) => void>(() => undefined);

/** The list holds on to what is below, so without this the rest of a text would open
 *  upwards, away from where somebody reads. */
export function useGrowing() {
  const grow = useContext(GrowContext);
  const height = useRef(0);
  const isOpening = useRef(false);
  return {
    onLayout: (e: LayoutChangeEvent) => {
      const {height: now} = e.nativeEvent.layout;
      if (isOpening.current && now > height.current) grow(now - height.current);
      isOpening.current = false;
      height.current = now;
    },
    /** Call it with whether it opens now. */
    opening: (open: boolean) => (isOpening.current = open),
  };
}

/** Shows the rest of something long, or hides it again. */
export function RestButton({open, rest, onPress}: {open: boolean; rest: string; onPress: () => void}) {
  const colors = useColors();
  const label = open ? 'show less' : rest;
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button">
      <Text
        style={{
          color: colors.terminal ? colors.fgDim : colors.tickRead,
          fontFamily: colors.font,
          fontSize: 14 * colors.scale,
          lineHeight: 22 * colors.scale,
        }}>
        {colors.terminal ? `[${label}]` : label}
      </Text>
    </Pressable>
  );
}

interface Props {
  /** The same as the children, without formatting. */
  text: string;
  /** Show all of it, because something in it was searched for. */
  whole: boolean;
  style: StyleProp<TextStyle>;
  children: React.ReactNode;
}

export function LongText({text, whole, style, children}: Props) {
  const [lines, setLines] = useState(0);
  const [open, setOpen] = useState(false);
  const {onLayout, opening} = useGrowing();
  const measured = mayBeLong(text) && !whole;
  const long = measured && lines >= FOLD_FROM;
  return (
    <View onLayout={onLayout}>
      {/* How many lines it has depends on the width, so all of them are counted once. */}
      <Text
        style={style}
        numberOfLines={long && !open ? SHOWN_LINES : undefined}
        onTextLayout={measured && !long ? e => setLines(e.nativeEvent.lines.length) : undefined}>
        {children}
      </Text>
      {long && <RestButton open={open} rest="read more" onPress={() => setOpen(opening(!open))} />}
    </View>
  );
}
