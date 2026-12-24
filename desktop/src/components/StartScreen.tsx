// The first screen, and what is left when the chat is locked: a console with a
// few start lines that stays as it is until someone enters a command. "chat" and
// "settings" ask for the password on the next line, the way a console does.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  completeStart,
  parseStart,
  passwordPrompt,
  startHelp,
  startLines,
  startPrompt,
  unknownStart,
  versionLine,
  waitText,
} from "@shared/console";
import { api, errorText } from "../api";
import type { Bootstrap, LoginResult } from "../types";
import { PromptLine } from "./PromptLine";

/** What the password was asked for. */
export type Goal = "chat" | "settings";

interface StartScreenProps {
  bootstrap: Bootstrap;
  /** Nothing lies on top of it, so it takes the keyboard. */
  active: boolean;
  onAuthenticated: (result: LoginResult, goal: Goal) => void;
  onSetup: () => void;
}

interface Line {
  kind: "text" | "input" | "error";
  text: string;
}

const MAX_LINES = 500;

export function StartScreen({ bootstrap, active, onAuthenticated, onSetup }: StartScreenProps) {
  const { username, appVersion, needsSetup, configError } = bootstrap;
  const [lines, setLines] = useState<Line[]>(() => [
    ...startLines(appVersion, needsSetup).map((text): Line => ({ kind: "text", text })),
    ...(configError && !needsSetup ? [{ kind: "error", text: configError } as const] : []),
  ]);
  const [input, setInput] = useState("");
  /** Set while the password is asked for. */
  const [goal, setGoal] = useState<Goal | null>(null);
  /** The password that is being checked, as stars. */
  const [checking, setChecking] = useState<string | null>(null);
  const busy = checking !== null;
  /** Seconds left after too many wrong passwords. */
  const [wait, setWait] = useState(0);
  const history = useRef<string[]>([]);
  const historyAt = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);

  const print = useCallback(
    (kind: Line["kind"], ...texts: string[]) =>
      setLines((prev) => prev.concat(texts.map((text) => ({ kind, text }))).slice(-MAX_LINES)),
    []
  );

  const waiting = goal !== null && wait > 0;
  const prompt = goal ? passwordPrompt(username) : startPrompt(username);

  const checkWait = useCallback(async () => setWait(await api.loginWait().catch(() => 0)), []);

  // Ask the backend every second instead of counting here: it has the clock.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void checkWait(), 1000);
    return () => window.clearInterval(timer);
  }, [waiting, checkWait]);

  useEffect(() => {
    if (active && !busy && !waiting) fieldRef.current?.focus();
  }, [active, busy, waiting, goal]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, input, waiting]);

  const ask = async (next: Goal) => {
    await checkWait();
    setGoal(next);
  };

  const cancel = () => {
    print("input", `${prompt}${goal ? "" : input}^C`);
    setInput("");
    setGoal(null);
  };

  const run = (line: string) => {
    print("input", prompt + line);
    if (line.trim() && history.current[history.current.length - 1] !== line) history.current.push(line);
    historyAt.current = history.current.length;
    const command = parseStart(line);
    if (command === null) return;
    if (typeof command === "object") {
      print("text", ...unknownStart(command.unknown), "");
      return;
    }
    switch (command) {
      case "chat":
      case "settings":
        if (needsSetup) onSetup();
        else if (configError) print("error", configError);
        else void ask(command);
        break;
      case "setup":
        if (needsSetup) onSetup();
        else print("text", "This app already has an account.", "");
        break;
      case "help":
        print("text", ...startHelp(), "");
        break;
      case "version":
        print("text", versionLine(appVersion), "");
        break;
      case "clear":
        setLines([]);
        break;
      case "exit":
        void api.closeWindow().catch(() => undefined);
        break;
    }
  };

  const login = async (password: string, next: Goal) => {
    const stars = "*".repeat(password.length);
    setChecking(stars);
    try {
      onAuthenticated(await api.login(password), next);
    } catch (err) {
      await checkWait();
      print("input", prompt + stars);
      print("error", errorText(err));
      setChecking(null);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (e.key === "Enter") {
      e.preventDefault();
      if (busy || waiting) return;
      if (!goal) run(input);
      else if (input) void login(input, goal);
      setInput("");
    } else if (e.ctrlKey && key === "c" && !window.getSelection()?.toString()) {
      const field = fieldRef.current;
      // With text selected on the line it means "copy".
      if (!goal && field && field.selectionStart !== field.selectionEnd) return;
      e.preventDefault();
      cancel();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (goal) cancel();
      else setInput("");
    } else if (e.ctrlKey && key === "l") {
      e.preventDefault();
      setLines([]);
    } else if (e.key === "Tab") {
      e.preventDefault();
      if (!goal) setInput(completeStart(input));
    } else if (!goal && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const next = historyAt.current + (e.key === "ArrowUp" ? -1 : 1);
      historyAt.current = Math.max(0, Math.min(history.current.length, next));
      setInput(history.current[historyAt.current] ?? "");
    }
  };

  // While the field is disabled for the wait, the keys still have to work.
  useEffect(() => {
    if (!waiting || !active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && !(e.ctrlKey && e.key.toLowerCase() === "c")) return;
      e.preventDefault();
      setGoal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [waiting, active]);

  return (
    <div
      className="start"
      ref={scrollRef}
      onMouseUp={() => {
        if (active && !window.getSelection()?.toString()) fieldRef.current?.focus();
      }}
    >
      {lines.map((line, i) => (
        <div key={i} className={`start__line start__line--${line.kind}`}>
          {line.text}
        </div>
      ))}
      {waiting ? (
        <div className="start__line start__line--error" role="alert">
          {waitText(wait)}
        </div>
      ) : (
        !busy && (
          <PromptLine
            // The caret of a command means nothing for the password.
            key={goal ? "password" : "command"}
            prompt={prompt}
            value={input}
            onChange={setInput}
            onKeyDown={onKeyDown}
            fieldRef={fieldRef}
            label={goal ? "Password" : "Command"}
            maxLength={goal ? 256 : 200}
            secret={goal !== null}
          />
        )
      )}
      {busy && (
        <div className="start__line start__line--input">
          {prompt}
          {checking}
        </div>
      )}
    </div>
  );
}
