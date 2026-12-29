// Asks before files are sent, and shows how far they are while they are added.

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { fileKind, MAX_FILE_BYTES, sizeText } from "@shared/files";
import { errorText } from "../api";
import { useEscape } from "../hooks/useEscape";
import { sendFile } from "../lib/sendFiles";
import type { Message } from "../types";

interface SendFilesDialogProps {
  files: File[];
  peerName: string;
  /** The message they answer. */
  replyTo: string | undefined;
  /** Show only names. */
  terminal: boolean;
  onSent: (message: Message) => void;
  onClose: () => void;
}

export function SendFilesDialog({ files, peerName, replyTo, terminal, onSent, onClose }: SendFilesDialogProps) {
  const [left, setLeft] = useState(files);
  /** The file that is being added, and how much of it is. */
  const [adding, setAdding] = useState<{ file: File; part: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  const cancel = () => {
    cancelled.current = true;
    onClose();
  };
  useEscape(cancel);

  // Small previews of the pictures.
  const previews = useMemo(
    () => new Map(terminal ? [] : files.filter((f) => fileKind(f.name) === "picture").map((f) => [f, URL.createObjectURL(f)])),
    [files, terminal]
  );
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  const tooBig = left.some((file) => file.size > MAX_FILE_BYTES);

  // When the chat is locked in the middle, the rest is still sent.
  const send = async () => {
    setError(null);
    for (const file of left) {
      setAdding({ file, part: 0 });
      try {
        const message = await sendFile(file, replyTo, () => cancelled.current, (part) => setAdding({ file, part }));
        if (!message) return;
        onSent(message);
        setLeft((prev) => prev.filter((f) => f !== file));
      } catch (err) {
        setAdding(null);
        setError(errorText(err));
        return;
      }
    }
    onClose();
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Send files">
      <div className="modal">
        <h2 className="modal__title">
          Send {left.length === 1 ? "this file" : `${left.length} files`} to {peerName}?
        </h2>
        <div className="send-files">
          {left.map((file, i) => (
            <div key={i} className="send-files__item">
              {previews.has(file) && <img src={previews.get(file)} alt="" />}
              <span className="send-files__name">
                {terminal && `[${fileKind(file.name)}] `}
                {file.name}
              </span>
              <span className={`send-files__size ${file.size > MAX_FILE_BYTES ? "is-error" : ""}`}>
                {adding?.file === file ? `${Math.floor(adding.part * 100)}%` : sizeText(file.size)}
              </span>
              {!adding && left.length > 1 && (
                <button
                  type="button"
                  className="composer__reply-close"
                  onClick={() => setLeft((prev) => prev.filter((f) => f !== file))}
                  title="Leave out"
                  aria-label={`Leave out ${file.name}`}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
        {tooBig && <div className="modal__error">Files can be up to 2 GB.</div>}
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void send()} disabled={adding !== null || tooBig} autoFocus>
            {adding ? "Adding…" : "Send"}
          </button>
        </div>
      </div>
    </div>
  );
}
