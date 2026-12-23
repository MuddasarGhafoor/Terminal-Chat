// Date/time formatting helpers for the chat UI (WhatsApp-style).

/** "10:42 PM" - 12-hour clock, shown beneath every bubble. */
export function formatTime(ms: number): string {
  const d = new Date(ms);
  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${minutes} ${ampm}`;
}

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
export function formatLastSeen(ms: number | null): string {
  if (!ms) return "Offline";
  const today = startOfDay(Date.now());
  const day = startOfDay(ms);
  const dayDiff = Math.round((today - day) / 86_400_000);
  const time = formatTime(ms);
  if (dayDiff === 0) return `last seen today at ${time}`;
  if (dayDiff === 1) return `last seen yesterday at ${time}`;
  const date = new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `last seen ${date} at ${time}`;
}
