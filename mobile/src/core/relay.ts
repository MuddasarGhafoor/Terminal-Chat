// Long-lived WebSocket client connecting the mobile app to the relay.
//
// Mirrors desktop/src-tauri/src/ws_client.rs: it runs from app start (so
// presence works before login), reconnects automatically with exponential
// backoff, and a network failure never surfaces as worse than "peer offline".
// Transport/semantic handling lives in session.ts; this class owns only the
// socket lifecycle and frame (de)serialization.

import {
  PROTOCOL_VERSION,
  encodeClientFrame,
  parseServerFrame,
  type ClientFrame,
  type ServerFrame,
} from '@shared/protocol';
import type {PresenceState} from '@shared/types';

const PING_INTERVAL_MS = 30_000;
const MAX_BACKOFF_SECONDS = 30;
/** Time for the connection and the handshake together. */
const CONNECT_TIMEOUT_MS = 15_000;

export interface RelayHandlers {
  /**
   * The socket authenticated: the relay accepted Hello and sent Welcome.
   * `relayId` names this run of the relay (older relays send none).
   */
  onConnected(peerPresence: PresenceState, relayId: string | null): void;
  /** The socket dropped (any reason). */
  onDisconnected(): void;
  /** Any post-welcome server frame (message, receipts, presence, notify…). */
  onFrame(frame: ServerFrame): void;
}

export class RelayClient {
  private readonly url: string;
  private readonly username: string;
  private readonly token: string;
  private readonly deviceId: string;
  private readonly handlers: RelayHandlers;

  private ws: WebSocket | null = null;
  /** Welcomed by the relay; frames can be sent. */
  private connected = false;
  private stopped = true;
  private attempt = 0;
  /** Set by our ping, cleared by anything the relay sends. */
  private awaitingReply = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    opts: {url: string; username: string; token: string; deviceId: string},
    handlers: RelayHandlers,
  ) {
    this.url = opts.url;
    this.username = opts.username;
    this.token = opts.token;
    this.deviceId = opts.deviceId;
    this.handlers = handlers;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.dial();
  }

  /** Connect at once instead of waiting for the next attempt. */
  retryNow(): void {
    if (this.stopped || this.ws) return;
    this.attempt = 0;
    this.clearReconnect();
    this.dial();
  }

  /** Send a frame; returns false (and drops it) while not connected. */
  send(frame: ClientFrame): boolean {
    if (!this.connected || !this.ws) return false;
    return this.write(this.ws, frame);
  }

  private write(socket: WebSocket, frame: ClientFrame): boolean {
    if (socket.readyState !== 1 /* OPEN */) return false;
    try {
      socket.send(encodeClientFrame(frame));
      return true;
    } catch {
      return false; // the close handler will drive reconnection
    }
  }

  private dial(): void {
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;
    this.connectTimer = setTimeout(() => this.drop(socket), CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      this.write(socket, {
        type: 'hello',
        version: PROTOCOL_VERSION,
        username: this.username,
        token: this.token,
        device_id: this.deviceId,
      });
    };

    socket.onmessage = event => {
      this.awaitingReply = false;
      const data = typeof event.data === 'string' ? event.data : '';
      const frame = parseServerFrame(data);
      if (!frame) return;

      if (this.connected) {
        this.handlers.onFrame(frame);
      } else if (frame.type === 'welcome') {
        this.clearConnectTimer();
        this.connected = true;
        this.attempt = 0;
        this.startPing();
        this.handlers.onConnected(frame.peer_presence, frame.relay_id ?? null);
      }
      // Anything else before the welcome is an error: the relay closes the
      // socket, and the close handler backs off and retries.
    };

    socket.onerror = () => {
      // onclose will follow and handle reconnection.
    };

    socket.onclose = () => this.drop(socket);
  }

  /** Give up on a socket, closed or not, and plan the next attempt. */
  private drop(socket: WebSocket): void {
    if (this.ws !== socket) return;
    this.ws = null;
    this.clearConnectTimer();
    this.stopPing();
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // already closed
    }
    if (this.connected) {
      this.connected = false;
      this.handlers.onDisconnected();
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delaySeconds = Math.min(2 ** Math.min(this.attempt, 5), MAX_BACKOFF_SECONDS);
    this.attempt += 1;
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => this.dial(), delaySeconds * 1000);
  }

  private startPing(): void {
    this.stopPing();
    this.awaitingReply = false;
    this.pingTimer = setInterval(() => {
      // No answer to the last ping: the connection is dead although no error
      // was reported.
      if (this.awaitingReply && this.ws) {
        this.drop(this.ws);
        return;
      }
      this.awaitingReply = true;
      this.send({type: 'ping'});
    }, PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }
}
