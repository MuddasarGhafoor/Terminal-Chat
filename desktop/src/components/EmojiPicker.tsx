// Emoji picker backed by emoji-mart - full emoji set, built-in search, skin
// tones and frequently-used tracking. Rendered inside the composer's popover
// anchor; open/close is owned by the Composer. Fully offline: the emoji data
// is bundled locally (@emoji-mart/data), so nothing is fetched at runtime.

// Import the bundled native emoji dataset directly (the package's `main`).
// This keeps typing clean under `resolveJsonModule` - the package's own
// index.d.ts declares no default export.
import data from "@emoji-mart/data/sets/15/native.json";
import Picker from "@emoji-mart/react";
import type { Theme } from "../types";

interface EmojiPickerProps {
  onPick: (emoji: string) => void;
  theme: Theme;
}

interface EmojiMartSelection {
  native?: string;
}

export function EmojiPicker({ onPick, theme }: EmojiPickerProps) {
  return (
    <div className="emoji-mart-anchor">
      <Picker
        data={data}
        theme={theme === "light" ? "light" : "dark"}
        set="native"
        previewPosition="none"
        navPosition="top"
        perLine={8}
        maxFrequentRows={2}
        emojiButtonSize={34}
        emojiSize={22}
        onEmojiSelect={(emoji: EmojiMartSelection) => {
          if (emoji?.native) onPick(emoji.native);
        }}
      />
    </div>
  );
}
