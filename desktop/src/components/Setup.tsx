// First start: create the two accounts, or load the setup file made on the
// other person's computer.

import { useRef, useState } from "react";
import { api, errorText } from "../api";
import { useEscape } from "../hooks/useEscape";

interface SetupProps {
  /** The account was written; reload what the backend reports. */
  onAccountReady: () => Promise<void>;
  onClose: () => void;
}

const FIELDS = [
  { key: "username", label: "Your username", type: "text" },
  { key: "password", label: "Your password", type: "password" },
  { key: "repeat", label: "Your password again", type: "password" },
  { key: "peerUsername", label: "Other person's username", type: "text" },
  { key: "peerPassword", label: "Other person's password", type: "password" },
  { key: "peerRepeat", label: "Other person's password again", type: "password" },
  { key: "relayUrl", label: "Relay address", type: "text", hint: "wss://example.com or ws://192.168.1.20:8080" },
] as const;

type Values = Record<(typeof FIELDS)[number]["key"], string>;

const EMPTY: Values = {
  username: "",
  password: "",
  repeat: "",
  peerUsername: "",
  peerPassword: "",
  peerRepeat: "",
  relayUrl: "",
};

export function Setup({ onAccountReady, onClose }: SetupProps) {
  const [step, setStep] = useState<"choose" | "create" | "done">("choose");
  const [values, setValues] = useState<Values>(EMPTY);
  /** Folder with the files for the other person and the relay. */
  const [folder, setFolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEscape(onClose, step === "choose" && !busy);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await onAccountReady();
      setValues(EMPTY);
      setStep("done");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (values.password !== values.repeat || values.peerPassword !== values.peerRepeat) {
      setError("The two entries of a password are not the same.");
      return;
    }
    const { username, password, peerUsername, peerPassword, relayUrl } = values;
    void run(async () => {
      setFolder(await api.createAccounts({ username, password, peerUsername, peerPassword, relayUrl }));
    });
  };

  const importFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // choosing the same file again must work
    if (file) void run(async () => api.importSetup(await file.text()));
  };

  return (
    <div className="auth-overlay" role="dialog" aria-modal="true" aria-label="First-time setup">
      <form className="auth-box auth-box--wide" onSubmit={create}>
        <div className="auth-box__header">
          <span className="auth-box__prompt">C:\Users\Guest&gt;</span>setup
        </div>

        {step === "choose" && (
          <>
            <p className="auth-box__notice">First-time setup</p>
            <p className="auth-box__text">
              One person creates both accounts and sends the other person their setup file.
            </p>
            <input ref={fileRef} type="file" accept=".json" hidden onChange={importFile} />
            {error && <div className="auth-box__error">{error}</div>}
            <div className="auth-box__actions">
              <button type="button" className="auth-btn auth-btn--ghost" disabled={busy} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="auth-btn auth-btn--ghost"
                disabled={busy}
                autoFocus
                onClick={() => fileRef.current?.click()}
              >
                Open setup file
              </button>
              <button
                type="button"
                className="auth-btn auth-btn--primary"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setStep("create");
                }}
              >
                Create accounts
              </button>
            </div>
          </>
        )}

        {step === "create" && (
          <>
            <p className="auth-box__notice">Create both accounts</p>
            <div className="auth-box__grid">
              {FIELDS.map((field, i) => (
                <label
                  key={field.key}
                  className={`auth-field ${field.key === "username" || field.key === "peerUsername" || field.key === "relayUrl" ? "auth-field--full" : ""}`}
                >
                  <span className="auth-field__label">{field.label}</span>
                  <input
                    className="auth-field__input"
                    type={field.type}
                    autoFocus={i === 0}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder={"hint" in field ? field.hint : undefined}
                    value={values[field.key]}
                    onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                    disabled={busy}
                  />
                </label>
              ))}
            </div>
            <p className="auth-box__text">
              Passwords need at least 10 characters and cannot be recovered when they are forgotten.
            </p>
            {error && <div className="auth-box__error">{error}</div>}
            <div className="auth-box__actions">
              <button
                type="button"
                className="auth-btn auth-btn--ghost"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setStep("choose");
                }}
              >
                Back
              </button>
              <button
                type="submit"
                className="auth-btn auth-btn--primary"
                disabled={busy || Object.values(values).some((v) => !v.trim())}
              >
                {busy ? "Creating…" : "Create"}
              </button>
            </div>
          </>
        )}

        {step === "done" && (
          <>
            <p className="auth-box__notice">Setup complete</p>
            {folder && (
              <>
                <p className="auth-box__text">Two files were saved in:</p>
                <p className="auth-box__path">{folder}</p>
                <ul className="auth-box__text">
                  <li>
                    The "setup-…" file is for the other person. Send it privately and tell them their
                    password separately.
                  </li>
                  <li>"relay.config.json" belongs on the computer that runs the relay.</li>
                </ul>
              </>
            )}
            <p className="auth-box__text">
              To sign in, hold <kbd>Ctrl</kbd> + <kbd>Shift</kbd> and press <kbd>Space</kbd> three
              times. The same keys bring you back here.
            </p>
            {error && <div className="auth-box__error">{error}</div>}
            <div className="auth-box__actions">
              {folder && (
                <button
                  type="button"
                  className="auth-btn auth-btn--ghost"
                  onClick={() => api.showFile("saved").catch((err) => setError(errorText(err)))}
                >
                  Show files
                </button>
              )}
              <button type="button" className="auth-btn auth-btn--primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
