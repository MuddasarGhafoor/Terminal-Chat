// The terminal view and the bubble views (dark and light) each have a look of their own.

import { lookFrom, oneOf, THEMES, type Look, type Theme } from "../types";

type View = "terminal" | "bubbles";

export interface Looks {
  theme: Theme;
  terminal: Look;
  bubbles: Look;
}

/** How each part is called in the settings. The bubbles have "bubbles_" before it. */
const SAVED_AS: Record<Exclude<keyof Look, "theme" | "lineStyle">, string> = {
  accent: "accent",
  textSize: "text_size",
  clock: "clock",
  tickStyle: "tick_style",
  hidden: "hidden",
  timeSide: "time_side",
};
const PARTS = Object.entries(SAVED_AS) as [keyof typeof SAVED_AS, string][];
const prefix = (view: View) => (view === "bubbles" ? "bubbles_" : "");

const viewOf = (theme: Theme): View => (theme === "terminal" ? "terminal" : "bubbles");

export function looksFrom(saved: Record<string, string>): Looks {
  // Before they were separate, both views had what the terminal has now.
  const read = (view: View) =>
    lookFrom(Object.fromEntries(PARTS.map(([part, key]) => [part, saved[prefix(view) + key] ?? saved[key]])));
  return { theme: oneOf(THEMES, saved.theme, "terminal"), terminal: read("terminal"), bubbles: read("bubbles") };
}

/** The look of the view that is on screen. */
export const currentLook = ({ theme, ...looks }: Looks): Look => ({ ...looks[viewOf(theme)], theme });

/** Take over a changed look. Going to the other view changes nothing else. */
export function withLook(looks: Looks, next: Look): Looks {
  const view = viewOf(next.theme);
  return { ...looks, theme: next.theme, ...(view === viewOf(looks.theme) && { [view]: next }) };
}

export function looksToSave(looks: Looks): Record<string, string> {
  const saved: Record<string, string> = { theme: looks.theme };
  for (const view of ["terminal", "bubbles"] as const) {
    for (const [part, key] of PARTS) saved[prefix(view) + key] = String(looks[view][part]);
  }
  return saved;
}
