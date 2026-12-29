// Settings: the view, what is shown beside the messages, clock, accent colour and
// text size.

import { clockTime, linePrefix } from "@shared/console";
import {
  ACCENTS,
  CLOCKS,
  LINE_STYLES,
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

interface SettingsAppearanceProps {
  look: Look;
  userName: string;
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

export function SettingsAppearance({ look, userName, onChange }: SettingsAppearanceProps) {
  const { hidden } = look;
  const showTime = !hidden.includes("time");
  const showPart = (part: Part, show: boolean) =>
    onChange({ ...look, hidden: PARTS.filter((p) => (p === part ? !show : hidden.includes(p))) });
  return (
    <>
      <div className="setting setting--stacked" role="radiogroup" aria-label="View">
        <span>View</span>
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

      {look.theme === "terminal" && (
        <div className="setting setting--stacked" role="radiogroup" aria-label="Start of a line">
          <span>Start of a line</span>
          <div className="choices choices--lines">
            {LINE_STYLES.map((lineStyle) => (
              <button
                key={lineStyle}
                type="button"
                role="radio"
                aria-checked={lineStyle === look.lineStyle}
                className={`size-choice ${lineStyle === look.lineStyle ? "is-active" : ""}`}
                onClick={() => onChange({ ...look, lineStyle })}
              >
                {linePrefix(lineStyle, userName, EXAMPLE_TIME, look.clock, showTime).trimEnd()} message
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="setting setting--stacked" role="group" aria-label="Show with every message">
        <span>Show with every message</span>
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
                onChange={(e) => showPart(part, e.target.checked)}
              />
              {PART_NAMES[part]}
            </label>
          ))}
        </div>
      </div>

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
              className={`size-choice ${size === look.textSize ? "is-active" : ""}`}
              onClick={() => onChange({ ...look, textSize: size })}
            >
              <span style={{ fontSize: `${15 * TEXT_SIZES[size]}px` }}>Aa</span>
              {SIZE_NAMES[size]}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
