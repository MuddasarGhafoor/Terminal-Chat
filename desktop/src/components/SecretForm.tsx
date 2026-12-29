// A form in the settings that asks for passwords or a PIN.

import { useState } from "react";
import { errorText } from "../api";
import { SettingsGroup } from "./SettingsGroup";

interface SecretFormProps {
  title: string;
  text: string;
  /** What each field asks for. */
  fields: readonly string[];
  /** The word on the button. */
  action: string;
  /** Says what is wrong with the answers, before anything is done. */
  check?: (values: string[]) => string | null;
  run: (values: string[]) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onDone: (done: boolean) => void;
}

export function SecretForm({ title, text, fields, action, check, run, onBusy, onDone }: SecretFormProps) {
  const [values, setValues] = useState<string[]>(() => fields.map(() => ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const problem = check?.(values) ?? null;
    setError(problem);
    if (problem) return;
    setBusy(true);
    onBusy(true);
    try {
      await run(values);
      onDone(true);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    } finally {
      onBusy(false);
    }
  };

  return (
    <SettingsGroup title={title}>
      <form className="settings__form" onSubmit={submit}>
        <p className="modal__body">{text}</p>
        {fields.map((label, i) => (
          <input
            key={label}
            className="modal__input"
            type="password"
            placeholder={label}
            aria-label={label}
            autoComplete="off"
            autoFocus={i === 0}
            value={values[i]}
            onChange={(e) => setValues(values.map((value, at) => (at === i ? e.target.value : value)))}
            disabled={busy}
          />
        ))}
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__row">
          <button type="button" className="btn btn--ghost" onClick={() => onDone(false)} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || values.some((value) => !value)}>
            {busy ? "Working…" : action}
          </button>
        </div>
      </form>
    </SettingsGroup>
  );
}
