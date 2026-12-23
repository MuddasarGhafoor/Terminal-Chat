// Renders the message status ticks for OUTGOING messages.
//   pending  -> clock
//   sent     -> ✓     (receiver offline)
//   delivered-> ✓✓    (receiver has the terminal open)
//   read     -> ✓✓✓   (receiver is inside the chat interface)

import { STATUS, type MessageStatus } from "../types";

export function MessageTicks({ status }: { status: MessageStatus }) {
  if (status === STATUS.PENDING) {
    return (
      <span className="ticks ticks--pending" title="Sending">
        🕔
      </span>
    );
  }
  const count = status === STATUS.READ ? 3 : status === STATUS.DELIVERED ? 2 : 1;
  const label =
    count === 3 ? "Read (in chat)" : count === 2 ? "Delivered (terminal open)" : "Sent (offline)";
  return (
    <span className={`ticks ticks--${count === 3 ? "read" : "plain"}`} title={label}>
      {"✓".repeat(count)}
    </span>
  );
}
