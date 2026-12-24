// The TerminalChat core: the single object the UI talks to. It combines the
// roles the desktop splits between the Rust backend and src/api.ts -
// configuration, login, the encrypted store, the relay client, receipts,
// presence, and notifications - behind a small event-emitting API.
//
// Semantics mirror desktop/src-tauri/src/commands.rs and ws_client.rs exactly,
// so mobile behaves like a desktop client against the same relay and protocol.

import {
  encodeDelete,
  encodeEdit,
  encodePin,
  encodeReaction,
  isControl,
  isReaction,
  parseChange,
  parseMessageContent,
} from '@shared/messageText';
import {MAX_HEADER_CHARS, MAX_MESSAGE_CHARS, TYPING_ID, type ServerFrame} from '@shared/protocol';
import {STATUS, type Message, type MessageStatus, type PeerStatus, type PresenceState} from '@shared/types';

import {passwordFailed, passwordSucceeded, secondsToWait} from './attempts';
import {loadConfig, type IdentityFile, type LoadedConfig} from './config';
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
import {randomBytes, uuidv4} from '../lib/rand';

interface ActiveSession {
  username: string;
  peerUsername: string;
  convKey: Uint8Array;
  store: MessageStore;
  /** The private key, sealed with the current password. */
  identity: IdentityFile;
}

/** The same as on the desktop (provision/src/lib.rs). */
const MIN_PASSWORD_CHARS = 10;

interface CoreEvents {
  message: Message;
  /** A stored message was edited, deleted, reacted to or pinned. */
  updated: Message;
  status: {ids: string[]; status: MessageStatus};
  connection: boolean;
  peerPresence: {state: PresenceState; lastSeen: number | null};
  /** The other person is typing right now. */
  typing: null;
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

/** Something that cannot be done; the text is meant for the user. */
export class MessageError extends Error {}

/** What to tell the user about a failure. */
export function errorText(err: unknown): string {
  return err instanceof AuthError || err instanceof MessageError ? err.message : 'Something went wrong.';
}

class TerminalChatCore {
  private configResult = loadConfig();
  private relay: RelayClient | null = null;
  private session: ActiveSession | null = null;

  private localPresence: PresenceState = 'TERMINAL_OPEN';
  private peerPresence: PresenceState = 'OFFLINE';
  private peerLastSeen: number | null = null;
  private connected = false;
  /** The run of the relay we are connected to (older relays send none). */
  private relayId: string | null = null;
  /** The app is on screen; without it nobody is reading. */
  private foreground = true;
  /** Incoming messages are stored one after the other, in order. */
  private incoming: Promise<void> = Promise.resolve();
  private notificationsEnabled = true;
  /** The chat has been on screen since the login. */
  private opened = false;

