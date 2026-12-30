// The transfers of files (shared/transfers.ts) in this app.

import {useSyncExternalStore} from 'react';
import {activityOf, currentPeerState, isMoving, startTransfers as start, subscribe} from '@shared/transfers';

import {backend, backendEvents, errorText} from '../core/api';
import {inDemo} from './demo';
import {servePositions} from './live';
import {uuidv4} from './rand';
import {connection} from './webrtc';

export {setMoving} from '@shared/transfers';

/** Begin after the first login. Everything goes on until the app closes, also behind the demo. */
export const startTransfers = () =>
  start({api: backend, on: backendEvents, errorText, uuid: uuidv4, connection, other: servePositions});

export const useActivity = (id: string) => useSyncExternalStore(subscribe, () => activityOf(id));
export const usePeerState = () => useSyncExternalStore(subscribe, () => (inDemo() ? 'ready' : currentPeerState()));
export const useMoving = () => useSyncExternalStore(subscribe, isMoving);
