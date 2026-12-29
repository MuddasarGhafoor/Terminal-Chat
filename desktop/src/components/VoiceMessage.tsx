// A voice message: a button that plays it, and how far it is. In the terminal view it
// is a word that plays when it is clicked.

import { Pause, Play } from "lucide-react";
import { lengthText } from "@shared/files";
import { togglePlaying, usePlaying } from "../lib/voice";

interface VoiceMessageProps {
  id: string;
  /** How long it is. */
  seconds: number;
  /** It is on this computer. */
  here: boolean;
  terminal: boolean;
  /** It is not here yet: fetch it, or show why not. */
  onMissing: () => void;
  onError: () => void;
}

export function VoiceMessage({ id, seconds, here, terminal, onMissing, onError }: VoiceMessageProps) {
  const playing = usePlaying(id);
  const active = playing !== null && !playing.paused;
  const click = () => (here ? togglePlaying(id, onError) : onMissing());
  const length = playing ? `${lengthText(Math.floor(playing.at))} / ${lengthText(seconds)}` : lengthText(seconds);

  if (terminal) {
    return (
      <button type="button" className="file-line__name" onClick={click} title={active ? "Pause" : "Play"}>
        [voice] <span>{length}</span>
        {active && <i className="file-line__playing"> playing</i>}
      </button>
    );
  }
  return (
    <div className="voice">
      <button
        type="button"
        className="voice__play"
        onClick={click}
        disabled={!here}
        title={active ? "Pause" : "Play"}
        aria-label={active ? "Pause voice message" : "Play voice message"}
      >
        {active ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <div className="file__bar voice__bar">
        <i style={{ width: `${playing ? Math.min(100, (playing.at / Math.max(1, seconds)) * 100) : 0}%` }} />
      </div>
      <span className="file__size">{length}</span>
    </div>
  );
}
