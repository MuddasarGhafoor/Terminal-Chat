// Finds out where this computer is, and asks before that is sent.

import { useEffect, useState } from "react";
import { locationText, parseLocation } from "@shared/files";
import { useEscape } from "../hooks/useEscape";

interface LocationDialogProps {
  peerName: string;
  onOpenLink: (url: string) => void;
  /** Sends the text; false when it failed. */
  onSend: (text: string) => Promise<boolean>;
  onClose: () => void;
}

const FIND_MS = 20_000;

const distance = (metres: number) =>
  metres < 1000 ? `${Math.max(1, Math.round(metres))} m` : `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`;

export function LocationDialog({ peerName, onOpenLink, onSend, onClose }: LocationDialogProps) {
  const [found, setFound] = useState<{ text: string; accuracy: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEscape(onClose);

  useEffect(() => {
    let alive = true;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => alive && setFound({ text: locationText(coords.latitude, coords.longitude), accuracy: coords.accuracy }),
      (err) =>
        alive &&
        setError(
          err.code === err.PERMISSION_DENIED
            ? "The app may not use your location. In Windows, open Settings, Privacy & security, Location, and allow it for desktop apps."
            : "Your location could not be found."
        ),
      { enableHighAccuracy: true, timeout: FIND_MS, maximumAge: 60_000 }
    );
    return () => {
      alive = false;
    };
  }, []);

  const send = async () => {
    if (!found) return;
    setBusy(true);
    if (await onSend(found.text)) onClose();
    else setBusy(false);
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Send location">
      <div className="modal">
        <h2 className="modal__title">Send where you are to {peerName}?</h2>
        {!found && !error && <p className="modal__body">Finding your location…</p>}
        {found && (
          <p className="modal__body">
            Found, to within about {distance(found.accuracy)}.{" "}
            <button type="button" className="modal__link" onClick={() => onOpenLink(parseLocation(found.text)!.url)}>
              Look at the map
            </button>
          </p>
        )}
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void send()} disabled={!found || busy}>
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
