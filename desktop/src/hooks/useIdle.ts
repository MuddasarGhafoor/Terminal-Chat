// Calls back after a time without any mouse or keyboard use in this window.

import { useEffect, useRef } from "react";

const ACTIVITY = ["mousemove", "mousedown", "keydown", "wheel"] as const;

/** `minutes` of 0 turns it off. */
export function useIdle(enabled: boolean, minutes: number, onIdle: () => void) {
  const cb = useRef(onIdle);
  cb.current = onIdle;

  useEffect(() => {
    if (!enabled || minutes <= 0) return;
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    // Compare clock times instead of using one long timer: timers stand still
    // while the computer sleeps, and it should be locked when it wakes up.
    const timer = window.setInterval(() => {
      if (Date.now() - last >= minutes * 60_000) cb.current();
    }, 2000);
    ACTIVITY.forEach((name) => window.addEventListener(name, touch, { capture: true, passive: true }));
    return () => {
      window.clearInterval(timer);
      ACTIVITY.forEach((name) => window.removeEventListener(name, touch, { capture: true }));
    };
  }, [enabled, minutes]);
}
