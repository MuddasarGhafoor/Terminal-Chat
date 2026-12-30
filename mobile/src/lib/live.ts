// Live location: the position of one phone on the map of the other, for a while.
//
// The message in the chat only says that it is shared, and until when. Whoever opens the
// map connects directly to the phone that shares, the way files travel
// (shared/transfers.ts), and gets the positions from there. They never go through the
// relay, and nobody keeps them: only the newest one is in memory. All of it goes on while
// the demo is open.

import {useSyncExternalStore} from 'react';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import {LIVE_ENDED_TEXT, liveLocationText, liveUntil} from '@shared/files';
import {Link} from '@shared/transfers';
import type {Message} from '@shared/types';

import {backend, backendEvents} from '../core/api';
import {MessageError} from '../core/errors';
import {loadSharing, saveSharing} from '../core/prefs';
import {inDemo} from './demo';
import {allowLocation} from './location';

export interface Position {
  latitude: number;
  longitude: number;
  /** In metres. */
  accuracy: number;
  /** When the phone was there. */
  at: number;
}

const TASK = 'TerminalChatLiveLocation';
/** Ask the phone for its position this often. */
const EVERY_MS = 5000;
/** Say it again when it did not change, so the other phone knows that all is well. */
const REPEAT_MS = 10_000;
const TRY_AGAIN_MS = 5000;

// --- sharing -------------------------------------------------------------------------

interface Share {
  until: number;
  viewers: Set<RTCDataChannel>;
}

/** What this phone shares, by the id of the message. */
let shares: ReadonlyMap<string, Share> = new Map();
let newest: Position | null = null;
/** Stops what tells the position. */
let stopLooking: (() => void) | null = null;
let repeat: ReturnType<typeof setInterval> | undefined;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const changed = () => listeners.forEach(listener => listener());

/** This phone shares its position with this message. */
export const useSharing = (id: string) => useSyncExternalStore(subscribe, () => shares.has(id));
export const useOwnPosition = () => useSyncExternalStore(subscribe, () => newest);

function setShares(next: Map<string, Share>): void {
  shares = next;
  void saveSharing([...next.keys()]);
  if (!next.size) {
    stopLooking?.();
    stopLooking = null;
    clearInterval(repeat);
    newest = null;
  }
  changed();
}

function tellViewers(): void {
  if (!newest) return;
  const text = JSON.stringify(newest);
  for (const {viewers} of shares.values()) {
    for (const channel of viewers) if (channel.readyState === 'open') channel.send(text);
  }
}

/** Whatever has run out ends by itself. */
function endOld(): void {
  const left = new Map([...shares].filter(([, {until}]) => until > Date.now()));
  if (left.size !== shares.size) setShares(left);
}

function found({coords, timestamp}: Location.LocationObject): void {
  endOld();
  if (!shares.size) return;
  const {latitude, longitude, accuracy} = coords;
  newest = {latitude, longitude, accuracy: accuracy ?? 0, at: timestamp};
  tellViewers();
  changed();
}

// Android calls this also while the app is not on screen.
TaskManager.defineTask<{locations: Location.LocationObject[]}>(TASK, async ({data, error}) => {
  if (!shares.size) await Location.stopLocationUpdatesAsync(TASK).catch(() => undefined);
  else if (!error && data.locations.length) found(data.locations[data.locations.length - 1]);
});

/** Follow the position, also while the app is not on screen. */
async function look(): Promise<() => void> {
  const how = {accuracy: Location.Accuracy.High, timeInterval: EVERY_MS, distanceInterval: 0};
  try {
    await Location.startLocationUpdatesAsync(TASK, {
      ...how,
      foregroundService: {
        notificationTitle: 'TerminalChat',
        notificationBody: 'Sharing your live location',
        killServiceOnDestroy: true,
      },
    });
    return () => void Location.stopLocationUpdatesAsync(TASK).catch(() => undefined);
  } catch {
    // Then only while the app is on screen.
    const watching = await Location.watchPositionAsync(how, found);
    return () => watching.remove();
  }
}

/** Share the position of this phone. Returns the message that says so. */
export async function startSharing(minutes: number): Promise<Message> {
  if (inDemo()) throw new MessageError('A live location goes from phone to phone, so it is not part of the demo.');
  await allowLocation();
  stopLooking ??= await look();
  let message: Message;
  try {
    message = await backend.sendMessage(liveLocationText(minutes));
  } catch (err) {
    setShares(new Map(shares));
    throw err;
  }
  setShares(new Map(shares).set(message.id, {until: liveUntil(message)!, viewers: new Set()}));
  clearInterval(repeat);
  repeat = setInterval(() => {
    endOld();
    tellViewers();
  }, REPEAT_MS);
  return message;
}

/** The message is gone, and so nobody can see that this phone shares something. */
export function endShare(id: string): void {
  if (!shares.has(id)) return;
  const left = new Map(shares);
  left.delete(id);
  setShares(left);
}
export const endShares = () => setShares(new Map());

/** Stop sharing before the time is over. */
export async function stopSharing(id: string): Promise<Message> {
  endShare(id);
  return backend.editMessage(id, LIVE_ENDED_TEXT);
}

// It can also be stopped or deleted on another device.
backendEvents.updated(message => {
  if ((liveUntil(message) ?? 0) <= Date.now()) endShare(message.id);
});

/** The app was closed while it shared something. That ended it, so the message says so. */
export async function endLeftOver(): Promise<void> {
  const ids = (await loadSharing()).filter(id => !shares.has(id));
  if (!ids.length) return;
  for (const message of await backend.getMessages(ids)) {
    if ((liveUntil(message) ?? 0) > Date.now()) await backend.editMessage(message.id, LIVE_ENDED_TEXT);
  }
  await saveSharing([...shares.keys()]);
}

/** Somebody opened the map: tell them where this phone is, as long as it is shared. */
export function servePositions(id: string) {
  endOld();
  const share = shares.get(id);
  if (!share) return null;
  return (channel: RTCDataChannel) => {
    share.viewers.add(channel);
    const begin = () => newest && channel.readyState === 'open' && channel.send(JSON.stringify(newest));
    channel.addEventListener('open', begin);
    begin();
    return () => void share.viewers.delete(channel);
  };
}

// --- watching ----------------------------------------------------------------------------

/** Get the positions another phone shares, until the returned function is called. */
export function watch(id: string, onPosition: (position: Position) => void, onLost: () => void): () => void {
  let alive = true;
  let link: Link | null = null;
  void (async () => {
    while (alive) {
      try {
        link = await Link.to(id);
        while (alive) onPosition(JSON.parse((await link.next()) as string) as Position);
      } catch {
        if (alive) onLost();
      }
      link?.close();
      link = null;
      if (alive) await new Promise(resolve => setTimeout(resolve, TRY_AGAIN_MS));
    }
  })();
  return () => {
    alive = false;
    link?.close();
  };
}
