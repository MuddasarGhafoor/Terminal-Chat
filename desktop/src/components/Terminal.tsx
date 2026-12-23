// The idle Terminal view.
//
// On becoming visible it plays a realistic Linux-style boot sequence: status
// lines appear one at a time with organic delays, and install / download /
// update / initialize steps animate a progress bar from 0% to 100% in place
// before moving on. Once the boot finishes it continues into an endless,
// self-pruning stream of procedurally generated console lines. A blinking
// cursor and randomized cadence keep it looking like a live console.
//
// When `configError` is set (misprovisioned install) a muted diagnostic line
// is shown instead of hiding the failure — the app never crashes on bad config.

import { useEffect, useRef, useState } from "react";
import {
  BANNER,
  BOOT_SEQUENCE,
  bootLineDelay,
  makeLine,
  makeTerminalLine,
  nextDelay,
  progressBar,
  progressFrameDelay,
  progressIncrement,
  type TerminalLine,
} from "../lib/terminalFeed";

/** Keep the DOM bounded: retain only the most recent N lines. */
const MAX_LINES = 220;

interface TerminalProps {
  hidden: boolean;
  dimmed: boolean;
  configError: string | null;
  appVersion: string;
}

export function Terminal({ hidden, dimmed, configError, appVersion }: TerminalProps) {
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Monotonic run id: guarantees only the latest visibility cycle drives the
  // feed (protects against React StrictMode double-invoke and rapid toggles).
  const runIdRef = useRef(0);

  // Drive the boot sequence + idle feed. Emission pauses while hidden (in
  // chat) and restarts a fresh boot when the terminal is shown again.
  useEffect(() => {
    if (hidden) return;

    const myRun = ++runIdRef.current;
    const alive = () => runIdRef.current === myRun;
    const sleep = (ms: number) => new Promise<void>((res) => window.setTimeout(res, ms));

    const append = (line: TerminalLine) =>
      setLines((prev) => {
        const next = prev.concat(line);
        return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
      });

    // Replace the text of the most recent line (used for in-place progress).
    const updateLast = (text: string) =>
      setLines((prev) => {
        if (prev.length === 0) return prev;
        const copy = prev.slice();
        const last = copy[copy.length - 1];
        copy[copy.length - 1] = { ...last, text };
        return copy;
      });

    void (async () => {
      // Fresh boot each time the terminal is shown.
      setLines([]);
      await sleep(bootLineDelay());

      for (const step of BOOT_SEQUENCE) {
        if (!alive()) return;

        if (step.type === "line") {
          append(makeTerminalLine(step.kind, step.text));
          await sleep(step.pause ?? bootLineDelay());
          continue;
        }

        // Progress step: print the label, then animate the bar in place.
        append(makeTerminalLine("info", `${step.label} ...`));
        await sleep(bootLineDelay());
        const bar = makeTerminalLine("progress", progressBar(0));
        append(bar);
        for (let pct = 0; pct < 100; pct += progressIncrement()) {
          if (!alive()) return;
          updateLast(progressBar(pct));
          await sleep(progressFrameDelay());
        }
        if (!alive()) return;
        updateLast(progressBar(100));
        await sleep(step.pause ?? 220);
        if (step.done) append(makeTerminalLine("ok", `[  OK  ] ${step.done}`));
        await sleep(bootLineDelay());
      }

      if (!alive()) return;
      append(makeTerminalLine("ok", "[  OK  ] Boot sequence complete — system ready."));
      await sleep(700);

      // Continue forever with the slowed idle feed.
      while (alive()) {
        append(makeLine());
        await sleep(nextDelay());
      }
    })();

    return () => {
      // Invalidate this run so its async loop stops on the next check.
      runIdRef.current++;
    };
  }, [hidden]);

  // Keep the newest line in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <div
      className={`terminal ${hidden ? "terminal--hidden" : ""} ${dimmed ? "terminal--dimmed" : ""}`}
      aria-hidden={hidden}
    >
      <div className="terminal__scroll" ref={scrollRef}>
        <div className="terminal__line terminal__banner">
          {BANNER.replace("v1.0", `v${appVersion.startsWith("1.0") ? "1.0" : appVersion}`)}
        </div>

        {configError && (
          <div className="terminal__line terminal__line--error">
            config: {configError}
          </div>
        )}

        {lines.map((line) => (
          <div key={line.id} className={`terminal__line terminal__line--${line.kind}`}>
            {line.text}
          </div>
        ))}

        <div className="terminal__line terminal__prompt">
          <span className="terminal__ps1">user@terminalchat:~$</span>
          <span className="terminal__cursor" />
        </div>
      </div>
    </div>
  );
}
