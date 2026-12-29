// A line to type on, as in a console: the prompt, the text and a block for a
// cursor. What you see is drawn here; the real field lies invisibly on top of the
// text, so selecting, pasting and clicking into it work as usual.

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { CodeToken } from "@shared/highlight";
import { CodeText } from "./CodeText";

interface PromptLineProps {
  prompt: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
  fieldRef: React.RefObject<HTMLTextAreaElement & HTMLInputElement>;
  label: string;
  maxLength: number;
  /** The text in colours. */
  tokens?: readonly CodeToken[];
  /** A password: shown as stars, until the eye is clicked. */
  secret?: boolean;
  disabled?: boolean;
}

export function PromptLine({
  prompt,
  value,
  onChange,
  onKeyDown,
  fieldRef,
  label,
  maxLength,
  tokens,
  secret = false,
  disabled = false,
}: PromptLineProps) {
  const [caret, setCaret] = useState(value.length);
  const [reveal, setReveal] = useState(false);
  const shown = secret && !reveal ? "*".repeat(value.length) : value;
  const at = Math.min(caret, shown.length);
  // The whole character under the cursor, also when it is an emoji.
  const under = shown.codePointAt(at);
  const char = under === undefined || under === 10 ? "" : String.fromCodePoint(under);
  const colored = tokens ?? [{ text: shown, kind: "plain" } as const];

  const field = {
    ref: fieldRef,
    className: "prompt-line__field",
    "aria-label": label,
    autoComplete: "off",
    autoCapitalize: "off",
    spellCheck: false,
    maxLength,
    value,
    disabled,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setCaret(e.target.selectionStart ?? e.target.value.length);
      onChange(e.target.value);
    },
    onSelect: (e: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setCaret(e.currentTarget.selectionStart ?? 0),
    onKeyDown,
  };

  return (
    <div className="prompt-line">
      <span className="prompt-line__prompt" aria-hidden>
        {prompt}
      </span>
      <div className="prompt-line__input">
        <div className="prompt-line__text" aria-hidden>
          <CodeText tokens={colored} to={at} />
          {!disabled && <span className="prompt-line__cursor">{char || " "}</span>}
          <CodeText tokens={colored} from={at + char.length} />
        </div>
        {secret ? <input type={reveal ? "text" : "password"} {...field} /> : <textarea rows={1} {...field} />}
      </div>
      {secret && value && (
        <button
          type="button"
          className="prompt-line__eye"
          title={reveal ? "Hide the password" : "Show the password"}
          aria-label={reveal ? "Hide the password" : "Show the password"}
          // The line keeps the focus.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setReveal(!reveal)}
        >
          {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      )}
    </div>
  );
}
