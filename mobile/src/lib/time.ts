const two = (n: number) => String(n).padStart(2, '0');

/** The day as part of a file name, e.g. "2026-12-24". */
export const dayStamp = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** For the name of something new, e.g. "2026-12-24 21.30". */
export const nameStamp = (d = new Date()) => `${dayStamp(d)} ${two(d.getHours())}.${two(d.getMinutes())}`;

/** With the time, e.g. "2026-12-24-213059". */
export const fileStamp = (d = new Date()) =>
  `${dayStamp(d)}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
