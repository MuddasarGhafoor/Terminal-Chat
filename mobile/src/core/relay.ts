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

export interface RelayHandlers {
  /** The socket authenticated: the relay accepted Hello and sent Welcome. */
  onConnected(peerPresence: PresenceState): void;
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
  private connected = false;
  private stopped = true;
  private welcomed = false;
  private attempt = 0;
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

  get isConnected(): boolean {
    return this.connected;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.dial();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    this.connected = false;
    this.welcomed = false;
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  /** Fire-and-forget frame send; dropped silently if the socket is not open. */
  send(frame: ClientFrame): void {
    if (this.ws && this.ws.readyState === 1 /* OPEN */) {
      try {
        this.ws.send(encodeClientFrame(frame));
      } catch {
        // the close handler will drive reconnection
      }
    }
  }

  private dial(): void {
    this.welcomed = false;
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      this.send({
        type: 'hello',
        version: PROTOCOL_VERSION,
        username: this.username,
        token: this.token,
        device_id: this.deviceId,
      });
    };

    socket.onmessage = event => {
      const data = typeof event.data === 'string' ? event.data : '';
      const frame = parseServerFrame(data);
      if (!frame) return;

      if (!this.welcomed) {
        if (frame.type === 'welcome') {
          this.welcomed = true;
          this.connected = true;
          this.attempt = 0;
          this.startPing();
          this.handlers.onConnected(frame.peer_presence);
          return;
        }
        if (frame.type === 'error') {
          // Auth/version failure: let the close handler back off and retry.
          return;
        }
      }
      this.handlers.onFrame(frame);
    };

    socket.onerror = () => {
      // onclose will follow and handle reconnection.
    };

    socket.onclose = () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.welcomed = false;
      this.stopPing();
      if (this.ws === socket) {
        this.ws = null;
      }
      if (wasConnected) {
        this.handlers.onDisconnected();
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    this.attempt = Math.min(this.attempt + 1, 6);
    const delaySeconds = Math.min(2 ** Math.min(this.attempt, 5), MAX_BACKOFF_SECONDS);
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => this.dial(), delaySeconds * 1000);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => this.send({type: 'ping'}), PING_INTERVAL_MS);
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

  private clearTimers(): void {
    this.stopPing();
    this.clearReconnect();
  }
}
