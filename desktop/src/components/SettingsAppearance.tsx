// Settings: the view, what is shown beside the messages, clock, accent colour and
// text size. The terminal view and the bubble views each keep their own.

import { clockTime } from "@shared/console";
import {
  ACCENTS,
  CLOCKS,
  PARTS,
  STATUS,
  TEXT_SIZES,
  THEMES,
  TICK_STYLES,
  type Look,
  type Part,
  type TextSize,
  type Theme,
} from "../types";
import { MessageTicks } from "./MessageTicks";
import { SettingsGroup } from "./SettingsGroup";

interface SettingsAppearanceProps {
  look: Look;
  onChange: (look: Look) => void;
}

const THEME_NAMES: Record<Theme, string> = {
  terminal: "Terminal",
  dark: "Bubbles, dark",
  light: "Bubbles, light",
};
const SIZE_NAMES: Record<TextSize, string> = {
  small: "Small",
  normal: "Normal",
  large: "Large",
  huge: "Very large",
};

const PART_NAMES: Record<Part, string> = {
  time: "Time",
  ticks: "Ticks",
  reactions: "Reactions",
  marks: "Edited, pin and star",
};

const EXAMPLE_TIME = Date.now();

export function SettingsAppearance({ look, onChange }: SettingsAppearanceProps) {
  const { hidden } = look;
  const terminal = look.theme === "terminal";
  const partName = (part: Part) => (part === "ticks" && terminal ? "Dot" : PART_NAMES[part]);
  /** The parts with one more, or one less. */
  const change = (parts: readonly Part[], part: Part, add: boolean) =>
    PARTS.filter((p) => (p === part ? add : parts.includes(p)));
  return (
    <>
      <SettingsGroup title="View">
        <div className="setting setting--stacked" role="radiogroup" aria-label="View">
          <span>
            How the chat looks
            <span className="setting__hint">
              {terminal
                ? "What you set below is only for the terminal view. The bubbles have their own settings."
                : "What you set below is only for the bubbles, dark and light. The terminal view has its own settings."}
            </span>
          </span>
          <div className="choices">
            {THEMES.map((theme) => (
              <button
                key={theme}
                type="button"
                role="radio"
                aria-checked={theme === look.theme}
                className={`theme-choice theme-choice--${theme} ${theme === look.theme ? "is-active" : ""}`}
                onClick={() => onChange({ ...look, theme })}
              >
                <span className="theme-choice__preview" aria-hidden>
                  <i />
                  <i />
                </span>
                {THEME_NAMES[theme]}
              </button>
            ))}
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup title="With every message">
        <div className="setting setting--stacked" role="group" aria-label="Show with every message">
          <span>Show</span>
          <div className="checks">
            <label>
              <input
                type="checkbox"
                checked={hidden.length === 0}
                ref={(el) => {
                  if (el) el.indeterminate = hidden.length > 0 && hidden.length < PARTS.length;
                }}
                onChange={() => onChange({ ...look, hidden: hidden.length ? [] : PARTS })}
              />
              All
            </label>
            {PARTS.map((part) => (
              <label key={part}>
                <input
                  type="checkbox"
                  checked={!hidden.includes(part)}
                  onChange={(e) => onChange({ ...look, hidden: change(hidden, part, !e.target.checked) })}
                />
                {partName(part)}
              </label>
            ))}
          </div>
        </div>

        {/* A line of the terminal view always has a dot. */}
        {terminal ? (
          <div className="setting setting--stacked" role="group" aria-label="At the right edge">
            <span>
              At the right edge
              <span className="setting__hint">Instead of before the name.</span>
            </span>
            <div className="checks">
              {(["time", "ticks"] as const).map((part) => (
                <label key={part}>
                  <input
                    type="checkbox"
                    checked={look.atRight.includes(part)}
                    onChange={(e) => onChange({ ...look, atRight: change(look.atRight, part, e.target.checked) })}
                  />
                  {partName(part)}
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="setting setting--stacked" role="radiogroup" aria-label="Ticks">
            <span>
              Ticks
              <span className="setting__hint">Sent, arrived, and read.</span>
            </span>
            <div className="choices">
              {TICK_STYLES.map((tickStyle) => (
                <button
                  key={tickStyle}
                  type="button"
                  role="radio"
                  aria-checked={tickStyle === look.tickStyle}
                  aria-label={tickStyle === "dots" ? "Dots" : "Ticks"}
                  className={`size-choice size-choice--ticks ${tickStyle === look.tickStyle ? "is-active" : ""}`}
                  onClick={() => onChange({ ...look, tickStyle })}
                >
                  <span>
                    {[STATUS.SENT, STATUS.DELIVERED, STATUS.READ].map((status) => (
                      <MessageTicks key={status} status={status} tickStyle={tickStyle} />
                    ))}
                  </span>
                  {tickStyle === "dots" ? "Dots" : "Ticks"}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="setting setting--stacked" role="radiogroup" aria-label="Clock">
          <span>Clock</span>
          <div className="choices">
            {CLOCKS.map((clock) => (
              <button
                key={clock}
                type="button"
                role="radio"
                aria-checked={clock === look.clock}
                className={`size-choice ${clock === look.clock ? "is-active" : ""}`}
                onClick={() => onChange({ ...look, clock })}
              >
                {clockTime(EXAMPLE_TIME, clock)}
              </button>
            ))}
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup title="Colour and size">
        <div className="setting setting--stacked" role="radiogroup" aria-label="Accent colour">
          <span>Accent colour</span>
          <div className="choices">
            {ACCENTS.map((accent) => (
              <button
                key={accent}
                type="button"
                role="radio"
                aria-checked={accent === look.accent}
                aria-label={accent}
                title={accent[0].toUpperCase() + accent.slice(1)}
                data-accent={accent}
                className={`accent-choice ${accent === look.accent ? "is-active" : ""}`}
                onClick={() => onChange({ ...look, accent })}
              />
            ))}
          </div>
        </div>

        <div className="setting setting--stacked" role="radiogroup" aria-label="Text size">
          <span>Text size</span>
          <div className="choices">
            {(Object.keys(TEXT_SIZES) as TextSize[]).map((size) => (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={size === look.textSize}
                className={`size-choice size-choice--text ${size === look.textSize ? "is-active" : ""}`}
                onClick={() => onChange({ ...look, textSize: size })}
              >
                <span style={{ fontSize: `${15 * TEXT_SIZES[size]}px` }}>Aa</span>
                {SIZE_NAMES[size]}
              </button>
            ))}
          </div>
        </div>
      </SettingsGroup>
    </>
  );
}
