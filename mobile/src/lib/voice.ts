// Plays voice messages and other sounds, one at a time.

import {useSyncExternalStore} from 'react';
import {createAudioPlayer, setAudioModeAsync, type AudioPlayer} from 'expo-audio';

import {api} from '../core/api';

/** A recording that somebody forgot ends by itself. */
export const MAX_SECONDS = 60 * 60;

export interface Playing {
  id: string;
  /** Seconds from the start, and altogether when that is known. */
  at: number;
  length: number;
  paused: boolean;
}

let player: AudioPlayer | null = null;
let playing: Playing | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function set(next: Playing | null) {
  playing = next;
  listeners.forEach(listener => listener());
}

/** What is known about one sound; null when it is not the one that plays. */
export const usePlaying = (id: string) => useSyncExternalStore(subscribe, () => (playing?.id === id ? playing : null));

/** Play the sound of a message, or hold it. `onError` is called when it cannot be played. */
export async function togglePlaying(id: string, onError: () => void): Promise<void> {
  if (playing?.id === id) {
    if (playing.paused) player?.play();
    else player?.pause();
    return;
  }
  stopPlaying();
  const mine: Playing = {id, at: 0, length: 0, paused: false};
  set(mine);
  try {
    const uri = await api.fileUri(id);
    await setAudioModeAsync({allowsRecording: false, playsInSilentMode: true, interruptionMode: 'doNotMix'});
    // Another one was started in the meantime, or the chat was locked.
    if (playing !== mine) return;
    const sound = createAudioPlayer({uri}, {updateInterval: 250});
    player = sound;
    sound.addListener('playbackStatusUpdate', status => {
      if (player !== sound) return;
      if (status.error) {
        stopPlaying();
        onError();
      } else if (status.didJustFinish) stopPlaying();
      else set({id, at: status.currentTime, length: status.duration, paused: !status.playing && status.isLoaded});
    });
    sound.play();
  } catch {
    if (playing?.id === id) stopPlaying();
    onError();
  }
}

export function stopPlaying() {
  const sound = player;
  player = null;
  if (sound) {
    sound.pause();
    sound.remove();
  }
  if (playing) set(null);
}
