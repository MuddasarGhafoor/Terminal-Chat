// Records a voice message, in place of the line where text is typed.

import { useEffect, useRef, useState } from "react";
import { SendHorizontal, Trash2 } from "lucide-react";
import { lengthText } from "@shared/files";
import { errorText } from "../api";
import { MAX_SECONDS, startRecording, type Recording } from "../lib/voice";
import type { Look } from "../types";
import { LineStart } from "./LineStart";

interface RecorderProps {
  userName: string;
  look: Look;
  /** Sends the recording; rejects when that failed. */
  onSend: (file: File, seconds: number) => Promise<void>;
  onClose: () => void;
}

export function Recorder({ userName, look, onSend, onClose }: RecorderProps) {
  const [recording, setRecording] = useState<Recording | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What was recorded, when sending it did not work. */
  const kept = useRef<{ file: File; seconds: number } | null>(null);

  // The microphone is let go whatever ends this, also locking the chat.
  useEffect(() => {
    let alive = true;
    let current: Recording | null = null;
    startRecording().then(
      (started) => {
        if (!alive) return started.cancel();
        current = started;
        setRecording(started);
      },
      (err) => alive && setError(errorText(err))
    );
    return () => {
      alive = false;
      current?.cancel();
    };
  }, []);

  const send = async () => {
    if (busy || (!recording && !kept.current)) return;
    setBusy(true);
    setError(null);
    try {
      kept.current ??= await recording!.finish();
      setRecording(null);
      await onSend(kept.current.file, kept.current.seconds);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      const now = (Date.now() - recording.startedAt) / 1000;
      setSeconds(now);
      if (now >= MAX_SECONDS) void sendRef.current();
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      // A button that has the focus does what it says.
      if (e.key === "Enter" && document.activeElement instanceof HTMLButtonElement) return;
      e.preventDefault();
      if (e.key === "Enter") void sendRef.current();
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canSend = !busy && (recording !== null || kept.current !== null);
  const length = lengthText(kept.current?.seconds ?? Math.floor(seconds));
  const status = busy ? "Sending…" : recording || kept.current ? length : error ? "" : "Starting…";

  if (look.theme === "terminal") {
    return (
      <div className="line-input">
        {error && (
          <div className="line-input__output is-error" role="alert">
            {error}
          </div>
        )}
        <div className="prompt-line recorder-line">
          <span className="prompt-line__prompt" aria-hidden>
            <LineStart name={userName} look={look} />
          </span>
          <span>
            {recording && <span className="recorder-line__on">[recording]</span>} {status}{" "}
            {canSend && (
              <button type="button" onClick={() => void send()} title="Enter">
                [send]
              </button>
            )}{" "}
            <button type="button" onClick={onClose} title="Escape">
              [{canSend || !error ? "cancel" : "close"}]
            </button>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="composer">
      {error && (
        <div className="composer__error" role="alert">
          {error}
        </div>
      )}
      <div className="composer__row recorder">
        <button type="button" className="composer__btn" onClick={onClose} title="Cancel (Escape)" aria-label="Cancel">
          <Trash2 size={19} />
        </button>
        <span className="recorder__status" role="status">
          {recording && <i className="recorder__dot" />}
          {status}
        </span>
        <button
          type="button"
          className="composer__send"
          onClick={() => void send()}
          disabled={!canSend}
          title="Send (Enter)"
          aria-label="Send voice message"
        >
          <SendHorizontal size={20} />
        </button>
      </div>
    </div>
  );
}
