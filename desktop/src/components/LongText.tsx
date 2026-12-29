// A long message shows its first lines, and a button for the rest.

import { useLayoutEffect, useRef, useState } from "react";

/** A long text or code shows this many lines ... */
export const SHOWN_LINES = 12;
/** ... but is shown whole when it has only a few more. */
export const FOLD_FROM = SHOWN_LINES + 4;

/** For the style that cuts it off. */
export const cutStyle = { "--shown-lines": SHOWN_LINES } as React.CSSProperties;

/** Shorter texts have fewer lines than that in the smallest window. */
const mayBeLong = (text: string) => text.length > 250 || text.split("\n").length >= FOLD_FROM;

/** For a button that a click does not move the cursor to, so typing goes on. */
export const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** Shows the rest of something long, or hides it again. The list stays where it is. */
export function RestButton({ open, rest, onClick }: { open: boolean; rest: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="rest-button"
      aria-expanded={open}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      {open ? "show less" : rest}
    </button>
  );
}

interface LongTextProps {
  /** The same as the children, without formatting. */
  text: string;
  /** Show all of it, because something in it was searched for. */
  whole: boolean;
  children: React.ReactNode;
}

export function LongText({ text, whole, children }: LongTextProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const measured = mayBeLong(text) && !whole;

  // How many lines it has depends on the width. The mark is set right here and not with
  // a state, because the list looks at its height in the same step.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !measured) return;
    const measure = () => {
      delete el.dataset.long;
      const lines = el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight);
      if (Math.round(lines) >= FOLD_FROM) el.dataset.long = "";
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el.closest(".bubble-row")!);
    return () => {
      observer.disconnect();
      delete el.dataset.long;
    };
  }, [measured, text]);

  if (!measured) return children;
  const toggle = () => {
    setOpen(!open);
    // Back to where it starts, if that is above the window.
    if (open) requestAnimationFrame(() => ref.current?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <>
      <span ref={ref} className={`long-text ${open ? "is-open" : ""}`} style={cutStyle}>
        {children}
      </span>
      <RestButton open={open} rest="read more" onClick={toggle} />
    </>
  );
}
