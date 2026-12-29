// The first setup, as questions in the console of the start screen: create both
// accounts, or load the setup file made on the other person's computer.

import { useRef, useState } from "react";
import { api, errorText } from "../api";

export interface Question {
  prompt: string;
  label: string;
  /** Typed as stars. */
  secret?: boolean;
}

const QUESTIONS = [
  { key: "username", prompt: "Your username: ", label: "Your username" },
  { key: "password", prompt: "Your password: ", label: "Your password", secret: true },
  { key: "repeat", prompt: "Your password again: ", label: "Your password again", secret: true },
  { key: "peerUsername", prompt: "Other person's username: ", label: "Other person's username" },
  { key: "peerPassword", prompt: "Other person's password: ", label: "Other person's password", secret: true },
  { key: "peerRepeat", prompt: "Other person's password again: ", label: "Other person's password again", secret: true },
  { key: "relayUrl", prompt: "Relay address: ", label: "Relay address" },
] as const;
type Key = (typeof QUESTIONS)[number]["key"];
type Values = Record<Key, string>;

type Step =
  | { name: "choose" | "file" }
  /** One of the questions. */
  | { name: "create"; at: number }
  /** Everything is ready; `folder` holds the files to hand out. */
  | { name: "done"; folder: boolean };

const MIN_PASSWORD = 10;

const CHOICES = [
  "First-time setup. One person creates both accounts and sends the other person",
  "their setup file. Press Ctrl+C to stop.",
  "",
  "  1  create both accounts",
  "  2  use a setup file you were sent",
  "",
];

/** What is wrong with an answer, in the words of the backend. */
function mistake(key: Key, text: string, values: Partial<Values>): string | null {
  switch (key) {
    case "username":
    case "peerUsername":
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(text)) return 'Usernames can have up to 32 letters, digits, "_" or "-".';
      if (key === "peerUsername" && text.toLowerCase() === values.username?.toLowerCase())
        return "The two usernames must be different.";
      return null;
    case "password":
    case "peerPassword":
      return [...text].length < MIN_PASSWORD ? `Passwords need at least ${MIN_PASSWORD} characters.` : null;
    case "repeat":
      return text === values.password ? null : "The two passwords are not the same.";
    case "peerRepeat":
      return text === values.peerPassword ? null : "The two passwords are not the same.";
    case "relayUrl":
      return /^wss?:\/\/\S+$/.test(text) ? null : "The relay address must start with ws:// or wss://.";
  }
}

export function useSetup(
  print: (kind: "text" | "error", ...lines: string[]) => void,
  /** The account is in use; load it. */
  onReady: () => Promise<void>
) {
  const [step, setStep] = useState<Step | null>(null);
  const [working, setWorking] = useState(false);
  const values = useRef<Partial<Values>>({});

  const stop = () => {
    values.current = {};
    setStep(null);
  };

  const work = async (task: () => Promise<void>) => {
    setWorking(true);
    try {
      await task();
    } catch (err) {
      print("error", errorText(err));
    } finally {
      setWorking(false);
    }
  };

  const create = () =>
    work(async () => {
      print("text", "Creating both accounts...");
      const { username, password, peerUsername, peerPassword, relayUrl } = values.current as Values;
      const folder = await api.createAccounts({ username, password, peerUsername, peerPassword, relayUrl });
      values.current = {};
      print(
        "text",
        "",
        "Both accounts are ready. Two files were saved in",
        `  ${folder}`,
        "",
        `  setup-${peerUsername}.json`,
        "    for the other person. Send it privately, and tell them their password separately.",
        "  relay.config.json",
        "    for the computer that runs the relay.",
        ""
      );
      setStep({ name: "done", folder: true });
    });

  const load = (task: Promise<void>) =>
    work(async () => {
      await task;
      print("text", "", "Your account is ready.", "");
      setStep({ name: "done", folder: false });
    });

  const answer = async (text: string): Promise<void> => {
    if (!step) return;
    switch (step.name) {
      case "choose":
        if (text.trim() === "1") {
          print(
            "text",
            "",
            `Passwords need at least ${MIN_PASSWORD} characters and cannot be recovered when they are forgotten.`,
            "The relay address looks like wss://example.com or ws://192.168.1.20:8080.",
            ""
          );
          setStep({ name: "create", at: 0 });
        } else if (text.trim() === "2") {
          print("text", "", "Type or paste the path of the file, or drop the file on this window.", "");
          setStep({ name: "file" });
        } else if (text.trim()) print("error", "Enter 1 or 2.");
        return;
      case "file":
        if (text.trim()) await load(api.importSetupFile(text));
        return;
      case "create": {
        const question = QUESTIONS[step.at];
        const { key } = question;
        const value = "secret" in question ? text : text.trim();
        if (!value) return;
        const problem = mistake(key, value, values.current);
        if (problem) {
          print("error", problem);
          // A password that was repeated wrong is asked for anew.
          if (key === "repeat" || key === "peerRepeat") setStep({ name: "create", at: step.at - 1 });
          return;
        }
        values.current[key] = value;
        if (step.at + 1 < QUESTIONS.length) setStep({ name: "create", at: step.at + 1 });
        // After an error the last question comes again, so nothing is lost.
        else await create();
        return;
      }
      case "done":
        if (step.folder && text.trim().toLowerCase() === "show") {
          await api.showFile("saved").catch((err) => print("error", errorText(err)));
          return;
        }
        await work(onReady);
    }
  };

  const question = ((): Question | null => {
    switch (step?.name) {
      case "choose":
        return { prompt: "Choose 1 or 2: ", label: "Choose 1 or 2" };
      case "file":
        return { prompt: "Setup file: ", label: "Path of the setup file" };
      case "create":
        return QUESTIONS[step.at];
      case "done": {
        const go = "press Enter to go on: ";
        const prompt = step.folder ? `Enter "show" to open the folder, or ${go}` : go[0].toUpperCase() + go.slice(1);
        return { prompt, label: prompt };
      }
      default:
        return null;
    }
  })();

  return {
    /** What is asked right now; null while no setup is running. */
    question,
    working,
    start: () => {
      print("text", ...CHOICES);
      setStep({ name: "choose" });
    },
    answer,
    /** Ctrl+C. Once the account is there, it is loaded. */
    cancel: () => {
      if (step?.name === "done") void work(onReady);
      else stop();
    },
    /** A file was dropped on the window. */
    drop: (file: File | undefined) => {
      if (file && step?.name === "file" && !working) void load(file.text().then(api.importSetup));
    },
  };
}
