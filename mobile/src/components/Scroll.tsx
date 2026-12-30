// The scrollbar of the app, in place of the one of the phone. It shows for a moment when
// something opens and while it is scrolled, or always.

import React, {useEffect, useRef, useState} from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {useColors} from '../theme/theme';

/** The bar disappears this long after the last scrolling. */
const SHOWN_MS = 1200;
const SHORTEST = 28;
const THICK = 4;

interface Options {
  horizontal?: boolean;
  /** For a list that starts at its end. */
  inverted?: boolean;
  /** It does not disappear. */
  always?: boolean;
}

/** `props` are for what scrolls, and `bar` goes into the box around it. */
export function useScrollBar({horizontal = false, inverted = false, always = false}: Options = {}) {
  const colors = useColors();
  /** How far it is scrolled, how much is seen, and how much there is. */
  const now = useRef({at: 0, seen: 0, all: 0});
  const [place] = useState(() => new Animated.Value(0));
  const [shown] = useState(() => new Animated.Value(always ? 1 : 0));
  /** Without a length everything fits. */
  const [length, setLength] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const moved = (change: Partial<typeof now.current>) => {
    Object.assign(now.current, change);
    const {at, seen, all} = now.current;
    const rest = all - seen;
    if (!seen || rest < 1) {
      setLength(0);
      return;
    }
    const size = Math.max(SHORTEST, seen ** 2 / all);
    setLength(prev => (Math.abs(size - prev) > 2 ? size : prev));
    const part = Math.max(0, Math.min(1, at / rest));
    place.setValue((inverted ? 1 - part : part) * (seen - size));
    if (always) return;
    Animated.timing(shown, {toValue: 1, duration: 100, useNativeDriver: true}).start();
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => Animated.timing(shown, {toValue: 0, duration: 400, useNativeDriver: true}).start(),
      SHOWN_MS,
    );
  };

  const side = horizontal ? 'width' : 'height';
  return {
    props: {
      onScroll: ({nativeEvent: {contentOffset, contentSize, layoutMeasurement}}: NativeSyntheticEvent<NativeScrollEvent>) =>
        moved({at: horizontal ? contentOffset.x : contentOffset.y, seen: layoutMeasurement[side], all: contentSize[side]}),
      onLayout: ({nativeEvent: {layout}}: LayoutChangeEvent) => moved({seen: layout[side]}),
      onContentSizeChange: (width: number, height: number) => moved({all: horizontal ? width : height}),
      scrollEventThrottle: 16,
      showsVerticalScrollIndicator: false,
      showsHorizontalScrollIndicator: false,
    },
    bar: length > 0 && (
      <Animated.View
        pointerEvents="none"
        style={[
          horizontal ? styles.below : styles.beside,
          {
            [side]: length,
            backgroundColor: colors.fgFaint,
            borderRadius: colors.terminal ? 0 : THICK / 2,
            opacity: shown,
            transform: [horizontal ? {translateX: place} : {translateY: place}],
          },
        ]}
      />
    ),
  };
}

interface Props extends Omit<ScrollViewProps, 'onScroll' | 'style'> {
  ref?: React.Ref<ScrollViewInstance>;
  /** For the box around it. It is as big as what is in it, and smaller without room. */
  style?: StyleProp<ViewStyle>;
  /** It takes all the room there is. */
  fill?: boolean;
  always?: boolean;
}

export function Scroll({style, fill = false, always, horizontal, onLayout, onContentSizeChange, ...rest}: Props) {
  const {props, bar} = useScrollBar({horizontal: Boolean(horizontal), always});
  return (
    <View style={[fill ? styles.fill : styles.fit, style]}>
      <ScrollView
        {...rest}
        {...props}
        horizontal={horizontal}
        style={fill ? styles.fill : styles.fit}
        onLayout={event => {
          props.onLayout(event);
          onLayout?.(event);
        }}
        onContentSizeChange={(width, height) => {
          props.onContentSizeChange(width, height);
          onContentSizeChange?.(width, height);
        }}
      />
      {bar}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1},
  fit: {flexGrow: 0, flexShrink: 1},
  beside: {position: 'absolute', top: 0, right: 2, width: THICK},
  below: {position: 'absolute', left: 0, bottom: 2, height: THICK},
});
