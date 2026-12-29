// The file of a message. The terminal view shows a line of text that opens the file
// when it is clicked; the other views show pictures and videos right in the chat.

import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ArrowDownToLine, File, FileText, Image as ImageIcon, MapPin, Music, Play, Video, type LucideIcon } from "lucide-react";
import { ASK_ABOVE_BYTES, fileEnding, fileKind, progressText, sizeText, type FileKind } from "@shared/files";
import type { FileInfo } from "@shared/messageText";
import { useActivity, useMoving, usePeerState, type Activity, type PeerState } from "../lib/transfers";
import { FILE_STATE, type Message } from "../types";

/** What a person can do with a file. "show" opens the dialog with the preview. */
export type FileAction = "show" | "open" | "save" | "go" | "pause" | "cancel";

const ICONS: Record<FileKind, LucideIcon> = { picture: ImageIcon, video: Video, audio: Music, file: File };

/** Where the window gets the contents of a file from (see files.rs). */
export const fileUrl = (id: string) => convertFileSrc(id, "tcfile");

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

interface Status {
  /** What happens with the file at the moment; null when it is where it should be. */
  text: string | null;
  actions: FileAction[];
  /** How much has moved, from 0 to 1. */
  part: number | null;
}

function describe(
  message: Message,
  file: FileInfo,
  activity: Activity | undefined,
  peerState: PeerState,
  /** Another file is on its way. */
  moving: boolean,
  peer: string
): Status {
  const { fileHere, fileState } = message;
  const out = message.direction === "out";
  const say = (text: string | null, actions: FileAction[] = [], part: number | null = null) => ({ text, actions, part });
  if (out ? fileHere && fileState === FILE_STATE.ARRIVED : fileHere) return say(null);
  if (out && !fileHere) return say("This file is not on this computer.");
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

export function useFileStatus(message: Message, file: FileInfo, peerName: string): Status {
  return describe(message, file, useActivity(message.id), usePeerState(), useMoving(), peerName);
}

interface FileMessageProps {
  message: Message;
  file: FileInfo;
  name: string;
  /** The name with marked search matches. */
  label: React.ReactNode;
  peerName: string;
  /** Show only text. */
  terminal: boolean;
  onFile: (message: Message, action: FileAction) => void;
}

/** Wide and high pictures get a size that fits the chat. */
function frame({ width, height }: FileInfo): React.CSSProperties {
  const ratio = width && height ? Math.min(3, Math.max(0.5, width / height)) : 4 / 3;
  return { width: Math.round(Math.min(330, 360 * ratio)), aspectRatio: String(ratio) };
}

export function FileMessage({ message, file, name, label, peerName, terminal, onFile }: FileMessageProps) {
  const { text, actions, part } = useFileStatus(message, file, peerName);
  // A file can call itself a picture and be something else.
  const [broken, setBroken] = useState(false);
  const kind = broken ? "file" : fileKind(name);
  const Icon = ["pdf", "txt"].includes(fileEnding(name)) ? FileText : ICONS[kind];
  const run = (action: FileAction) => () => onFile(message, action);
  const here = Boolean(message.fileHere);
  const fetchable = !here && actions.includes("go");
  const buttons = actions.map((action) => (
    <button key={action} type="button" onClick={run(action)}>
      {actionLabel(action, message)}
    </button>
  ));

  if (terminal) {
    return (
      <span className="file-line">
        <button type="button" className="file-line__name" onClick={run("show")}>
          [{kind}] <span>{label}</span>
        </button>{" "}
        <span className="file-line__size">{sizeText(file.size)}</span>
        {text ? (
          <span className="file-line__status">
            {text} {buttons}
          </span>
        ) : (
          buttons.length > 0 && <span className="file-line__actions"> {buttons}</span>
        )}
      </span>
    );
  }

  const status = text && (
    <div className="file__status">
      {part !== null && (
        <div className="file__bar">
          <i style={{ width: `${part * 100}%` }} />
        </div>
      )}
      <span>{text}</span>
      {buttons}
    </div>
  );

  if (kind === "picture" || kind === "video") {
    return (
      <div className="file file--media">
        <button
          type="button"
          className="file__frame"
          style={frame(file)}
          onClick={run(fetchable ? "go" : "show")}
          title={fetchable ? `Download ${name}` : name}
        >
          {here && kind === "picture" && (
            <img src={fileUrl(message.id)} alt={name} decoding="async" draggable={false} onError={() => setBroken(true)} />
          )}
          {here && kind === "video" && (
            <video src={`${fileUrl(message.id)}#t=0.1`} preload="metadata" muted onError={() => setBroken(true)} />
          )}
          {here && kind === "video" && (
            <span className="file__badge">
              <Play size={22} fill="currentColor" />
            </span>
          )}
          {!here && (
            <span className="file__badge file__badge--wide">
              {fetchable ? <ArrowDownToLine size={18} /> : <Icon size={18} />}
              {sizeText(file.size)}
            </span>
          )}
        </button>
        {status}
      </div>
    );
  }

  return (
    <div className="file file--card">
      <button type="button" className="file__card" onClick={run(here && kind === "file" ? "open" : "show")} title={name}>
        <Icon size={26} aria-hidden />
        <span className="file__names">
          <span className="file__name">{label}</span>
          <span className="file__size">
            {[sizeText(file.size), fileEnding(name).toUpperCase()].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
      {here && kind === "audio" && (
        <audio src={fileUrl(message.id)} controls controlsList="nodownload" preload="metadata" onError={() => setBroken(true)} />
      )}
      {status}
      {!text && buttons.length > 0 && <div className="file__buttons">{buttons}</div>}
      {here && !text && buttons.length === 0 && (
        <div className="file__buttons">
          {kind === "file" && (
            <button type="button" onClick={run("open")}>
              Open
            </button>
          )}
          <button type="button" onClick={run("save")}>
            Save as
          </button>
        </div>
      )}
    </div>
  );
}

/** A location, which opens in a map on the internet. */
export function LocationMessage({ place, terminal, onOpen }: { place: string; terminal: boolean; onOpen: () => void }) {
  if (terminal) {
    return (
      <span className="file-line">
        <button type="button" className="file-line__name" onClick={onOpen} title="Open the map">
          [location] <span>{place}</span>
        </button>
      </span>
    );
  }
  return (
    <div className="file file--card">
      <button type="button" className="file__card" onClick={onOpen}>
        <MapPin size={26} aria-hidden />
        <span className="file__names">
          <span className="file__name">Location</span>
          <span className="file__size">{place}</span>
        </span>
      </button>
      <div className="file__buttons">
        <button type="button" onClick={onOpen}>
          Open map
        </button>
      </div>
    </div>
  );
}
