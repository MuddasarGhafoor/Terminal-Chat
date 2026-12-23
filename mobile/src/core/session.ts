// The TerminalChat core: the single object the UI talks to. It combines the
// roles the desktop splits between the Rust backend and src/api.ts —
// configuration, login, the encrypted store, the relay client, receipts,
// presence, and notifications — behind a small event-emitting API.
//
// Semantics mirror desktop/src-tauri/src/commands.rs and ws_client.rs exactly,
// so mobile behaves like a desktop client against the same relay and protocol.

import type {ServerFrame} from '@shared/protocol';
import {STATUS, type Message, type MessageStatus, type PeerStatus, type PresenceState} from '@shared/types';

import {loadConfig, type LoadedConfig} from './config';
import {
  aeadDecrypt,
  aeadEncrypt,
  conversationKey,
  decryptIdentity,
  deriveKey32,
  transportAad,
} from './crypto';
import {MessageStore} from './db';
import {ensureNotificationSetup, showActivityNotification} from './notifications';
import {loadNotificationsEnabled, loadOrCreateDeviceId, saveNotificationsEnabled} from './prefs';
import {RelayClient} from './relay';
import {base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes} from '../lib/encoding';
import {uuidv4} from '../lib/rand';

interface ActiveSession {
  username: string;
  peerUsername: string;
  convKey: Uint8Array;
  dbKey: Uint8Array;
  store: MessageStore;
}

interface CoreEvents {
  message: Message;
  status: {ids: string[]; status: MessageStatus};
  connection: boolean;
  peerPresence: {state: PresenceState; lastSeen: number | null};
}

type Listener<K extends keyof CoreEvents> = (payload: CoreEvents[K]) => void;

export interface Bootstrap {
  configured: boolean;
  configError: string | null;
  localUsername: string | null;
  peerUsername: string | null;
}

/** Thrown for a failed login (wrong password or unusable identity). */
export class AuthError extends Error {
  constructor() {
    super('Authentication failed.');
    this.name = 'AuthError';
  }
}

class TerminalChatCore {
  private configResult = loadConfig();
  private relay: RelayClient | null = null;
  private session: ActiveSession | null = null;

  private localPresence: PresenceState = 'TERMINAL_OPEN';
  private peerPresence: PresenceState = 'OFFLINE';
  private peerLastSeen: number | null = null;
  private connected = false;
  private notificationsEnabled = true;

  private readonly listeners: {[K in keyof CoreEvents]: Set<Listener<K>>} = {
    message: new Set(),
    status: new Set(),
    connection: new Set(),
    peerPresence: new Set(),
  };

  // --- lifecycle ----------------------------------------------------------

  /** Load prefs, set up notifications, and start the relay (presence pre-login). */
  async init(): Promise<void> {
    this.notificationsEnabled = await loadNotificationsEnabled();
    await ensureNotificationSetup();

    const deviceId = await loadOrCreateDeviceId();

    const loaded = this.configResult.loaded;
    if (loaded) {
      this.relay = new RelayClient(
        {
          url: loaded.config.relayUrl,
          username: loaded.config.localUsername,
          token: loaded.config.relayToken,
          deviceId,
        },
        {
          onConnected: peerPresence => this.handleConnected(peerPresence),
          onDisconnected: () => this.handleDisconnected(),
          onFrame: frame => this.handleFrame(frame),
        },
      );
      this.relay.start();
    }
  }

  bootstrap(): Bootstrap {
    const loaded = this.configResult.loaded;
    return {
      configured: loaded !== null,
      configError: this.configResult.error,
      localUsername: loaded?.localUser.username ?? null,
      peerUsername: loaded?.peerUser.username ?? null,
    };
  }

  // --- events -------------------------------------------------------------

  on<K extends keyof CoreEvents>(event: K, listener: Listener<K>): () => void {
    this.listeners[event].add(listener);
    return () => this.listeners[event].delete(listener);
  }

  private emit<K extends keyof CoreEvents>(event: K, payload: CoreEvents[K]): void {
    for (const listener of this.listeners[event]) {
      listener(payload);
    }
  }

  // --- auth ---------------------------------------------------------------

  private requireConfig(): LoadedConfig {
    if (!this.configResult.loaded) {
      throw new AuthError();
    }
    return this.configResult.loaded;
  }

  private requireSession(): ActiveSession {
    if (!this.session) {
      throw new Error('no active session');
    }
    return this.session;
  }

