// The transfers of files (shared/transfers.ts) in this app.

import { useSyncExternalStore } from "react";
import { activityOf, currentPeerState, isMoving, startTransfers as start, subscribe } from "@shared/transfers";
import { api, errorText, on } from "../api";

export { setMoving, type Activity, type PeerState } from "@shared/transfers";

/** Begin after the first login. Everything goes on until the app closes. */
export const startTransfers = () =>
  start({
    api,
    on,
    errorText,
    uuid: () => crypto.randomUUID(),
    connection: (config) => new RTCPeerConnection(config),
  });

export const useActivity = (id: string) => useSyncExternalStore(subscribe, () => activityOf(id));
export const usePeerState = () => useSyncExternalStore(subscribe, currentPeerState);
export const useMoving = () => useSyncExternalStore(subscribe, isMoving);
