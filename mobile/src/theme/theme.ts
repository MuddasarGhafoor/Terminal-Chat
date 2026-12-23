// Theme palette, ported 1:1 from the desktop stylesheet
// (desktop/src/styles/global.css) so the two clients look identical. The
// terminal is always a dark console regardless of theme; only the chat switches.

import {Platform} from 'react-native';
import type {Theme} from '@shared/types';

export interface ThemeColors {
  bg: string;
  bgElevated: string;
  bgPanel: string;
  chatBg: string;
  fg: string;
  fgDim: string;
  fgFaint: string;
  border: string;
  accent: string;
  accentFg: string;
  bubbleIn: string;
  bubbleOut: string;
  bubbleInFg: string;
  bubbleOutFg: string;
  tickRead: string;
  danger: string;
  overlay: string;
  linkOut: string;
}

export const DARK: ThemeColors = {
  bg: '#0c1017',
  bgElevated: '#141b24',
  bgPanel: '#0f151d',
  chatBg: '#0b141a',
  fg: '#e6edf3',
  fgDim: '#9aa7b4',
  fgFaint: '#6b7684',
  border: '#212b36',
  accent: '#3fb950',
  accentFg: '#05210c',
  bubbleIn: '#1f2c34',
  bubbleOut: '#144d37',
  bubbleInFg: '#e6edf3',
  bubbleOutFg: '#e6f5ec',
  tickRead: '#53bdeb',
  danger: '#f85149',
  overlay: 'rgba(3, 6, 10, 0.72)',
  linkOut: '#9fe0ff',
};

export const LIGHT: ThemeColors = {
  bg: '#eae6df',
  bgElevated: '#ffffff',
  bgPanel: '#f0f2f5',
  chatBg: '#efeae2',
  fg: '#111b21',
  fgDim: '#54656f',
  fgFaint: '#8696a0',
  border: '#d1d7db',
  accent: '#128c4a',
  accentFg: '#ffffff',
  bubbleIn: '#ffffff',
  bubbleOut: '#d9fdd3',
  bubbleInFg: '#111b21',
  bubbleOutFg: '#111b21',
  tickRead: '#53bdeb',
  danger: '#dd3333',
  overlay: 'rgba(30, 40, 48, 0.45)',
  linkOut: '#0a6bc2',
};

/** Constant terminal palette (the disguise is always a dark console). */
export const TERMINAL = {
  bg: '#0b0f14',
  fg: '#c9d1d9',
  green: '#3fb950',
  cyan: '#56d4dd',
  yellow: '#d29922',
  red: '#f85149',
  muted: '#6e7681',
  prompt: '#7ee787',
} as const;

/** Platform monospace font for the terminal disguise. */
export const FONT_MONO = Platform.select({android: 'monospace', ios: 'Menlo', default: 'monospace'});

export function colorsFor(theme: Theme): ThemeColors {
  return theme === 'dark' ? DARK : LIGHT;
}