  /** Authenticate and open the encrypted store. Throws AuthError on failure. */
  async login(username: string, password: string): Promise<void> {
    const loaded = this.requireConfig();
    if (username.trim() !== loaded.localUser.username) {
      throw new AuthError();
    }

    let secret: Uint8Array;
    let convKey: Uint8Array;
    let dbKey: Uint8Array;
    try {
      secret = await decryptIdentity(loaded.identity, password);
      convKey = conversationKey(
        secret,
        loaded.peerUser.x25519Public,
        loaded.localUser.username,
        loaded.peerUser.username,
      );
      dbKey = await deriveKey32(password, base64ToBytes(loaded.identity.dbSalt));
    } catch {
      throw new AuthError();
    }

    const store = await MessageStore.open({
      dbKey,
      localUsername: loaded.localUser.username,
      peerUsername: loaded.peerUser.username,
      localPublic: loaded.localUser.x25519Public,
      peerPublic: loaded.peerUser.x25519Public,
    });

    this.session = {
      username: loaded.localUser.username,
      peerUsername: loaded.peerUser.username,
      convKey,
      dbKey,
      store,
    };

    // If the relay is already connected, announce readiness and flush anything
    // that was queued while offline / unauthenticated.
    if (this.relay && this.connected) {
      this.relay.send({type: 'ready'});
      await this.flushPending();
    }
  }

  isAuthenticated(): boolean {
    return this.session !== null;
  }

  // --- messaging ----------------------------------------------------------

  async listMessages(): Promise<Message[]> {
    return this.requireSession().store.listMessages();
  }

  /** Store-first send (survives crashes), then encrypt + hand to the relay. */
  async sendMessage(content: string): Promise<Message> {
    const session = this.requireSession();
    const id = uuidv4();
    const createdAt = Date.now();

    await session.store.insertMessage({
      id,
      sender: session.username,
      recipient: session.peerUsername,
      content,
      createdAt,
      status: STATUS.PENDING,
      readAcked: true,
    });
    this.sendEnvelope(session, id, content, createdAt);

    return {id, direction: 'out', content, timestamp: createdAt, status: STATUS.PENDING};
  }

  private sendEnvelope(session: ActiveSession, id: string, content: string, createdAt: number): void {
    if (!this.relay) return;
    const aad = transportAad(session.username, session.peerUsername, id, createdAt);
    const {nonce, ciphertext} = aeadEncrypt(session.convKey, utf8ToBytes(content), aad);
    this.relay.send({
      type: 'send',
      to: session.peerUsername,
      envelope: {
        id,
        nonce: bytesToBase64(nonce),
        ciphertext: bytesToBase64(ciphertext),
        sent_at: createdAt,
      },
    });
  }

  private async flushPending(): Promise<void> {
    if (!this.session) return;
    const pending = await this.session.store.pendingOutgoing();
    for (const item of pending) {
      this.sendEnvelope(this.session, item.id, item.content, item.createdAt);
    }
  }

  /** Send read receipts for every stored incoming message that has none yet. */
  async markRead(): Promise<void> {
    const session = this.requireSession();
    const ids = await session.store.unackedIncomingIds();
    if (ids.length === 0) return;
    this.relay?.send({type: 'read_ack', to: session.peerUsername, ids});
    await session.store.markReadAcked(ids);
  }

  // --- presence -----------------------------------------------------------

  setPresence(state: PresenceState): void {
    this.localPresence = state;
    this.relay?.send({type: 'presence', state});
  }

  getPeerStatus(): PeerStatus {
    const state = this.connected ? this.peerPresence : 'OFFLINE';
    return {state, lastSeen: this.peerLastSeen, connected: this.connected};
  }

  // --- delete + notification toggle --------------------------------------

  /** Delete local history. Re-confirms the password (never touches the peer). */
  async deleteChat(password: string): Promise<void> {
    const loaded = this.requireConfig();
    const session = this.requireSession();
    try {
      await decryptIdentity(loaded.identity, password);
    } catch {
      throw new AuthError();
    }
    await session.store.deleteAllMessages();
  }

  getNotificationsEnabled(): boolean {
    return this.notificationsEnabled;
  }

  async setNotificationsEnabled(enabled: boolean): Promise<void> {
    this.notificationsEnabled = enabled;
    await saveNotificationsEnabled(enabled);
  }

  // --- relay handlers -----------------------------------------------------

  private handleConnected(peerPresence: PresenceState): void {
    this.connected = true;
    this.peerPresence = peerPresence;
    this.emit('connection', true);
    this.emit('peerPresence', {state: peerPresence, lastSeen: this.peerLastSeen});

    this.relay?.send({type: 'presence', state: this.localPresence});
    if (this.session) {
      this.relay?.send({type: 'ready'});
      void this.flushPending();
    }
  }

