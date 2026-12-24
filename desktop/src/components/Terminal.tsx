// The idle Terminal view.
//
// On becoming visible it plays a realistic Linux-style boot sequence: status
// lines appear one at a time with organic delays, and install / download /
// update / initialize steps animate a progress bar from 0% to 100% in place
// before moving on. Once the boot finishes it continues into an endless,
// self-pruning stream of procedurally generated console lines.
//
// It can also be typed in. The first key stops the stream, like Ctrl+C does in a
// real terminal, and a small pretend shell (shared/shell.ts) answers. Left alone
// for a while, it goes back to the stream.
//
// When `configError` is set (misprovisioned install) a muted diagnostic line
// is shown instead of hiding the failure - the app never crashes on bad config.

import { useCallback, useEffect, useRef, useState } from "react";
import { Shell } from "@shared/shell";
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
  type TerminalLineKind,
} from "../lib/terminalFeed";

/** Keep the DOM bounded: retain only the most recent N lines. */
const MAX_LINES = 220;
/** Go back to the stream after this long without a key. */
const RESUME_AFTER_MS = 90_000;
const FOLLOW = "journalctl --follow";

interface TerminalProps {
  hidden: boolean;
  dimmed: boolean;
  /** Nothing lies on top of it, so it takes the keyboard. */
  active: boolean;
  configError: string | null;
}

/** What the screen is doing: starting up, following the log, or waiting for input. */
type Run = "boot" | "follow" | "shell";

