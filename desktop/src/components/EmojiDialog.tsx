// All emoji in a dialog of their own.

import { useEscape } from "../hooks/useEscape";
import type { Theme } from "../types";
import { EmojiPicker } from "./EmojiPicker";

interface EmojiDialogProps {
  theme: Theme;
  label: string;
  onPick: (emoji: string) => void;
  onClose: () => void;
}

export function EmojiDialog({ theme, label, onPick, onClose }: EmojiDialogProps) {
  useEscape(onClose);
  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <EmojiPicker onPick={onPick} theme={theme} />
    </div>
  );
}
