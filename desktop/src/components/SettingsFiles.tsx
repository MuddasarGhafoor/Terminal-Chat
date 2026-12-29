// Settings: every file of the chat, how much space they take, and cleaning up.

import { useCallback, useEffect, useMemo, useState } from "react";
import { clockTime } from "@shared/console";
import { AGES, filesOf, KIND_NAMES, removable, sizeText, spaceUsed, type FileKind } from "@shared/files";
import { api, errorText, on } from "../api";
import { formatDateSeparator } from "@shared/format";
import type { Clock, Message } from "../types";
import { SettingsGroup } from "./SettingsGroup";

interface SettingsFilesProps {
  peerName: string;
  clock: Clock;
  onShow: (message: Message) => void;
  /** Go to the message in the chat. */
  onJump: (id: string) => void;
}

const PAGE = 50;
const KINDS = Object.keys(KIND_NAMES) as FileKind[];
const countText = (count: number) => (count === 1 ? "1 file" : `${count} files`);

export function SettingsFiles({ peerName, clock, onShow, onJump }: SettingsFilesProps) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [kind, setKind] = useState<FileKind | "all">("all");
  const [biggest, setBiggest] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [cleanKind, setCleanKind] = useState<FileKind | "all">("all");
  const [age, setAge] = useState(30);
  /** What a click on "Remove" is about, until it is confirmed: one file, or the clean-up. */
  const [asking, setAsking] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.listFiles().then(setMessages, (err) => setError(errorText(err))), []);

  // Files can arrive while this page is open.
  useEffect(() => {
    void load();
    const subscriptions = [on.message(() => void load()), on.updated(() => void load())];
    return () => subscriptions.forEach((s) => void s.then((off) => off()));
  }, [load]);

  const files = useMemo(() => filesOf(messages ?? []), [messages]);
  const space = useMemo(() => spaceUsed(files), [files]);
  const listed = useMemo(() => {
    const list = kind === "all" ? files : files.filter((file) => file.kind === kind);
    return biggest ? [...list].sort((a, b) => b.size - a.size) : list;
  }, [files, kind, biggest]);
  const old = useMemo(() => {
    const before = Date.now() - age * 86_400_000;
    return files.filter(
      (file) => removable(file) && (cleanKind === "all" || file.kind === cleanKind) && file.message.timestamp <= before
    );
  }, [files, cleanKind, age]);

  const remove = async (ids: string[]) => {
    setAsking(null);
    setError(null);
    try {
      const removed = await api.removeFiles(ids);
      setResult(`${countText(removed)} ${removed === 1 ? "was" : "were"} removed from this computer.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const confirm = (what: string, question: string, ids: string[], label: string, disabled = false) =>
    asking === what ? (
      <span className="setting__ask">
        {question}
        <button type="button" className="btn btn--danger" onClick={() => void remove(ids)}>
          Remove
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => setAsking(null)}>
          Keep
        </button>
      </span>
    ) : (
      <button type="button" className="btn btn--ghost" disabled={disabled} onClick={() => setAsking(what)}>
        {label}
      </button>
    );

  const kindChoice = (value: FileKind | "all", change: (value: FileKind | "all") => void, label: string) => (
    <select
      className="setting__select"
      aria-label={label}
      value={value}
      onChange={(e) => change(e.target.value as FileKind | "all")}
    >
      <option value="all">All kinds</option>
      {KINDS.map((name) => (
        <option key={name} value={name}>
          {KIND_NAMES[name]}
        </option>
      ))}
    </select>
  );

  return (
    <>
      {result && <div className="settings__note">{result}</div>}
      {error && <div className="settings__note is-error">{error}</div>}
      <SettingsGroup title="Space on this computer">
        {KINDS.map((name) => (
          <div key={name} className="setting">
            <span>{KIND_NAMES[name]}</span>
            <span className="setting__value">
              {countText(space[name].count)}, {sizeText(space[name].size)}
            </span>
          </div>
        ))}
        <div className="setting">
          <span>Together</span>
          <span className="setting__value">
            <b>
              {countText(space.all.count)}, {sizeText(space.all.size)}
            </b>
          </span>
        </div>
      </SettingsGroup>
      <SettingsGroup title="Clean up">
        <div className="setting">
          <span>
            Remove files from this computer
            <span className="setting__hint">
              The messages stay. What {peerName} sent you can be downloaded again as long as {peerName} still has it.
              Files that have not reached {peerName} yet are kept.
            </span>
          </span>
        </div>
        <div className="setting">
          <span>Which ones</span>
          <span className="setting__choices">
            {kindChoice(cleanKind, setCleanKind, "Kinds to remove")}
            <select
              className="setting__select"
              aria-label="Age of the files to remove"
              value={age}
              onChange={(e) => setAge(Number(e.target.value))}
            >
              {AGES.map(([days, label]) => (
                <option key={days} value={days}>
                  {label}
                </option>
              ))}
            </select>
          </span>
        </div>
        <div className="setting">
          <span>
            {countText(old.length)}, {sizeText(old.reduce((sum, file) => sum + file.size, 0))}
          </span>
          {confirm("clean", "Remove them?", old.map((file) => file.message.id), "Remove", !old.length)}
        </div>
      </SettingsGroup>
      <SettingsGroup title="All files">
        <div className="setting">
          <span>Show</span>
          <span className="setting__choices">
            {kindChoice(
              kind,
              (next) => {
                setKind(next);
                setShown(PAGE);
              },
              "Kinds to show"
            )}
            <select
              className="setting__select"
              aria-label="Order"
              value={biggest ? "size" : "time"}
              onChange={(e) => setBiggest(e.target.value === "size")}
            >
              <option value="time">Newest first</option>
              <option value="size">Biggest first</option>
            </select>
          </span>
        </div>
        {messages && !listed.length && (
          <div className="setting">
            <span className="setting__value">There are no files.</span>
          </div>
        )}
        {listed.slice(0, shown).map((file) => {
          const { message, name, size, label } = file;
          return (
            <div key={message.id} className="setting">
              <span className="file-entry">
                <button type="button" className="modal__link" onClick={() => onShow(message)}>
                  {label ?? name}
                </button>
                <span className="setting__hint">
                  {sizeText(size)}, {message.direction === "out" ? "from you" : `from ${peerName}`},{" "}
                  {formatDateSeparator(message.timestamp)} {clockTime(message.timestamp, clock)}
                  {!message.fileHere && ", not on this computer"}
                </span>
              </span>
              <span className="setting__choices">
                {asking !== message.id && (
                  <button type="button" className="btn btn--ghost" onClick={() => onJump(message.id)}>
                    Go to message
                  </button>
                )}
                {removable(file) && confirm(message.id, "Remove it?", [message.id], "Remove")}
              </span>
            </div>
          );
        })}
        {listed.length > shown && (
          <div className="setting">
            <button type="button" className="btn btn--ghost" onClick={() => setShown(shown + PAGE)}>
              Show more
            </button>
          </div>
        )}
      </SettingsGroup>
    </>
  );
}
