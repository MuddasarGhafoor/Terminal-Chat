// What a line of the terminal view starts with:
//   05:44 AM\●\alpha\
// The time and the dot always take the same room, so they are columns. The line that
// is being typed has neither yet, and leaves their places empty.

import { clockTime } from "@shared/console";
import { STATUS, type Clock, type Message, type Part } from "../types";
import { MessageTicks } from "./MessageTicks";

const TIME_WIDTH: Record<Clock, number> = { "12": 8, "24": 5 };
const BAR = "\\";

/** How many characters come before the name. */
function columnsWidth(clock: Clock, hidden: readonly Part[]): number {
  const time = hidden.includes("time") ? 0 : TIME_WIDTH[clock] + BAR.length;
  const dot = hidden.includes("ticks") ? 0 : 1 + BAR.length;
  return time + dot;
}

export const lineStartWidth = (name: string, clock: Clock, hidden: readonly Part[]) =>
  columnsWidth(clock, hidden) + name.length + BAR.length;

interface LineStartProps {
  name: string;
  clock: Clock;
  hidden: readonly Part[];
  /** None for the line that is being typed. */
  message?: Message;
}

export function LineStart({ name, clock, hidden, message }: LineStartProps) {
  return (
    <>
      {message ? (
        <span className="line-start">
          {!hidden.includes("time") && clockTime(message.timestamp, clock).padStart(TIME_WIDTH[clock], "0") + BAR}
          {!hidden.includes("ticks") && (
            <>
              {message.direction === "out" ? (
                <MessageTicks status={message.status} tickStyle="dots" />
              ) : (
                <MessageTicks status={STATUS.READ} tickStyle="dots" label="Received" />
              )}
              {BAR}
            </>
          )}
        </span>
      ) : (
        " ".repeat(columnsWidth(clock, hidden))
      )}
      {name}
      <span className="line-start">{BAR} </span>
    </>
  );
}