export function Terminal({ hidden, dimmed, active, configError }: TerminalProps) {
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [run, setRun] = useState<{ kind: Run; id: number }>({ kind: "boot", id: 0 });
  const [input, setInput] = useState("");
  const [caret, setCaret] = useState(0);
  const [prompt, setPrompt] = useState("");
  const shell = useRef(new Shell());
  const historyAt = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Monotonic run id: guarantees only the latest run drives the feed (protects
  // against React StrictMode double-invoke and rapid toggles).
  const runIdRef = useRef(0);

  const start = useCallback((kind: Run) => setRun((prev) => ({ kind, id: prev.id + 1 })), []);

  const append = useCallback((...added: TerminalLine[]) => {
    setLines((prev) => {
      const next = prev.concat(added);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, []);

  const print = useCallback(
    (kind: TerminalLineKind, ...texts: string[]) =>
      append(...texts.map((text) => makeTerminalLine(kind, text))),
    [append]
  );

  // Every time the terminal is shown it starts from the beginning.
  useEffect(() => {
    if (hidden) return;
    shell.current = new Shell();
    historyAt.current = 0;
    setInput("");
    setPrompt(shell.current.prompt());
    start("boot");
  }, [hidden, start]);

  // Drive the boot sequence + idle feed. Emission pauses while hidden (in chat)
  // and while someone uses the shell.
  useEffect(() => {
    if (hidden || run.kind === "shell") return;

    const myRun = ++runIdRef.current;
    const alive = () => runIdRef.current === myRun;
    const sleep = (ms: number) => new Promise<void>((res) => window.setTimeout(res, ms));

    // Replace the text of the most recent line (used for in-place progress).
    const updateLast = (text: string) =>
      setLines((prev) => {
        if (prev.length === 0) return prev;
        const copy = prev.slice();
        const last = copy[copy.length - 1];
        copy[copy.length - 1] = { ...last, text };
        return copy;
      });

    const boot = async () => {
      setLines([makeTerminalLine("prompt", BANNER)]);
      if (configError) print("error", `config: ${configError}`);
      await sleep(bootLineDelay());

      for (const step of BOOT_SEQUENCE) {
        if (!alive()) return;

        if (step.type === "line") {
          print(step.kind, step.text);
          await sleep(step.pause ?? bootLineDelay());
          continue;
        }

        // Progress step: print the label, then animate the bar in place.
        print("info", `${step.label} ...`);
        await sleep(bootLineDelay());
        if (!alive()) return;
        print("progress", progressBar(0));
        for (let pct = 0; pct < 100; pct += progressIncrement()) {
          if (!alive()) return;
          updateLast(progressBar(pct));
          await sleep(progressFrameDelay());
        }
        if (!alive()) return;
        updateLast(progressBar(100));
        await sleep(step.pause ?? 220);
        if (!alive()) return;
        if (step.done) print("ok", `[  OK  ] ${step.done}`);
        await sleep(bootLineDelay());
      }

      if (!alive()) return;
      print("ok", "[  OK  ] Boot sequence complete - system ready.");
      await sleep(700);
    };

    void (async () => {
      if (run.kind === "boot") await boot();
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
  }, [hidden, run, configError, append, print]);

  // Left alone, the shell goes back to following the log.
  useEffect(() => {
    if (hidden || run.kind !== "shell") return;
    const timer = window.setTimeout(() => {
      setInput("");
      print("prompt", `${prompt} ${FOLLOW}`);
      start("follow");
    }, RESUME_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [hidden, run, input, lines, prompt, print, start]);

  // Keep the newest line in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, input]);

  useEffect(() => {
    if (active) inputRef.current?.focus();
    else inputRef.current?.blur();
  }, [active]);

  /** Stop the stream, so the screen stands still while someone types. */
  const interrupt = () => {
    if (run.kind === "shell") return;
    print("info", "^C");
    start("shell");
  };

  const edit = (text: string, at = text.length) => {
    setInput(text);
    setCaret(at);
  };

  const submit = () => {
    const result = shell.current.run(input);
    historyAt.current = shell.current.history.length;
    if (result.clear) setLines([]);
    else print("prompt", `${prompt} ${input}`);
    print("info", ...result.lines);
    setPrompt(shell.current.prompt());
    edit("");
    if (result.restart) start("boot");
    else if (result.follow) start("follow");
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Leave the secret keys alone.
    if (e.ctrlKey && e.shiftKey) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey && key === "c") {
      e.preventDefault();
      if (run.kind === "shell") print("prompt", `${prompt} ${input}^C`);
      else interrupt();
      edit("");
    } else if (e.ctrlKey && key === "l") {
      e.preventDefault();
      setLines([]);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (run.kind === "shell") submit();
      else interrupt();
    } else if (e.key === "Tab") {
      e.preventDefault();
      if (run.kind === "shell") edit(shell.current.complete(input));
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const { history } = shell.current;
      const next = historyAt.current + (e.key === "ArrowUp" ? -1 : 1);
      historyAt.current = Math.max(0, Math.min(history.length, next));
      if (run.kind === "shell") edit(history[historyAt.current] ?? "");
    }
  };

  return (
    <div
      className={`terminal ${hidden ? "terminal--hidden" : ""} ${dimmed ? "terminal--dimmed" : ""}`}
      aria-hidden={hidden}
      onMouseUp={() => inputRef.current?.focus()}
    >
      <div className="terminal__scroll" ref={scrollRef}>
        {lines.map((line) => (
          <div key={line.id} className={`terminal__line terminal__line--${line.kind}`}>
            {line.text}
          </div>
        ))}

        <div className="terminal__line terminal__prompt">
          {run.kind === "shell" && (
            <>
              <span className="terminal__ps1">{prompt}</span> {input.slice(0, caret)}
            </>
          )}
          <span className="terminal__cursor">{run.kind === "shell" && (input[caret] ?? " ")}</span>
          {run.kind === "shell" && input.slice(caret + 1)}
          {/* The real input is invisible: the line above is what a terminal
              looks like, with a block for a cursor. */}
          <input
            ref={inputRef}
            className="terminal__input"
            aria-label="Terminal"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            tabIndex={active ? 0 : -1}
            maxLength={500}
            value={input}
            onChange={(e) => {
              interrupt();
              edit(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={onKeyDown}
          />
        </div>
      </div>
    </div>
  );
}