  private readonly listeners: {[K in keyof CoreEvents]: Set<Listener<K>>} = {
    message: new Set(),
    updated: new Set(),
    status: new Set(),
    connection: new Set(),
    peerPresence: new Set(),
    typing: new Set(),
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
          onConnected: (peerPresence, relayId) => this.handleConnected(peerPresence, relayId),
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

  /** Seconds until the next password can be tried. */
  loginWait(): Promise<number> {
    return secondsToWait();
  }

  /**
   * Check the password by opening the private key with it. Wrong ones cost time,
   * more and more of it.
   */
  private async checkPassword(identity: IdentityFile, password: string): Promise<Uint8Array> {
    const wait = await secondsToWait();
    if (wait > 0) {
      const left = wait < 60 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`;
      throw new MessageError(`Too many attempts. Try again in ${left}.`);
    }
    let secret: Uint8Array;
    try {
      secret = await decryptIdentity(identity, password);
    } catch {
      await passwordFailed();
      throw new AuthError();
    }
    await passwordSucceeded();
    return secret;
  }

  /**
   * Authenticate and open the encrypted store. Throws AuthError when the
   * password is wrong. Returns the first message that came in since the chat was
   * last open.
   */
  async login(password: string): Promise<{firstUnreadId: string | null}> {
    if (this.session) {
      await this.checkPassword(this.session.identity, password);
    } else {
      this.session = await this.openSession(password);
    }
    const unread = await this.session.store.unackedIncomingIds();
    return {firstUnreadId: unread[0] ?? null};
  }

  private async openSession(password: string): Promise<ActiveSession> {
    const loaded = this.requireConfig();
    const store = await MessageStore.open({
      localUsername: loaded.localUser.username,
      peerUsername: loaded.peerUser.username,
      localPublic: loaded.localUser.x25519Public,
      peerPublic: loaded.peerUser.x25519Public,
    });
    try {
      // After a password change the bundled identity no longer counts. One that
      // is left over from another account is ignored.
      const changed = await store.changedIdentity();
      const identity =
        changed?.x25519Public === loaded.identity.x25519Public ? changed : loaded.identity;
      const secret = await this.checkPassword(identity, password);
      store.unlock(await deriveKey32(password, base64ToBytes(identity.dbSalt)));
      return {
        username: loaded.localUser.username,
        peerUsername: loaded.peerUser.username,
        convKey: conversationKey(
          secret,
          loaded.peerUser.x25519Public,
          loaded.localUser.username,
          loaded.peerUser.username,
        ),
        store,
        identity,
      };
    } catch (err) {
      store.close();
      throw err;
    }
  }

  /**
   * The chat is on screen and listens for messages. The first time, tell the
   * relay that this device can store them, and send what is waiting.
   */
  async chatOpened(): Promise<void> {
    if (this.opened) return;
    this.opened = true;
    await this.goReady();
  }

  /** Change the password of this phone. */
  async changePassword(current: string, next: string): Promise<void> {
    const session = this.requireSession();
    if (Array.from(next).length < MIN_PASSWORD_CHARS) {
      throw new MessageError(`The new password needs at least ${MIN_PASSWORD_CHARS} characters.`);
    }
    const secret = await this.checkPassword(session.identity, current);
    const [keySalt, dbSalt] = [randomBytes(16), randomBytes(16)];
    const {username, x25519Public} = session.identity;
    const sealed = aeadEncrypt(await deriveKey32(next, keySalt), secret, utf8ToBytes(username));
    const dbKey = await deriveKey32(next, dbSalt);
    const identity: IdentityFile = {
      username,
      x25519Public,
      keySalt: bytesToBase64(keySalt),
      dbSalt: bytesToBase64(dbSalt),
      encryptedPrivateKey: {
        nonce: bytesToBase64(sealed.nonce),
        ciphertext: bytesToBase64(sealed.ciphertext),
      },
    };
    // No message may come in while everything is sealed again.
    const change = this.incoming.then(() => session.store.changeKey(dbKey, identity));
    this.incoming = change.catch(() => undefined);
    await change;
    session.identity = identity;
  }

  // --- messaging ----------------------------------------------------------

  async listMessages(): Promise<Message[]> {
    return this.requireSession().store.listMessages();
  }

  /** Check text from the composer (it may carry a reply header). */
  private checkedContent(content: string): string {
    const text = content.trimEnd();
    const {body} = parseMessageContent(text);
    if (!body.trim() || isControl(text)) {
      throw new MessageError('The message cannot be sent.');
    }
    if (Array.from(body).length > MAX_MESSAGE_CHARS || text.length - body.length > MAX_HEADER_CHARS) {
      throw new MessageError(`The message is longer than ${MAX_MESSAGE_CHARS} characters.`);
    }
    return text;
  }

  /** Store first (survives crashes), then encrypt + hand to the relay. */
  private async storeAndSend(session: ActiveSession, content: string): Promise<string> {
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
      needsSend: true,
    });
    this.sendEnvelope(session, id, content, createdAt);
    return id;
  }

  private async storedMessage(session: ActiveSession, id: string): Promise<Message> {
    const message = await session.store.getMessage(id);
    if (!message) throw new MessageError('The message is no longer here.');
    return message;
  }

  async sendMessage(content: string): Promise<Message> {
    const session = this.requireSession();
    const id = await this.storeAndSend(session, this.checkedContent(content));
    return this.storedMessage(session, id);
  }

  /** Change the text of one of your own messages, for both people. */
  async editMessage(id: string, content: string): Promise<Message> {
    const session = this.requireSession();
    const text = this.checkedContent(content);
    const current = await this.storedMessage(session, id);
    if (current.direction !== 'out' || current.deleted) {
      throw new MessageError('Only your own messages can be edited.');
    }
    if (current.content !== text) {
      await this.storeAndSend(session, encodeEdit(id, text));
    }
    return this.storedMessage(session, id);
  }

  /**
   * Delete one message: for both people (own messages only), or just here.
   * Returns what is left to show, or null.
   */
  async deleteMessage(id: string, forEveryone: boolean): Promise<Message | null> {
    const session = this.requireSession();
    if (!forEveryone) {
      await session.store.deleteHere(id);
      return null;
    }
    if ((await this.storedMessage(session, id)).direction !== 'out') {
      throw new MessageError('Only your own messages can be deleted for everyone.');
    }
    await this.storeAndSend(session, encodeDelete(id));
    return this.storedMessage(session, id);
  }

  /** React to a message, or take the reaction back with an empty one. */
  async setReaction(id: string, emoji: string): Promise<Message> {
    const session = this.requireSession();
    if (!isReaction(emoji)) throw new MessageError('This reaction cannot be sent.');
    const current = await this.storedMessage(session, id);
    if (!current.deleted && (current.myReaction ?? '') !== emoji) {
      await this.storeAndSend(session, encodeReaction(id, emoji));
    }
    return this.storedMessage(session, id);
  }

  /** Pin a message for both people, or unpin it. */
  async setPinned(id: string, pinned: boolean): Promise<Message> {
    const session = this.requireSession();
    const current = await this.storedMessage(session, id);
    if (!current.deleted && current.pinned !== pinned) {
      await this.storeAndSend(session, encodePin(id, pinned));
    }
    return this.storedMessage(session, id);
  }

  /** Star a message on this phone only. */
  async setStarred(id: string, starred: boolean): Promise<Message> {
    const session = this.requireSession();
    await session.store.setStarred(id, starred);
    return this.storedMessage(session, id);
  }

  async listPinned(): Promise<Message[]> {
    return this.requireSession().store.listPinned();
  }

  /** Let the other person see that you are typing, while they have the chat open. */
  sendTyping(): void {
    if (!this.session || !this.connected || this.peerPresence !== 'CHAT_ACTIVE') return;
    this.relay?.send({type: 'read_ack', to: this.session.peerUsername, ids: [TYPING_ID]});
  }

  private sendEnvelope(session: ActiveSession, id: string, content: string, createdAt: number): void {
    if (!this.connected) return; // sent from the store after reconnecting
    const aad = transportAad(session.username, session.peerUsername, id, createdAt);
    const {nonce, ciphertext} = aeadEncrypt(session.convKey, utf8ToBytes(content), aad);
    this.relay?.send({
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

  /**
   * Tell the relay this device can store messages, and hand it everything that
   * is waiting. Called after the login and after every reconnect; does nothing
   * until both a session and a connection exist.
   */
  private async goReady(): Promise<void> {
    const session = this.session;
    if (!session || !this.connected) return;
    this.relay?.send({type: 'ready'});
    // The relay keeps its queue in RAM. After it restarts, everything unread is
    // sent once more. An older relay sends no id, so every connection may be a
    // new run.
    const relayId = this.relayId;
    if (relayId === null || (await session.store.getSetting('relay_id')) !== relayId) {
      await session.store.resendUnread();
      await session.store.setSetting('relay_id', relayId ?? '');
    }
    for (const item of await session.store.unsent()) {
      this.sendEnvelope(session, item.id, item.content, item.createdAt);
    }
    await this.markRead();
  }

  /** The chat is open on a screen that is in use, so new messages are read. */
  private isReading(): boolean {
    return this.foreground && this.localPresence === 'CHAT_ACTIVE';
  }

  /**
   * Send read receipts for every stored incoming message that has none yet.
   * Nothing is marked while the person is away or the relay is unreachable;
   * this runs again when either changes.
   */
  private async markRead(): Promise<void> {
    const session = this.session;
    if (!session || !this.connected || !this.isReading()) return;
    const ids = await session.store.unackedIncomingIds();
    // The relay ignores receipts with more than 4096 ids.
    for (let i = 0; i < ids.length; i += 1000) {
      const chunk = ids.slice(i, i + 1000);
      if (!this.relay?.send({type: 'read_ack', to: session.peerUsername, ids: chunk})) return;
      await session.store.markReadAcked(chunk);
    }
  }

  private notifyIfAway(): void {
    if (!this.isReading() && this.notificationsEnabled) {
      void showActivityNotification();
    }
  }

  // --- presence -----------------------------------------------------------

  setPresence(state: PresenceState): void {
    this.localPresence = state;
    this.relay?.send({type: 'presence', state});
    // Opening the chat reads what arrived meanwhile.
    void this.markRead();
  }

  /** The app came to the front or left it. */
  setForeground(foreground: boolean): void {
    this.foreground = foreground;
    if (!foreground) return;
    this.relay?.retryNow();
    void this.markRead();
  }

  getPeerStatus(): PeerStatus {
    const state = this.connected ? this.peerPresence : 'OFFLINE';
    return {state, lastSeen: this.peerLastSeen, connected: this.connected};
  }

  // --- delete + notification toggle --------------------------------------

  /** Delete local history. Re-confirms the password (never touches the peer). */
  async deleteChat(password: string): Promise<void> {
    const session = this.requireSession();
    await this.checkPassword(session.identity, password);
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

  private handleConnected(peerPresence: PresenceState, relayId: string | null): void {
    this.connected = true;
    this.relayId = relayId;
    this.peerPresence = peerPresence;
    this.emit('connection', true);
    this.emit('peerPresence', {state: peerPresence, lastSeen: this.peerLastSeen});

    this.relay?.send({type: 'presence', state: this.localPresence});
    void this.goReady();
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
        void this.session?.store.markSent(frame.id);
        void this.applyStatus([frame.id], STATUS.SENT);
        break;
      case 'delivered':
        void this.applyStatus(frame.ids, STATUS.DELIVERED);
        break;
      case 'read':
        if (frame.ids.length === 1 && frame.ids[0] === TYPING_ID) this.emit('typing', null);
        else void this.applyStatus(frame.ids, STATUS.READ);
        break;
      case 'message':
        this.incoming = this.incoming.then(() => this.handleIncomingMessage(frame.from, frame.envelope));
        break;
      case 'peer_presence':
        this.peerPresence = frame.state;
        if (frame.state === 'OFFLINE') {
          this.peerLastSeen = Date.now();
        }
        this.emit('peerPresence', {state: frame.state, lastSeen: this.peerLastSeen});
        break;
      case 'notify':
        this.notifyIfAway();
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
  //   * from === peer - a genuine incoming message from the other person.
  //   * from === me   - an echo of a message I sent from ANOTHER of my own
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

    // Changes are not something to read: they count as read as soon as they are
    // stored, which also tells the sender they have arrived.
    const change = parseChange(content);
    const control = isControl(content);
    const readNow = !isEcho && (control || this.isReading());
    try {
      const isNew = await session.store.insertMessage({
        id: envelope.id,
        sender: from,
        recipient,
        content,
        createdAt: envelope.sent_at,
        // An echo is already accepted by the relay, so it is at least "sent";
        // its ticks are then upgraded by the Delivered/Read receipts the relay
        // broadcasts to all of the sender's devices.
        status: isEcho ? STATUS.SENT : STATUS.PENDING,
        readAcked: isEcho || readNow,
        needsSend: false,
      });
      // Confirm storage for BOTH genuine messages and echoes: the relay holds
      // each message until every device (including your other ones) has stored
      // it. Only a genuine incoming message gets a read receipt. One that was
      // read before is here again because its receipt got lost.
      this.relay?.send({type: 'stored', ids: [envelope.id]});
      if (readNow || (!isEcho && (await session.store.isReadAcked(envelope.id)))) {
        this.relay?.send({type: 'read_ack', to: from, ids: [envelope.id]});
      }
      if (!isNew) return;
      if (!isEcho && !control) this.notifyIfAway();
      const shown = await session.store.getMessage(change?.targetId ?? envelope.id);
      if (shown) this.emit(control ? 'updated' : 'message', shown);
    } catch {
      // Storage failed: do NOT ack; the relay will redeliver later.
    }
  }
}

/** The single shared core instance used throughout the app. */
export const core = new TerminalChatCore();
