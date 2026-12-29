// The file of a message. The terminal view shows a line of text that opens the file
// when it is clicked; the other views show pictures and videos right in the chat.

import { useEffect, useState } from "react";
import { ArrowDownToLine, File, FileText, Image as ImageIcon, MapPin, Music, Play, Video, type LucideIcon } from "lucide-react";
import { fileEnding, fileKind, liveText, sizeText, type FileKind } from "@shared/files";
import { actionLabel, fileStatus, type FileAction, type FileStatus } from "@shared/fileStatus";
import type { FileInfo } from "@shared/messageText";
import { useActivity, useMoving, usePeerState } from "../lib/transfers";
import { fileUrl } from "../lib/fileUrl";
import type { Clock, Message } from "../types";
import { VoiceMessage } from "./VoiceMessage";

const ICONS: Record<FileKind, LucideIcon> = { picture: ImageIcon, video: Video, audio: Music, file: File };

export const useFileStatus = (message: Message, file: FileInfo, peerName: string): FileStatus =>
  fileStatus(
    message,
    file,
    { activity: useActivity(message.id), peerState: usePeerState(), moving: useMoving() },
    peerName,
    "computer"
  );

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

  const voice = file.voice !== undefined && !broken && (
    <VoiceMessage
      id={message.id}
      seconds={file.voice}
      here={here}
      terminal={terminal}
      onMissing={run(fetchable ? "go" : "show")}
      onError={() => setBroken(true)}
    />
  );

  if (terminal) {
    return (
      <span className="file-line">
        {voice || (
          <>
            <button type="button" className="file-line__name" onClick={run("show")}>
              [{kind}] <span>{label}</span>
            </button>{" "}
            <span className="file-line__size">{sizeText(file.size)}</span>
          </>
        )}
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

  if (voice) {
    return (
      <div className="file file--card">
        {voice}
        {status}
      </div>
    );
  }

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

/** Somebody shares where they are. The positions go from phone to phone, so here it
    only says until when. */
export function LiveLocation({ until, clock, terminal }: { until: number; clock: Clock; terminal: boolean }) {
  // Draw it again when it ends.
  const [, setEnded] = useState(false);
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) return;
    const timer = window.setTimeout(() => setEnded(true), left + 50);
    return () => window.clearTimeout(timer);
  }, [until]);
  const text = liveText(until, clock);
  const where = until > Date.now() ? "The map is on the phone." : null;
  if (terminal) {
    return (
      <span className="file-line">
        [live location] {text}
        {where && <span className="file-line__size"> {where}</span>}
      </span>
    );
  }
  return (
    <div className="file file--card">
      <div className="file__card">
        <MapPin size={26} aria-hidden />
        <span className="file__names">
          <span className="file__name">Live location, {text}</span>
          {where && <span className="file__size">{where}</span>}
        </span>
      </div>
    </div>
  );
}
