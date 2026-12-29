// Date/time formatting helpers for the chat UI (WhatsApp-style).

import { clockTime } from "@shared/console";
import type { Clock } from "../types";

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** WhatsApp-style date separator label: Today / Yesterday / full date. */
export function formatDateSeparator(ms: number): string {
  const today = startOfDay(Date.now());
  const day = startOfDay(ms);
  const dayDiff = Math.round((today - day) / 86_400_000);

  if (dayDiff === 0) return "Today";
  if (dayDiff === 1) return "Yesterday";

  const d = new Date(ms);
  if (dayDiff < 7) {
    return d.toLocaleDateString(undefined, { weekday: "long" });
  }
  return d.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/** True when two timestamps fall on different calendar days. */
export function isDifferentDay(a: number, b: number): boolean {
  return startOfDay(a) !== startOfDay(b);
}

/** "last seen today at 10:42 PM" / "last seen yesterday…" / "last seen on …". */
export function formatLastSeen(ms: number | null, clock: Clock): string {
  if (!ms) return "Offline";
  const today = startOfDay(Date.now());
  const day = startOfDay(ms);
  const dayDiff = Math.round((today - day) / 86_400_000);
  const time = clockTime(ms, clock);
  if (dayDiff === 0) return `last seen today at ${time}`;
  if (dayDiff === 1) return `last seen yesterday at ${time}`;
  const date = new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `last seen ${date} at ${time}`;
}
