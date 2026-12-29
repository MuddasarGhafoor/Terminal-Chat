// The commands of the chat, such as /search and /lock. They work in every view
// and never reach the other person.

import { useState } from "react";
import { chatHelp, completeChat, parseChat, type ChatCommand } from "@shared/console";
import type { useComposer } from "./useComposer";

/** The commands that are not dealt with here. */
export type OuterCommand = Exclude<ChatCommand, { name: "emoji" | "help" | "clear" }>;

/** The answer to a command, shown above the text. */
export interface CommandOutput {
  error: boolean;
  text: string;
}

export function useCommands(
  { text, type, editing, submit }: ReturnType<typeof useComposer>,
  /** Runs a command; what it returns is shown as the answer. */
  onCommand: (command: OuterCommand) => string | null,
  onEmoji: () => void
) {
  const [output, setOutput] = useState<CommandOutput | null>(null);

  const run = (command: ChatCommand) => {
    if (command.name === "help") return chatHelp(false).join("\n");
    if (command.name === "emoji") onEmoji();
    else if (command.name !== "clear") return onCommand(command);
    return null;
  };

  /** Do what was typed: run a command, or send the text. */
  const enter = () => {
    const line = text.trim();
    // An edit is always text.
    const parsed = editing ? { text: line } : parseChat(line);
    if ("error" in parsed) {
      setOutput({ error: true, text: parsed.error });
    } else if ("command" in parsed) {
      type("");
      const answer = run(parsed.command);
      setOutput(answer ? { error: false, text: answer } : null);
    } else {
      setOutput(null);
      void submit(parsed.text);
    }
  };

  return {
    output,
    closeOutput: () => setOutput(null),
    enter,
    /** Finish the command that is being typed. */
    complete: () => type(completeChat(text), true),
  };
}
