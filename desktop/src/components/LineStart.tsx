// What a line of the terminal view starts with:
//   ● 05:44 AM|alpha\
// The dot and the time always take the same room, so they are columns. The line that
// is being typed has neither yet, and leaves their places empty. A setting moves both to
// the right edge; then the line starts with the name, and LineEnd shows them.

import { clockTime } from "@shared/console";
import { STATUS, type Clock, type Message, type Part, type Side } from "../types";
import { MessageTicks } from "./MessageTicks";

const TIME_WIDTH: Record<Clock, number> = { "12": 8, "24": 5 };
/** The dot and the gap after it, which is not copied with the text. */
const DOT_WIDTH = 2;
const AFTER_TIME = "|";
const END = "\\";

export interface LineLook {
  clock: Clock;
  hidden: readonly Part[];
  timeSide: Side;
}

const has = ({ hidden, timeSide }: LineLook, part: Part, side: Side) =>
  side === timeSide && !hidden.includes(part);

/** How many characters come before the name. */
function columnsWidth(look: LineLook): number {
  const dot = has(look, "ticks", "left") ? DOT_WIDTH : 0;
  const time = has(look, "time", "left") ? TIME_WIDTH[look.clock] + AFTER_TIME.length : 0;
  return dot + time;
}

export const lineStartWidth = (name: string, look: LineLook) =>
  columnsWidth(look) + name.length + END.length;

const timeOf = (message: Message, clock: Clock) =>
  clockTime(message.timestamp, clock).padStart(TIME_WIDTH[clock], "0");

/** How far your message is; one that came in is always blue. */
function Dot({ message }: { message: Message }) {
  return message.direction === "out" ? (
    <MessageTicks status={message.status} tickStyle="dots" />
  ) : (
    <MessageTicks status={STATUS.READ} tickStyle="dots" label="Received" />
  );
}

interface LineStartProps {
  name: string;
  look: LineLook;
  /** None for the line that is being typed. */
  message?: Message;
}

export function LineStart({ name, look, message }: LineStartProps) {
  return (
    <>
      {message ? (
        <span className="line-start">
          {has(look, "ticks", "left") && <Dot message={message} />}
          {has(look, "time", "left") && timeOf(message, look.clock) + AFTER_TIME}
        </span>
      ) : (
        " ".repeat(columnsWidth(look))
      )}
      {name}
      <span className="line-start">{END} </span>
    </>
  );
}

/** Time and dot at the right edge, when they are there. */
export function LineEnd({ look, message }: { look: LineLook; message: Message }) {
  const time = has(look, "time", "right");
  const dot = has(look, "ticks", "right");
  if (!time && !dot) return null;
  return (
    <div className="line-end">
      {time && timeOf(message, look.clock)}
      {dot && <Dot message={message} />}
    </div>
  );
}
