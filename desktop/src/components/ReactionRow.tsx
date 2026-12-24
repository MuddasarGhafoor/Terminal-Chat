// The quick reactions, and a button for every other emoji.

import { Plus } from "lucide-react";
import { QUICK_REACTIONS, type Message } from "../types";

interface ReactionRowProps {
  message: Message;
  onReact: (emoji: string) => void;
  onMore: () => void;
}

export function ReactionRow({ message, onReact, onMore }: ReactionRowProps) {
  // A less common reaction of yours is shown too, so it can be taken back.
  const mine = message.myReaction;
  const choices = mine && !QUICK_REACTIONS.includes(mine) ? [...QUICK_REACTIONS, mine] : QUICK_REACTIONS;
  return (
    <div className="reaction-row">
      {choices.map((emoji) => (
        <button
          key={emoji}
          type="button"
          role="menuitemcheckbox"
          aria-checked={emoji === mine}
          className={`reaction-row__item ${emoji === mine ? "is-mine" : ""}`}
          onClick={() => onReact(emoji === mine ? "" : emoji)}
        >
          {emoji}
        </button>
      ))}
      <button type="button" role="menuitem" className="reaction-row__item" onClick={onMore} title="More emoji" aria-label="More emoji">
        <Plus size={18} />
      </button>
    </div>
  );
}
