// A custom vertical scroll indicator overlay for ScrollViews.
//
// React Native's native scrollbar can't be styled, so screens hide it
// (showsVerticalScrollIndicator={false}) and render this instead: a thin,
// rounded, themed thumb pinned to the right edge. The parent feeds it the live
// scroll offset (an Animated.Value updated in onScroll) plus the content and
// viewport heights; the thumb sizes and moves proportionally. It fades in while
// scrolling and out after a short idle, and hides entirely when there is nothing
// to scroll.

import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet} from 'react-native';

interface Props {
  /** Live vertical scroll offset (contentOffset.y), updated via scrollY.setValue. */
  scrollY: Animated.Value;
  /** Total scrollable content height (from onContentSizeChange). */
  contentHeight: number;
  /** Visible viewport height (from the ScrollView's onLayout). */
  viewportHeight: number;
  /** Thumb color. */
  color: string;
  /** Minimum thumb length in px. */
  minThumb?: number;
}

export function ScrollBar({scrollY, contentHeight, viewportHeight, color, minThumb = 28}: Props) {
  const opacity = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollable = contentHeight > viewportHeight + 1 && viewportHeight > 0;

  useEffect(() => {
    if (!scrollable) return;
    const id = scrollY.addListener(() => {
      Animated.timing(opacity, {toValue: 1, duration: 120, useNativeDriver: false}).start();
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => {
        Animated.timing(opacity, {toValue: 0, duration: 450, useNativeDriver: false}).start();
      }, 1200);
    });
    return () => {
      scrollY.removeListener(id);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [scrollY, opacity, scrollable]);

  if (!scrollable) return null;

  const trackHeight = viewportHeight;
  const thumbHeight = Math.max(minThumb, trackHeight * (viewportHeight / contentHeight));
  const maxScroll = Math.max(1, contentHeight - viewportHeight);
  const maxTravel = Math.max(0, trackHeight - thumbHeight);
  const translateY = scrollY.interpolate({
    inputRange: [0, maxScroll],
    outputRange: [0, maxTravel],
    extrapolate: 'clamp',
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.thumb, {height: thumbHeight, backgroundColor: color, opacity, transform: [{translateY}]}]}
    />
  );
}

const styles = StyleSheet.create({
  thumb: {
    position: 'absolute',
    top: 0,
    right: 2,
    width: 4,
    borderRadius: 2,
  },
});
