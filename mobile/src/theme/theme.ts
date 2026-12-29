// The colours of the desktop stylesheet (desktop/src/styles/global.css), so both apps
// look the same. The start screen is a dark console in every view.

import {createContext, useContext} from 'react';
import {Platform} from 'react-native';
import {TEXT_SIZES, type Accent, type Look, type Theme} from '@shared/types';

interface AccentColors {
  accent: string;
  accentFg: string;
  bubbleOut: string;
  /** The other person, easy to tell apart from the accent, also for colour-blind eyes. */
  peer: string;
}

interface BaseColors {
  bg: string;
  bgElevated: string;
  bgPanel: string;
  chatBg: string;
  fg: string;
  fgDim: string;
  fgFaint: string;
  border: string;
  /** Between the sections of a page. */
  line: string;
  bubbleIn: string;
  bubbleInFg: string;
  bubbleOutFg: string;
  bubbleOutDim: string;
  linkOut: string;
  tickSent: string;
  tickDelivered: string;
  tickRead: string;
  codeBg: string;
  codeKeyword: string;
  codeString: string;
  codeNumber: string;
  codeComment: string;
  danger: string;
  overlay: string;
}

/** Everything the chat needs to know to draw itself. */
export interface ThemeColors extends BaseColors, AccentColors {
  /** Lines of a console instead of bubbles. */
  terminal: boolean;
  /** Font of the chat; undefined = the system font. */
  font: string | undefined;
  /** Size of the chat text, 1 = normal. */
  scale: number;
  /** Of boxes and buttons. */
  radius: number;
}

/** Constant terminal palette. */
export const TERMINAL = {
  bg: '#0b0f14',
  fg: '#c9d1d9',
  green: '#3fb950',
  cyan: '#56d4dd',
  yellow: '#d29922',
  red: '#f85149',
  muted: '#7d8590',
  prompt: '#7ee787',
} as const;

export const FONT_MONO = Platform.select({ios: 'Menlo', default: 'monospace'});

const CODE_ON_DARK = {
  codeBg: 'rgba(0, 0, 0, 0.24)',
  codeKeyword: '#ff9bb3',
  codeString: '#a8e6a3',
  codeNumber: '#f2cc60',
  codeComment: '#aab4be',
};

const DARK: BaseColors = {
  bg: '#0c1017',
  bgElevated: '#141b24',
  bgPanel: '#0f151d',
  chatBg: '#0b141a',
  fg: '#e6edf3',
  fgDim: '#9aa7b4',
  fgFaint: '#8b98a5',
  border: '#212b36',
  line: '#3a4856',
  bubbleIn: '#1f2c34',
  bubbleInFg: '#e6edf3',
  bubbleOutFg: '#eef4f1',
  bubbleOutDim: 'rgba(255, 255, 255, 0.66)',
  linkOut: '#9fe0ff',
  tickSent: '#a9b4bb',
  tickDelivered: '#f2b84b',
  tickRead: '#53bdeb',
  ...CODE_ON_DARK,
  danger: '#f85149',
  overlay: 'rgba(3, 6, 10, 0.72)',
};

const LIGHT: BaseColors = {
  bg: '#eae6df',
  bgElevated: '#ffffff',
  bgPanel: '#f0f2f5',
  chatBg: '#efeae2',
  fg: '#111b21',
  fgDim: '#54656f',
  fgFaint: '#667781',
  border: '#d1d7db',
  line: '#a9b5bc',
  bubbleIn: '#ffffff',
  bubbleInFg: '#111b21',
  bubbleOutFg: '#111b21',
  bubbleOutDim: 'rgba(17, 27, 33, 0.68)',
  linkOut: '#0a5fae',
  tickSent: '#7a868d',
  tickDelivered: '#a85f00',
  tickRead: '#0a72b8',
  codeBg: 'rgba(0, 0, 0, 0.06)',
  codeKeyword: '#a3184f',
  codeString: '#176129',
  codeNumber: '#854700',
  codeComment: '#535f68',
  danger: '#dd3333',
  overlay: 'rgba(30, 40, 48, 0.45)',
};

const CONSOLE: BaseColors = {
  ...DARK,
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
  linkOut: TERMINAL.cyan,
  // Grey, yellow and blue, easy to tell apart when they are this small.
  tickSent: '#8b949e',
  tickDelivered: '#f2c53d',
  tickRead: '#4f9dff',
  codeBg: '#151d27',
};

/** "[reacted]" in the terminal view. */
export const REACTED = '#ff7ac6';
export const SEARCH_HIT = {backgroundColor: '#f2c94c', color: '#000000'};

const ON_DARK: Record<Accent, AccentColors> = {
  green: {accent: '#3fb950', peer: '#79b8ff', accentFg: '#05210c', bubbleOut: '#144d37'},
  blue: {accent: '#58a6ff', peer: '#e3b341', accentFg: '#04152b', bubbleOut: '#173f6b'},
  teal: {accent: '#39c5bb', peer: '#ff9e64', accentFg: '#03211f', bubbleOut: '#11494a'},
  purple: {accent: '#bc8cff', peer: '#7ee787', accentFg: '#1c0b35', bubbleOut: '#43307a'},
  pink: {accent: '#f778ba', peer: '#a5e075', accentFg: '#330a20', bubbleOut: '#6b2a50'},
  orange: {accent: '#f0883e', peer: '#79b8ff', accentFg: '#2b1200', bubbleOut: '#6a3b14'},
};

const ON_LIGHT: Record<Accent, AccentColors> = {
  green: {accent: '#128c4a', peer: '#0a5fae', accentFg: '#ffffff', bubbleOut: '#d9fdd3'},
  blue: {accent: '#1f6feb', peer: '#8a4b00', accentFg: '#ffffff', bubbleOut: '#d6e8ff'},
  teal: {accent: '#0b7d78', peer: '#a3430a', accentFg: '#ffffff', bubbleOut: '#cdf3ef'},
  purple: {accent: '#7c4ddb', peer: '#1b6b2f', accentFg: '#ffffff', bubbleOut: '#e8dcff'},
  pink: {accent: '#c2387f', peer: '#1b6b2f', accentFg: '#ffffff', bubbleOut: '#ffdcec'},
  orange: {accent: '#b85c00', peer: '#0a5fae', accentFg: '#ffffff', bubbleOut: '#ffe6cc'},
};

const BASE: Record<Theme, BaseColors> = {dark: DARK, light: LIGHT, terminal: CONSOLE};

export const accentColor = (theme: Theme, accent: Accent) => (theme === 'light' ? ON_LIGHT : ON_DARK)[accent].accent;

export function colorsFor(look: Look): ThemeColors {
  const terminal = look.theme === 'terminal';
  return {
    ...BASE[look.theme],
    ...(look.theme === 'light' ? ON_LIGHT : ON_DARK)[look.accent],
    ...(terminal && {bubbleOut: 'transparent'}),
    terminal,
    font: terminal ? FONT_MONO : undefined,
    scale: TEXT_SIZES[look.textSize],
    radius: terminal ? 0 : 9,
  };
}

/** The colours of the view that is on screen, for everything inside the chat. */
export const ColorsContext = createContext<ThemeColors>(null as never);
export const useColors = () => useContext(ColorsContext);
