// One file: the picture, the player, or just its name, and what can be done with it.

import { useState } from "react";
import { fileKind, sizeText } from "@shared/files";
import { clockTime } from "@shared/console";
import { actionLabel, type FileAction } from "@shared/fileStatus";
import type { FileInfo } from "@shared/messageText";
import { api, errorText } from "../api";
import { useEscape } from "../hooks/useEscape";
import { formatDateSeparator } from "@shared/format";
import type { Clock, Message } from "../types";
import { fileUrl } from "../lib/fileUrl";
import { useFileStatus } from "./FileMessage";

interface FileDialogProps {
  message: Message;
  file: FileInfo;
  name: string;
  peerName: string;
  clock: Clock;
  onFile: (message: Message, action: FileAction) => void;
  onClose: () => void;
}

export function FileDialog({ message, file, name, peerName, clock, onFile, onClose }: FileDialogProps) {
  const { text, actions } = useFileStatus(message, file, peerName);
  const [broken, setBroken] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kind = broken ? "file" : file.voice !== undefined ? "audio" : fileKind(name);
  const here = Boolean(message.fileHere);

  useEscape(onClose);

  const fail = (err: unknown) => setError(errorText(err));
  const save = async () => {
    setError(null);
    try {
      const path = await api.saveFile(message.id);
      if (path) setSaved(path);
    } catch (err) {
      fail(err);
    }
  };
  const open = () => {
    setError(null);
    void api.openFile(message.id).catch(fail);
  };
  const media = { className: "media", src: fileUrl(message.id), onError: () => setBroken(true) };
  // "Save as" is a button of its own.
  const player = { ...media, controls: true, controlsList: "nodownload", autoPlay: true };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label={name}>
      <div className={`modal ${kind === "file" || !here ? "" : "modal--media"}`}>
        <h2 className="modal__title modal__title--name">{name}</h2>
        <p className="modal__body">
          {sizeText(file.size)}, {message.direction === "out" ? "sent by you" : `from ${peerName}`},{" "}
          {formatDateSeparator(message.timestamp)} {clockTime(message.timestamp, clock)}
        </p>
        {here && kind === "picture" && <img alt={name} {...media} />}
        {here && kind === "video" && <video {...player} />}
        {here && kind === "audio" && <audio {...player} />}
        {(text || actions.length > 0) && <p className="modal__body">{text ?? "This file is not downloaded yet."}</p>}
        {saved && (
          <div className="modal__result">
            Saved: {saved}{" "}
            <button type="button" className="modal__link" onClick={() => void api.showFile("saved").catch(fail)}>
              Show in folder
            </button>
          </div>
        )}
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} autoFocus>
            Close
          </button>
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className={`btn ${action === "go" ? "btn--primary" : "btn--ghost"}`}
              onClick={() => onFile(message, action)}
            >
              {actionLabel(action, message)}
            </button>
          ))}
          {here && (
            <button type="button" className={`btn ${kind === "file" ? "btn--ghost" : "btn--primary"}`} onClick={() => void save()}>
              Save as
            </button>
          )}
          {here && kind === "file" && (
            <button type="button" className="btn btn--primary" onClick={open}>
              Open
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
