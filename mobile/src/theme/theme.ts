// Theme palette, ported 1:1 from the desktop stylesheet
// (desktop/src/styles/global.css) so the two clients look identical. The
// terminal is always a dark console regardless of theme; only the chat switches.

import {Platform} from 'react-native';
import {TEXT_SIZES, type Accent, type Look, type Theme} from '@shared/types';

interface AccentColors {
  accent: string;
  accentFg: string;
  bubbleOut: string;
}

interface Palette extends AccentColors {
  bg: string;
  bgElevated: string;
  bgPanel: string;
  chatBg: string;
  fg: string;
  fgDim: string;
  fgFaint: string;
  border: string;
  bubbleIn: string;
  bubbleInFg: string;
  bubbleOutFg: string;
  tickRead: string;
  danger: string;
  overlay: string;
  bubbleOutDim: string;
  linkOut: string;
}

/** Everything the chat needs to know to draw itself. */
export interface ThemeColors extends Palette {
  /** Lines of a console instead of bubbles. */
  terminal: boolean;
  /** Font of the chat; undefined = the system font. */
  font: string | undefined;
  /** Size of the chat text, 1 = normal. */
  scale: number;
}

type BasePalette = Omit<Palette, keyof AccentColors>;

const DARK: BasePalette = {
  bg: '#0c1017',
  bgElevated: '#141b24',
  bgPanel: '#0f151d',
  chatBg: '#0b141a',
  fg: '#e6edf3',
  fgDim: '#9aa7b4',
  fgFaint: '#6b7684',
  border: '#212b36',
  bubbleIn: '#1f2c34',
  bubbleInFg: '#e6edf3',
  bubbleOutFg: '#eef4f1',
  bubbleOutDim: 'rgba(255, 255, 255, 0.66)',
  tickRead: '#53bdeb',
  danger: '#f85149',
  overlay: 'rgba(3, 6, 10, 0.72)',
  linkOut: '#9fe0ff',
};

const LIGHT: BasePalette = {
  bg: '#eae6df',
  bgElevated: '#ffffff',
  bgPanel: '#f0f2f5',
  chatBg: '#efeae2',
  fg: '#111b21',
  fgDim: '#54656f',
  fgFaint: '#8696a0',
  border: '#d1d7db',
  bubbleIn: '#ffffff',
  bubbleInFg: '#111b21',
  bubbleOutFg: '#111b21',
  bubbleOutDim: 'rgba(17, 27, 33, 0.58)',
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

const CONSOLE: BasePalette = {
  bg: TERMINAL.bg,
  bgElevated: '#121922',
  bgPanel: '#0d131a',
  chatBg: TERMINAL.bg,
  fg: TERMINAL.fg,
  fgDim: '#8b949e',
  fgFaint: TERMINAL.muted,
  border: '#1d2733',
  bubbleIn: 'transparent',
  bubbleInFg: TERMINAL.fg,
  bubbleOutFg: TERMINAL.fg,
  bubbleOutDim: TERMINAL.muted,
  tickRead: TERMINAL.cyan,
  danger: '#f85149',
  overlay: 'rgba(3, 6, 10, 0.72)',
  linkOut: TERMINAL.cyan,
};

const ON_DARK: Record<Accent, AccentColors> = {
  green: {accent: '#3fb950', accentFg: '#05210c', bubbleOut: '#144d37'},
  blue: {accent: '#58a6ff', accentFg: '#04152b', bubbleOut: '#173f6b'},
  teal: {accent: '#39c5bb', accentFg: '#03211f', bubbleOut: '#11494a'},
  purple: {accent: '#bc8cff', accentFg: '#1c0b35', bubbleOut: '#43307a'},
  pink: {accent: '#f778ba', accentFg: '#330a20', bubbleOut: '#6b2a50'},
  orange: {accent: '#f0883e', accentFg: '#2b1200', bubbleOut: '#6a3b14'},
};

const ON_LIGHT: Record<Accent, AccentColors> = {
  green: {accent: '#128c4a', accentFg: '#ffffff', bubbleOut: '#d9fdd3'},
  blue: {accent: '#1f6feb', accentFg: '#ffffff', bubbleOut: '#d6e8ff'},
  teal: {accent: '#0b7d78', accentFg: '#ffffff', bubbleOut: '#cdf3ef'},
  purple: {accent: '#7c4ddb', accentFg: '#ffffff', bubbleOut: '#e8dcff'},
  pink: {accent: '#c2387f', accentFg: '#ffffff', bubbleOut: '#ffdcec'},
  orange: {accent: '#b85c00', accentFg: '#ffffff', bubbleOut: '#ffe6cc'},
};

const BASE: Record<Theme, BasePalette> = {dark: DARK, light: LIGHT, terminal: CONSOLE};

export function colorsFor(look: Look): ThemeColors {
  const terminal = look.theme === 'terminal';
  const accent = (look.theme === 'light' ? ON_LIGHT : ON_DARK)[look.accent];
  return {
    ...BASE[look.theme],
    ...accent,
    ...(terminal && {bubbleOut: 'transparent'}),
    terminal,
    font: terminal ? FONT_MONO : undefined,
    scale: TEXT_SIZES[look.textSize],
  };
}
