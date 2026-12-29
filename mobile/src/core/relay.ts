// Long-lived WebSocket client connecting the mobile app to the relay.
//
// Mirrors desktop/src-tauri/src/ws_client.rs: it runs from app start (so
// presence works before login), reconnects automatically with exponential
// backoff, and a network failure never surfaces as worse than "peer offline".
// What the frames mean is decided in exchange.ts; this class owns only the
// socket lifecycle and frame (de)serialization.
//
// Read receipts have no answer of their own. The relay handles frames in order, so the
// answer to a later ping proves that it has them (see `ReceiptTracker`).

import {
  PROTOCOL_VERSION,
  SIGNAL_PREFIX,
  TYPING_ID,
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
/** After waking up, the relay has this long to answer. */
const PROBE_MS = 5000;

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
  /** The relay has the read receipts for these messages. */
  onReadAcked(ids: string[]): void;
  /** Every half minute while connected. */
  onPing(): void;
}

/**
 * Finds out which read receipts the relay has. One written to a connection that is
 * already dead (a phone that has just woken up) is lost without an error, so only the
 * answer to a ping sent after it counts. Lives as long as a connection.
 */
export class ReceiptTracker {
  private pings = 0;
  private pongs = 0;
  /** The ping whose answer confirms them, and the ids of the messages. */
  private sent: Array<[ping: number, ids: string[]]> = [];

  sending(frame: ClientFrame): void {
    if (frame.type === 'ping') this.pings++;
    else if (frame.type === 'read_ack' && !frame.ids.some(id => id === TYPING_ID || id.startsWith(SIGNAL_PREFIX))) {
      this.sent.push([this.pings + 1, frame.ids]);
    }
  }

  /** A ping was answered. Returns the messages whose receipts have arrived. */
  answered(): string[] {
    this.pongs++;
    const arrived = this.sent.filter(([ping]) => ping <= this.pongs);
    this.sent = this.sent.slice(arrived.length);
    return arrived.flatMap(([, ids]) => ids);
  }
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
  private receipts = new ReceiptTracker();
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

  /** Close the connection for good. */
  stop(): void {
    this.stopped = true;
    this.clearReconnect();
    if (this.ws) this.drop(this.ws);
  }

  /**
   * Connect at once instead of waiting for the next attempt. A connection that was
   * there is tested: while the phone slept it may have died without a word.
   */
  retryNow(): void {
    if (this.stopped) return;
    if (this.ws) {
      if (this.connected && !this.awaitingReply) this.probe(this.ws);
      return;
    }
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
      this.receipts.sending(frame);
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
    this.receipts = new ReceiptTracker();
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

      if (this.connected && frame.type === 'pong') {
        const ids = this.receipts.answered();
        if (ids.length) this.handlers.onReadAcked(ids);
      } else if (this.connected) {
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

  private probe(socket: WebSocket): void {
    this.awaitingReply = true;
    this.send({type: 'ping'});
    setTimeout(() => {
      if (this.awaitingReply) this.drop(socket);
    }, PROBE_MS);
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
      this.handlers.onPing();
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
