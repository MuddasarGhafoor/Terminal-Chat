// Days written like "2026-12-31", and the months of a small calendar. Days in this
// form are in order when they are compared as text.

const two = (n: number) => String(n).padStart(2, "0");

export const dayOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** The start of a day, or null when the text is none. */
export function parseDay(text: string): Date | null {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dayOf(date) === text ? date : null;
}

/** "31 Dec 2026", the way it is written where the device is used. */
export const dayLabel = (text: string) =>
  parseDay(text)?.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) ?? text;

export interface Month {
  year: number;
  /** From 0 on. */
  month: number;
}

export const monthOf = (d: Date): Month => ({ year: d.getFullYear(), month: d.getMonth() });
export const addMonths = ({ year, month }: Month, by: number) => monthOf(new Date(year, month + by, 1));
export const monthLabel = ({ year, month }: Month) =>
  new Date(year, month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });

export const WEEKDAYS: readonly string[] = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** Six weeks, so every month is equally high; null where a day belongs to another month. */
export function monthDays({ year, month }: Month): (string | null)[] {
  const before = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: 42 }, (_, i) => {
    const day = i - before + 1;
    return day >= 1 && day <= count ? dayOf(new Date(year, month, day)) : null;
  });
}