  private handleDisconnected(): void {
    this.connected = false;
    this.peerPresence = 'OFFLINE';
    this.emit('connection', false);
    this.emit('peerPresence', {state: 'OFFLINE', lastSeen: this.peerLastSeen});
  }

  private handleFrame(frame: ServerFrame): void {
    switch (frame.type) {
      case 'receipt':
        void this.applyStatus([frame.id], STATUS.SENT);
        break;
      case 'delivered':
        void this.applyStatus(frame.ids, STATUS.DELIVERED);
        break;
      case 'read':
        void this.applyStatus(frame.ids, STATUS.READ);
        break;
      case 'message':
        void this.handleIncomingMessage(frame.from, frame.envelope);
        break;
      case 'peer_presence':
        this.peerPresence = frame.state;
        if (frame.state === 'OFFLINE') {
          this.peerLastSeen = Date.now();
        }
        this.emit('peerPresence', {state: frame.state, lastSeen: this.peerLastSeen});
        break;
      case 'notify':
        if (this.localPresence !== 'CHAT_ACTIVE' && this.notificationsEnabled) {
          void showActivityNotification();
        }
        break;
      case 'welcome':
      case 'error':
      case 'pong':
        break;
    }
  }

  private async applyStatus(ids: string[], status: MessageStatus): Promise<void> {
    if (!this.session) return;
    const changed = await this.session.store.upgradeStatus(ids, status);
    if (changed.length > 0) {
      this.emit('status', {ids: changed, status});
    }
  }

  // Two shapes arrive here:
  //   * from === peer — a genuine incoming message from the other person.
  //   * from === me   — an echo of a message I sent from ANOTHER of my own
  //     devices (phone + desktop signed in as the same user). Every device
  //     shares one keypair, so this device can decrypt it; it is stored as an
  //     OUTGOING message so both devices show the same history.
  private async handleIncomingMessage(
    from: string,
    envelope: {id: string; nonce: string; ciphertext: string; sent_at: number},
  ): Promise<void> {
    const session = this.session;
    if (!session) return; // not authenticated: relay keeps it queued for later

    // The recipient in the transport AAD is always the participant that is not
    // the sender; that is what makes a self-echo decrypt correctly.
    const isEcho = from === session.username;
    const recipient = isEcho ? session.peerUsername : session.username;
    if (!isEcho && from !== session.peerUsername) return;

    // Content-free notification for genuine incoming messages only (never for
    // an echo of something I typed myself), and only when not in the chat.
    if (!isEcho && this.localPresence !== 'CHAT_ACTIVE' && this.notificationsEnabled) {
      void showActivityNotification();
    }

    let content: string;
    try {
      const nonce = base64ToBytes(envelope.nonce);
      const ciphertext = base64ToBytes(envelope.ciphertext);
      const aad = transportAad(from, recipient, envelope.id, envelope.sent_at);
      content = bytesToUtf8(aeadDecrypt(session.convKey, nonce, ciphertext, aad));
    } catch {
      // Undecryptable => tampering/corruption. Purge a genuine incoming
      // message from the relay; an echo was never queued for us.
      if (!isEcho) this.relay?.send({type: 'stored', ids: [envelope.id]});
      return;
    }

    const inChat = this.localPresence === 'CHAT_ACTIVE';
    // An echo is already accepted+delivered by the relay, so it is at least
    // "sent"; its ticks are then upgraded by the Delivered/Read receipts the
    // relay broadcasts to all of the sender's devices.
    const status = isEcho ? STATUS.SENT : STATUS.PENDING;
    try {
      const isNew = await session.store.insertMessage({
        id: envelope.id,
        sender: from,
        recipient,
        content,
        createdAt: envelope.sent_at,
        status,
        readAcked: isEcho || inChat,
      });
      // Confirm storage for BOTH genuine messages and echoes: the relay holds
      // each message until every device (including your other ones) has stored
      // it. Only a genuine incoming message gets a read receipt.
      this.relay?.send({type: 'stored', ids: [envelope.id]});
      if (!isEcho && inChat) {
        this.relay?.send({type: 'read_ack', to: from, ids: [envelope.id]});
      }
      if (isNew) {
        this.emit('message', {
          id: envelope.id,
          direction: isEcho ? 'out' : 'in',
          content,
          timestamp: envelope.sent_at,
          status,
        });
      }
    } catch {
      // Storage failed: do NOT ack; the relay will redeliver later.
    }
  }
}

/** The single shared core instance used throughout the app. */
export const core = new TerminalChatCore();
