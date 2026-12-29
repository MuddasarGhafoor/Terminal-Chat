// A block of code in a message, with a button that copies only the code. It is as wide
// as its code; what does not fit is scrolled sideways.

import { useEffect, useRef, useState } from "react";
import { highlightCode } from "@shared/highlight";
import { CodeText } from "./CodeText";
import { cutStyle, FOLD_FROM, keepFocus, RestButton, SHOWN_LINES } from "./LongText";

interface CodeBlockProps {
  code: string;
  lang?: string;
  /** The code with marked search matches, while something is searched. */
  children?: React.ReactNode;
}

/** The button says so for this long. */
const COPIED_MS = 1500;

export function CodeBlock({ code, lang, children }: CodeBlockProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const lines = code.split("\n").length;
  const long = lines >= FOLD_FROM && !children;

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [result]);

  const copy = () =>
    navigator.clipboard.writeText(code).then(
      () => setResult("copied"),
      () => setResult("not copied")
    );
  const toggle = () => {
    setOpen(!open);
    if (open) requestAnimationFrame(() => ref.current?.scrollIntoView({ block: "nearest" }));
  };

  return (
    <div className="code" ref={ref}>
      <div className="code__bar">
        <span>{lang ?? "code"}</span>
        <button type="button" onMouseDown={keepFocus} onClick={() => void copy()} aria-label="Copy code">
          {result ?? "copy"}
        </button>
      </div>
      <pre className="code__text">
        <code className={long && !open ? "is-cut" : undefined} style={cutStyle}>
          {children ?? <CodeText tokens={highlightCode(code, lang)} />}
        </code>
      </pre>
      {long && <RestButton open={open} rest={`show ${lines - SHOWN_LINES} more lines`} onClick={toggle} />}
    </div>
  );
}
