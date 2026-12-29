// How far an OUTGOING message has come, as ticks or as one dot in three colours.
//   pending   -> clock  or a ring
//   sent      -> ✓      or grey   (receiver offline)
//   delivered -> ✓✓     or amber  (receiver has the terminal open)
//   read      -> ✓✓✓    or blue   (receiver is inside the chat interface)

import { STATUS, type MessageStatus, type TickStyle } from "../types";

const NAMES = {
  [STATUS.PENDING]: "pending",
  [STATUS.SENT]: "sent",
  [STATUS.DELIVERED]: "delivered",
  [STATUS.READ]: "read",
} as const;
const LABELS = {
  [STATUS.PENDING]: "Sending",
  [STATUS.SENT]: "Sent (offline)",
  [STATUS.DELIVERED]: "Delivered (terminal open)",
  [STATUS.READ]: "Read (in chat)",
} as const;

interface MessageTicksProps {
  status: MessageStatus;
  tickStyle: TickStyle;
  /** What it means, when it is not about an outgoing message. */
  label?: string;
}

export function MessageTicks({ status, tickStyle, label = LABELS[status] }: MessageTicksProps) {
  const dots = tickStyle === "dots";
  return (
    <span
      className={`${dots ? "tick-dot" : "ticks"} is-${NAMES[status]}`}
      role={dots ? "img" : undefined}
      aria-label={dots ? label : undefined}
      title={label}
    >
      {!dots && (status === STATUS.PENDING ? "🕔" : "✓".repeat(status))}
    </span>
  );
}
