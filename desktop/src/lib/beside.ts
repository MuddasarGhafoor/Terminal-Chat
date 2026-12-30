/** The least room between a menu and the edge of the window. */
export const MARGIN = 8;

/** Begin exactly at a place. Without room there, end at it (or at `end`) instead. */
export function beside(at: number, size: number, room: number, end = at): number {
  if (at + size + MARGIN <= room) return at;
  if (end - size >= MARGIN) return end - size;
  return Math.max(MARGIN, room - size - MARGIN);
}
