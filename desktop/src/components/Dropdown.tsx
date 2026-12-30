// A button that opens a box below it, or above it when there is no room: a list to
// choose from, or a calendar.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { beside, MARGIN } from "../lib/beside";

const GAP = 4;

interface DropdownProps {
  label: string;
  /** What is chosen now. */
  text: string;
  disabled?: boolean;
  /** How many choices are in one row. The arrow keys go to buttons with `data-choice`. */
  columns?: number;
  children: (close: () => void) => React.ReactNode;
}

export function Dropdown({ label, text, disabled, columns = 1, children }: DropdownProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<React.CSSProperties>({});

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current!.getBoundingClientRect();
    const box = boxRef.current!;
    // Never narrower than the button; it has to be so before it is measured.
    box.style.minWidth = `${button.width}px`;
    setPlace({
      minWidth: button.width,
      // They stand at the right end of a row, so the list ends there too.
      left: Math.max(MARGIN, button.right - box.offsetWidth),
      top: beside(button.bottom + GAP, box.offsetHeight, window.innerHeight, button.top - GAP),
    });
    const chosen = box.querySelector<HTMLElement>('[aria-selected="true"]');
    (chosen ?? box.querySelector<HTMLElement>("[data-choice]:enabled"))?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!boxRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    const gone = () => setOpen(false);
    // Before anybody else, so that Escape closes only this box.
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const choices = [...boxRef.current!.querySelectorAll<HTMLElement>("[data-choice]:enabled")];
      const index = choices.indexOf(document.activeElement as HTMLElement);
      const steps: Record<string, number> = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: 1, ArrowLeft: -1 };
      let next: HTMLElement | undefined;
      if (e.key in steps) next = choices[index + steps[e.key]];
      else if (e.key === "Home") next = choices[0];
      else if (e.key === "End") next = choices[choices.length - 1];
      else if (e.key === "Escape") close();
      else if (e.key.length === 1 && e.key !== " " && columns === 1) {
        // The next one that begins with this letter.
        const from = [...choices.slice(index + 1), ...choices];
        next = from.find((choice) => choice.textContent?.toLowerCase().startsWith(e.key.toLowerCase()));
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      next?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("wheel", outside, { passive: true });
    document.addEventListener("focusin", outside);
    window.addEventListener("resize", gone);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("wheel", outside);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("resize", gone);
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [open, columns]);

  return (
    <span className="dropdown">
      <button
        type="button"
        ref={buttonRef}
        className="dropdown__button"
        aria-label={`${label}: ${text}`}
        aria-haspopup={columns === 1 ? "listbox" : "dialog"}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (open || !/^Arrow(Down|Up)$/.test(e.key)) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        <span>{text}</span>
        <ChevronDown size={15} aria-hidden />
      </button>
      {open && (
        <div
          ref={boxRef}
          className="menu dropdown__box"
          role={columns === 1 ? "listbox" : "dialog"}
          aria-label={label}
          style={place}
        >
          {children(close)}
        </div>
      )}
    </span>
  );
}
