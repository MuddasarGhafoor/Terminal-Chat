// Delete one message: only on this computer, or for both people.

import { useEffect } from "react";
import type { Message } from "../types";

interface DeleteMessageDialogProps {
  message: Message;
  onDelete: (forEveryone: boolean) => void;
  onClose: () => void;
}

export function DeleteMessageDialog({ message, onDelete, onClose }: DeleteMessageDialogProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const forEveryone = message.direction === "out" && !message.deleted;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Delete message">
      <div className="modal">
        <h2 className="modal__title">Delete message?</h2>
        <p className="modal__body">This cannot be undone.</p>
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn--danger" onClick={() => onDelete(false)}>
            Delete for me
          </button>
          {forEveryone && (
            <button type="button" className="btn btn--danger" onClick={() => onDelete(true)}>
              Delete for everyone
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
