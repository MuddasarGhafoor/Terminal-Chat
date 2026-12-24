// A line to type on, as in a console: the prompt, the text and a block for a
// cursor. What you see is drawn here; the real field lies invisibly on top of it,
// so selecting, pasting and clicking into the text work as usual.

import { useState } from "react";

interface PromptLineProps {
  prompt: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
  fieldRef: React.RefObject<HTMLTextAreaElement & HTMLInputElement>;
  label: string;
  maxLength: number;
  /** A password: shown as stars. */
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
  secret = false,
  disabled = false,
}: PromptLineProps) {
  const [caret, setCaret] = useState(value.length);
  const shown = secret ? "*".repeat(value.length) : value;
  const at = Math.min(caret, shown.length);
  // The whole character under the cursor, also when it is an emoji.
  const under = shown.codePointAt(at);
  const char = under === undefined || under === 10 ? "" : String.fromCodePoint(under);

  const field = {
    ref: fieldRef,
    className: "prompt-line__field",
    // The first line begins after the prompt.
    style: { textIndent: `${prompt.length}ch` },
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
      <div className="prompt-line__text" aria-hidden>
        <span className="prompt-line__prompt">{prompt}</span>
        {shown.slice(0, at)}
        {!disabled && <span className="prompt-line__cursor">{char || " "}</span>}
        {shown.slice(at + char.length)}
      </div>
      {secret ? <input type="password" {...field} /> : <textarea rows={1} {...field} />}
    </div>
  );
}
