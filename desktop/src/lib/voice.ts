// Records voice messages, and plays them, one at a time.

import { useSyncExternalStore } from "react";
import { fileUrl } from "./fileUrl";

// ---- Recording -----------------------------------------------------------------

const FORMAT = "audio/webm;codecs=opus";
/** Clear for speech, and about 240 KB for each minute. */
const BITS_PER_SECOND = 32_000;
/** A recording that somebody forgot ends by itself. */
export const MAX_SECONDS = 60 * 60;

export interface Recording {
  startedAt: number;
  /** The file, and how many seconds it is long. */
  finish: () => Promise<{ file: File; seconds: number }>;
  /** Let go of the microphone and keep nothing. */
  cancel: () => void;
}

const two = (n: number) => String(n).padStart(2, "0");

function fileName(at: Date): string {
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `Voice message ${day} ${two(at.getHours())}.${two(at.getMinutes())}.webm`;
}

/** Why there is no recording, in words for the person. */
function reason(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") {
    return "The app may not use the microphone. In Windows, open Settings, Privacy & security, Microphone, and allow it for desktop apps.";
  }
  if (name === "NotFoundError") return "No microphone was found.";
  return "The microphone could not be used. Another program may be using it.";
}

export async function startRecording(): Promise<Recording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    throw reason(err);
  }
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const recorder = new MediaRecorder(stream, { mimeType: FORMAT, audioBitsPerSecond: BITS_PER_SECOND });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => void parts.push(e.data);
    recorder.start();
    const startedAt = Date.now();
    return {
      startedAt,
      finish: () =>
        new Promise((resolve) => {
          const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          recorder.onstop = () => {
            release();
            resolve({ file: new File(parts, fileName(new Date(startedAt)), { type: "audio/webm" }), seconds });
          };
          // The microphone may have been unplugged, which ends the recording.
          if (recorder.state === "inactive") recorder.onstop(new Event("stop"));
          else recorder.stop();
        }),
      cancel: () => {
        if (recorder.state !== "inactive") recorder.stop();
        release();
      },
    };
  } catch (err) {
    release();
    throw reason(err);
  }
}

// ---- Playing -------------------------------------------------------------------

export interface Playing {
  id: string;
  /** Seconds from the start. */
  at: number;
  paused: boolean;
}

let audio: HTMLAudioElement | null = null;
let playing: Playing | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function set(next: Playing | null) {
  playing = next;
  listeners.forEach((listener) => listener());
}

/** What is known about one voice message; null when it is not the one that plays. */
export const usePlaying = (id: string) => useSyncExternalStore(subscribe, () => (playing?.id === id ? playing : null));

/** Play a voice message, or hold it. `onError` is called when it cannot be played. */
export function togglePlaying(id: string, onError: () => void) {
  if (playing?.id === id && audio) {
    if (playing.paused) void audio.play().catch(onError);
    else audio.pause();
    return;
  }
  stopPlaying();
  const sound = new Audio(fileUrl(id));
  audio = sound;
  const update = () => audio === sound && set({ id, at: sound.currentTime, paused: sound.paused });
  for (const event of ["timeupdate", "play", "pause"]) sound.addEventListener(event, update);
  sound.addEventListener("ended", () => audio === sound && stopPlaying());
  sound.play().catch(() => {
    if (audio !== sound) return;
    stopPlaying();
    onError();
  });
}

export function stopPlaying() {
  const sound = audio;
  audio = null;
  if (sound) {
    sound.pause();
    sound.removeAttribute("src");
    sound.load();
  }
  if (playing) set(null);
}
