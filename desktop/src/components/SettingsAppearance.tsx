// Settings: theme, accent colour and text size.

import { ACCENTS, TEXT_SIZES, THEMES, type Look, type TextSize, type Theme } from "../types";

interface SettingsAppearanceProps {
  look: Look;
  onChange: (look: Look) => void;
}

const THEME_NAMES: Record<Theme, string> = { light: "Light", dark: "Dark", terminal: "Terminal" };
const SIZE_NAMES: Record<TextSize, string> = {
  small: "Small",
  normal: "Normal",
  large: "Large",
  huge: "Very large",
};

export function SettingsAppearance({ look, onChange }: SettingsAppearanceProps) {
  return (
    <>
      <div className="setting setting--stacked" role="radiogroup" aria-label="Theme">
        <span>Theme</span>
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
