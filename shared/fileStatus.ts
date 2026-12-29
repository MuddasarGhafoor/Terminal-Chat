// What happens with the file of a message, in words, and what a person can do with it.

import { ASK_ABOVE_BYTES, progressText } from "./files";
import type { FileInfo } from "./messageText";
import type { Activity, PeerState } from "./transfers";
import { FILE_STATE, type Message } from "./types";

/** "show" opens the preview. */
export type FileAction = "show" | "open" | "save" | "go" | "pause" | "cancel";

/** The words for the actions, which are also buttons in the terminal view. */
export const actionLabel = (action: FileAction, { direction }: Message) =>
  ({
    show: "Show",
    open: "Open",
    save: "Save as",
    go: direction === "in" ? "Download" : "Resume",
    pause: "Pause",
    cancel: "Cancel",
  })[action];

export interface FileStatus {
  /** What happens with the file at the moment; null when it is where it should be. */
  text: string | null;
  actions: FileAction[];
  /** How much has moved, from 0 to 1. */
  part: number | null;
}

export function fileStatus(
  message: Message,
  file: FileInfo,
  now: { activity: Activity | undefined; peerState: PeerState; /** Another file is on its way. */ moving: boolean },
  peer: string,
  device: "computer" | "phone"
): FileStatus {
  const { fileHere, fileState } = message;
  const { activity, peerState, moving } = now;
  const out = message.direction === "out";
  const say = (text: string | null, actions: FileAction[] = [], part: number | null = null) => ({ text, actions, part });
  if (out ? fileHere && fileState === FILE_STATE.ARRIVED : fileHere) return say(null);
  if (out && !fileHere) return say(`This file is not on this ${device}.`);
  if (fileState === FILE_STATE.GONE) {
    return say(out ? `${peer} removed it before it arrived.` : `${peer} no longer has this file.`);
  }
  // Whoever sends a file can take it back until it has arrived.
  const cancel: FileAction[] = out ? ["cancel"] : [];
  if (typeof activity?.part === "number") {
    return say(`${out ? "Sending" : "Receiving"}, ${progressText(activity.part, file)}`, ["pause", ...cancel], activity.part);
  }
  if (fileState === FILE_STATE.HOLD) return say(activity?.problem ?? (out ? "Paused." : null), ["go", ...cancel]);
  const later = `It will ${out ? "be sent" : "arrive"} when you are both online.`;
  if (peerState === "unconnected") return say(`You are offline. ${later}`, cancel);
  if (peerState === "offline") return say(`${peer} is offline. ${later}`, cancel);
  if (peerState === "locked") return say(`Waiting for ${peer} to open the chat.`, cancel);
  if (activity?.blocked) return say(`No direct connection to ${peer} right now. The app keeps trying.`, cancel);
  if (activity?.waits === "paused") return say(`${peer} has paused it.`, cancel);
  if (activity?.waits) return say(`It is not on the device ${peer} is using now.`, cancel);
  if (out && file.size > ASK_ABOVE_BYTES) return say(`Waiting for ${peer} to download it.`, cancel);
  return say(moving ? "Next in line." : "Connecting…", cancel);
}
