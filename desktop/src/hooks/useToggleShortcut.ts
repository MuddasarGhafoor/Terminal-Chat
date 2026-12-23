// Detects the mode-toggle chord and invokes a callback.
//
// Primary detection is the OS-level global shortcut registered in Rust, which
// emits `tc:toggle-mode`. When global registration fails (another app owns
// the combo), the backend reports `shortcutRegistered: false` and we fall
// back to an in-window listener that reports each qualifying SPACE press to
// Rust, where the same triple-press timing logic lives.
//
// The chord: hold CTRL + SHIFT, press SPACE three times within ~1.5s.

import { useEffect, useRef } from "react";
import { api, on } from "../api";

export function useToggleShortcut(enabled: boolean, globalRegistered: boolean, onToggle: () => void) {
  // Keep the latest callback without re-subscribing on every render.
  const cb = useRef(onToggle);
  cb.current = onToggle;

  // OS-level path: listen for the backend event.
  useEffect(() => {
    if (!enabled) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    on.toggleMode(() => cb.current()).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [enabled]);

  // In-window fallback path: only when the global shortcut is unavailable.
  useEffect(() => {
    if (!enabled || globalRegistered) return;

    const handler = (e: KeyboardEvent) => {
      // Space with both modifiers; ignore auto-repeat.
      if (e.repeat) return;
      const isSpace = e.code === "Space" || e.key === " ";
      if (isSpace && e.ctrlKey && e.shiftKey) {
        e.preventDefault();
        // Let Rust apply the triple-press timing; it emits tc:toggle-mode
        // once satisfied, handled by the effect above.
        void api.reportShortcutPress();
      }
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true } as EventListenerOptions);
  }, [enabled, globalRegistered]);
}
