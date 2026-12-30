// The transfers of files (shared/transfers.ts) in this app.

import { useSyncExternalStore } from "react";
import { activityOf, currentPeerState, isMoving, startTransfers as start, subscribe } from "@shared/transfers";
import { backend, backendEvents, errorText } from "../api";
import { inDemo } from "../demo";

export { setMoving, type Activity, type PeerState } from "@shared/transfers";

/** Begin after the first login. Everything goes on until the app closes, also behind the demo. */
export const startTransfers = () =>
  start({
    api: backend,
    on: backendEvents,
    errorText,
    uuid: () => crypto.randomUUID(),
    connection: (config) => new RTCPeerConnection(config),
  });

export const useActivity = (id: string) => useSyncExternalStore(subscribe, () => activityOf(id));
export const usePeerState = () => useSyncExternalStore(subscribe, () => (inDemo() ? "ready" : currentPeerState()));
export const useMoving = () => useSyncExternalStore(subscribe, isMoving);
