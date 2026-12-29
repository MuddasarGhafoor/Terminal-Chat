// Settings: save the chat, or a part of it, in a form that anyone can read.

import { useEffect, useMemo, useState } from "react";
import { EXPORT_PARTS, exportChat, exportSpan, EXPORT_SPANS, type ExportPart, type ExportSpan } from "@shared/exportChat";
import { sizeText } from "@shared/files";
import { parseMessageContent } from "@shared/messageText";
import { api, errorText } from "../api";
import type { Message } from "../types";
import { SettingsGroup } from "./SettingsGroup";

const PAGE = 500;

interface ExportChatProps {
  userName: string;
  peerName: string;
  onBusy: (busy: boolean) => void;
  /** Gets the folder, or null when it was cancelled. */
  onDone: (folder: string | null) => void;
}

/** The whole history, oldest first. */
async function readAll(): Promise<Message[]> {
  const pages: Message[][] = [];
  for (let first: Message | undefined; ; ) {
    const page = await api.listMessages(PAGE, first);
    pages.unshift(page.messages);
    first = page.messages[0];
    if (!page.hasMore || !first) return pages.flat();
  }
}

export function ExportChat({ userName, peerName, onBusy, onDone }: ExportChatProps) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [parts, setParts] = useState<ExportPart[]>(EXPORT_PARTS.map(([part]) => part));
  const [span, setSpan] = useState<ExportSpan>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readAll().then(setMessages, (err) => setError(errorText(err)));
  }, []);

  const result = useMemo(() => {
    if (!messages) return null;
    const byId = new Map(messages.map((m) => [m.id, m]));
    const made = exportChat(
      messages,
      { parts, ...exportSpan(span, from, to) },
      { me: userName, peer: peerName },
      (id) => byId.get(id)
    );
    const size = made.files.reduce((sum, { id }) => sum + (parseMessageContent(byId.get(id)!.content).file?.size ?? 0), 0);
    return { ...made, size };
  }, [messages, parts, span, from, to, userName, peerName]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !result) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      onDone(await api.exportChat(password, result.text, result.files));
    } catch (err) {
      setError(errorText(err));
      setPassword("");
      setBusy(false);
    } finally {
      onBusy(false);
    }
  };

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  return (
    <SettingsGroup title="Export the chat">
      <form onSubmit={submit}>
        {EXPORT_PARTS.map(([part, label]) => (
          <label key={part} className="setting">
            <span>{label}</span>
            <input
              type="checkbox"
              checked={parts.includes(part)}
              disabled={busy}
              onChange={(e) => setParts(e.target.checked ? [...parts, part] : parts.filter((p) => p !== part))}
            />
          </label>
        ))}
        <div className="setting">
          <span>From when</span>
          <span className="setting__choices">
            {span === "dates" && (
              <>
                <input type="date" className="setting__select" aria-label="First day" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                to
                <input type="date" className="setting__select" aria-label="Last day" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </>
            )}
            <select
              className="setting__select"
              aria-label="From when"
              value={span}
              disabled={busy}
              onChange={(e) => setSpan(e.target.value as ExportSpan)}
            >
              {EXPORT_SPANS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </span>
        </div>
        <div className="settings__form settings__form--last">
          <p className="modal__body">
            {result ? `${plural(result.messages, "message")}, ${plural(result.files.length, "file")} (${sizeText(result.size)}). ` : "Reading the chat… "}
            They are saved in your Downloads folder, and are <b>not encrypted</b>: anyone who gets the folder can read
            it. To keep a copy only you can open, save a backup instead.
          </p>
          <input
            className="modal__input"
            type="password"
            placeholder="Password"
            aria-label="Password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
          {error && <div className="modal__error">{error}</div>}
          <div className="modal__row">
            <button type="button" className="btn btn--ghost" onClick={() => onDone(null)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy || !password || !result?.messages}>
              {busy ? "Working…" : "Export"}
            </button>
          </div>
        </div>
      </form>
    </SettingsGroup>
  );
}
