// Made-up console output that never ends, instead of the start screen (a setting).
// It starts like a computer does, with steps that fill up to 100%, and then goes on
// like a system log. Ctrl+C ends it, as in a real console.

import { useEffect, useRef, useState } from "react";
import { BANNER, BOOT_STEPS, logLine, pauseMs, progressBar, type FeedKind, type FeedLine } from "@shared/decoyFeed";

/** Older lines are dropped. */
const MAX_LINES = 220;

export function DecoyTerminal({ onExit }: { onExit: () => void }) {
  const [lines, setLines] = useState<FeedLine[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const sleep = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));
    const print = (kind: FeedKind, text: string) =>
      alive && setLines((prev) => [...prev, { kind, text }].slice(-MAX_LINES));
    const rewrite = (text: string) => alive && setLines((prev) => [...prev.slice(0, -1), { ...prev[prev.length - 1], text }]);

    void (async () => {
      setLines([{ kind: "plain", text: BANNER }]);
      for (const step of BOOT_STEPS) {
        await sleep(pauseMs(180, 520));
        if (!alive) return;
        if (step.kind !== "progress") {
          print(step.kind, step.text);
          continue;
        }
        print("plain", `${step.text} ...`);
        print("progress", progressBar(0));
        for (let percent = 0; percent < 100 && alive; percent += pauseMs(3, 13)) {
          rewrite(progressBar(percent));
          await sleep(pauseMs(45, 150));
        }
        rewrite(progressBar(100));
        print("ok", `[  OK  ] ${step.done}`);
      }
      while (alive) {
        await sleep(pauseMs(320, 1050));
        if (document.hidden) continue;
        const { kind, text } = logLine();
        print(kind, text);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "c") return;
      e.preventDefault();
      onExit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onExit]);

  return (
    <div className="start start--decoy" ref={scrollRef}>
      {lines.map((line, i) => (
        <div key={i} className={`start__line start__line--${line.kind}`}>
          {line.text}
        </div>
      ))}
      <span className="prompt-line__cursor"> </span>
    </div>
  );
}
