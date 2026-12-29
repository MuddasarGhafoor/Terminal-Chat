// A block of code in a message, with a button that copies only the code.

import { useEffect, useState } from "react";

interface CodeBlockProps {
  code: string;
  lang?: string;
  /** The code as it is shown, with marked search matches. */
  children: React.ReactNode;
}

/** The button says so for this long. */
const COPIED_MS = 1500;

export function CodeBlock({ code, lang, children }: CodeBlockProps) {
  const [result, setResult] = useState<string | null>(null);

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

  return (
    <div className="code">
      <div className="code__bar">
        <span>{lang ?? "code"}</span>
        <button type="button" onClick={() => void copy()} aria-label="Copy code">
          {result ?? "copy"}
        </button>
      </div>
      <pre className="code__text">{children}</pre>
    </div>
  );
}
