// What the parts of the core share: the open session, the switches, and the events that
// tell the screens about news.

import type {PeerStatus, PresenceState, Message, MessageStatus} from '@shared/types';

import type {IdentityFile, LoadedConfig} from './account';
import type {MessageStore} from './db';
import {MessageError} from './errors';
import type {FileStore} from './files';
import {DEFAULT_OPTIONS, type Options} from './prefs';

/** Exists from the first login until the app ends, also while the chat is locked. */
export interface Session {
  username: string;
  peerUsername: string;
  convKey: Uint8Array;
  store: MessageStore;
  files: FileStore;
  /** The private key, sealed with the current password. */
  identity: IdentityFile;
  /** The chat was on screen, so what is waiting could come in. */
  opened: boolean;
}

export const state = {
  account: null as LoadedConfig | null,
  accountError: null as string | null,
  session: null as Session | null,
  options: DEFAULT_OPTIONS as Options,
  deviceId: '',
};

export function currentSession(): Session {
  if (!state.session) throw new MessageError('The chat is locked.');
  return state.session;
}

export interface Events {
  /** The chat has to be locked now. */
  lock: null;
  message: Message;
  /** A stored message was edited, deleted, reacted to or pinned, or its file moved. */
  updated: Message;
  status: {ids: string[]; status: MessageStatus};
  connection: {connected: boolean};
  peerPresence: {state: PresenceState; lastSeen: number | null};
  /** The other person is typing right now. */
  typing: null;
  /** The other app says something that is needed to connect directly. */
  signal: string;
  /** How many messages wait because the relay is full; 0 when none do any more. */
  waiting: number;
}

type Listener<K extends keyof Events> = (payload: Events[K]) => void;
const listeners: {[K in keyof Events]?: Set<Listener<K>>} = {};

function listen<K extends keyof Events>(event: K) {
  return (listener: Listener<K>): (() => void) => {
    const all = (listeners[event] ??= new Set() as never) as Set<Listener<K>>;
    all.add(listener);
    return () => void all.delete(listener);
  };
}

export function emit<K extends keyof Events>(event: K, payload: Events[K]): void {
  for (const listener of (listeners[event] as Set<Listener<K>> | undefined) ?? []) listener(payload);
}

/** Listen for news. Each returns a function that stops it. */
export const on = {
  lock: listen('lock'),
  message: listen('message'),
  updated: listen('updated'),
  status: listen('status'),
  connection: listen('connection'),
  peerPresence: listen('peerPresence'),
  typing: listen('typing'),
  signal: listen('signal'),
  waiting: listen('waiting'),
};

export type {PeerStatus};
