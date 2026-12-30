// The first screen, and what is left when the chat is locked: a console with a
// few start lines that stays as it is until someone enters a command. "chat" and
// "settings" ask for the password on the next line, the way a console does, and
// "setup" asks for what an account needs. With the decoy terminal switched on, that
// comes first, and again when nobody types for a while.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  completeStart,
  parseStart,
  passwordPrompt,
  pinPrompt,
  startHelp,
  startLines,
  startPrompt,
  unknownStart,
  versionLine,
  waitText,
} from "@shared/console";
import { api, errorText } from "../api";
import { startDemo } from "../demo";
import { useSetup } from "../hooks/useSetup";
import type { Bootstrap, LoginResult } from "../types";
import { DecoyTerminal } from "./DecoyTerminal";
import { PromptLine } from "./PromptLine";

/** What the password was asked for. */
export type Goal = "chat" | "settings";

interface StartScreenProps {
  bootstrap: Bootstrap;
  /** Hide behind the decoy terminal. */
  decoy: boolean;
  onAuthenticated: (result: LoginResult, goal: Goal) => void;
  /** The setup made an account; load it. */
  onAccountReady: () => Promise<void>;
}

interface Line {
  kind: "text" | "input" | "error";
  text: string;
}

const MAX_LINES = 500;
/** The decoy terminal comes back after this long without a key. */
const DECOY_AFTER_MS = 90_000;

export function StartScreen({ bootstrap, decoy, onAuthenticated, onAccountReady }: StartScreenProps) {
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
  /** The chat was only locked, and the PIN opens it. */
  const [pin, setPin] = useState(false);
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

  const setup = useSetup(print, onAccountReady);
  const { question } = setup;
  const busy = checking !== null || setup.working;
  const waiting = goal !== null && wait > 0;
  const prompt = goal ? (pin ? pinPrompt : passwordPrompt)(username) : (question?.prompt ?? startPrompt(username));
  /** A command is typed, and not an answer. */
  const free = !goal && !question;
  const secret = goal !== null || question?.secret === true;

  // Without an account there is nothing to hide yet.
  const canHide = decoy && !needsSetup;
  const [hiding, setHiding] = useState(canHide);
  useEffect(() => {
    if (!canHide || hiding || busy) return;
    const timer = window.setTimeout(() => {
      setInput("");
      setGoal(null);
      setHiding(true);
    }, DECOY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [canHide, hiding, busy, goal, input, lines]);

  const checkState = useCallback(async () => {
    const state = await api.loginState().catch(() => ({ wait: 0, pin: false }));
    setWait(state.wait);
    setPin(state.pin);
  }, []);

  // Ask the backend every second instead of counting here: it has the clock.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void checkState(), 1000);
    return () => window.clearInterval(timer);
  }, [waiting, checkState]);

  useEffect(() => {
    if (!hiding && !busy && !waiting) fieldRef.current?.focus();
  }, [hiding, busy, waiting, prompt]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, input, waiting]);

  const ask = async (next: Goal) => {
    await checkState();
    setGoal(next);
  };

  const cancel = () => {
    print("input", `${prompt}${secret ? "" : input}^C`);
    setInput("");
    setGoal(null);
    setup.cancel();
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
        if (needsSetup) setup.start();
        else if (configError) print("error", configError);
        else void ask(command);
        break;
      case "demo":
        onAuthenticated(startDemo(), "chat");
        break;
      case "setup":
        if (needsSetup) setup.start();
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
      await checkState();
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
      if (question) {
        print("input", prompt + (secret ? "*".repeat(input.length) : input));
        void setup.answer(input);
      } else if (!goal) run(input);
      else if (input) void login(input, goal);
      setInput("");
    } else if (e.ctrlKey && key === "c" && !window.getSelection()?.toString()) {
      const field = fieldRef.current;
      // With text selected on the line it means "copy".
      if (!secret && field && field.selectionStart !== field.selectionEnd) return;
      e.preventDefault();
      cancel();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (free) setInput("");
      else cancel();
    } else if (e.ctrlKey && key === "l") {
      e.preventDefault();
      setLines([]);
    } else if (e.key === "Tab") {
      e.preventDefault();
      if (free) setInput(completeStart(input));
    } else if (free && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const next = historyAt.current + (e.key === "ArrowUp" ? -1 : 1);
      historyAt.current = Math.max(0, Math.min(history.current.length, next));
      setInput(history.current[historyAt.current] ?? "");
    }
  };

  // While the field is disabled for the wait, the keys still have to work.
  useEffect(() => {
    if (!waiting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && !(e.ctrlKey && e.key.toLowerCase() === "c")) return;
      e.preventDefault();
      setGoal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [waiting]);

  if (hiding) return <DecoyTerminal onExit={() => setHiding(false)} />;

  return (
    <div
      className="start"
      ref={scrollRef}
      onMouseUp={() => {
        if (!window.getSelection()?.toString()) fieldRef.current?.focus();
      }}
      onDrop={(e) => setup.drop(e.dataTransfer.files[0])}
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
            key={free ? "command" : prompt}
            prompt={prompt}
            value={input}
            onChange={setInput}
            onKeyDown={onKeyDown}
            fieldRef={fieldRef}
            label={goal ? (pin ? "PIN" : "Password") : (question?.label ?? "Command")}
            maxLength={free ? 200 : 400}
            secret={secret}
          />
        )
      )}
      {checking !== null && (
        <div className="start__line start__line--input">
          {prompt}
          {checking}
        </div>
      )}
    </div>
  );
}
