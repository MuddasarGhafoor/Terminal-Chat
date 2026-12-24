// The panic key hides everything with one press. Normally the backend catches it
// for the whole computer; this is for when another program owns the key.

import { useEffect, useRef } from "react";
import { api } from "../api";
import type { PanicKey } from "../types";

export function usePanicKey(enabled: boolean, key: PanicKey, onPanic: () => void) {
  const cb = useRef(onPanic);
  cb.current = onPanic;

  useEffect(() => {
    if (!enabled || key === "Off") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== key) return;
      e.preventDefault();
      e.stopPropagation();
      cb.current();
      void api.panicHide().catch(() => undefined);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [enabled, key]);
}
