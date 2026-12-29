// Everything between this phone and the relay: messages in both directions, ticks,
// presence, the keys that change, and the signals for direct connections.
//
// A port of desktop/src-tauri/src/ws_client.rs, and it has to behave the same.
//
// Outgoing messages stay marked "needs sending" in the database until the relay accepts
// them. The relay keeps its queue in RAM, so after it restarts everything unread is sent
// once more; the other app ignores what it has. A relay that is full refuses messages.
// They stay "needs sending" too, and the oldest one is offered again with every ping
// until there is room.

import {isControl} from '@shared/messageText';
import {SIGNAL_PREFIX, TYPING_ID, type ClientFrame, type Envelope, type ServerFrame} from '@shared/protocol';
import {STATUS, type Message, type MessageStatus, type PeerStatus, type PresenceState} from '@shared/types';

import {encodeAgain, encodeAskAgain, encodeKey, isService, parseControl, type Announcement} from './control';
import {openBlob, sealBlob, signalAad, transportAad} from './crypto';
import type {Outgoing} from './db';
import {MessageError} from './errors';
import * as keys from './keys';
import {notifyNewMessage} from './notifications';
import {RelayClient} from './relay';
import {emit, state, type Session} from './state';
import {base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes} from '../lib/encoding';
import {uuidv4} from '../lib/rand';

/** Every half hour, see whether it is time for a new key. */
const KEY_CHECK_PINGS = 60;
const LAST_SEEN = 'peer_last_seen';

let relay: RelayClient | null = null;
let connected = false;
/** The run of the relay we are connected to (older relays send none). */
let relayId: string | null = null;
let localPresence: PresenceState = 'TERMINAL_OPEN';
let peerPresence: PresenceState = 'OFFLINE';
/** The app is on screen; without it nobody is reading. */
let foreground = true;
/** The relay has no room; the id of the message that was offered last. */
let relayFull: {offered: string | null} | null = null;
let pings = 0;
/** Called with every ping, for what has to be done now and then. */
let regularly: () => void = () => {};

export const isConnected = () => connected;

export function connect(onRegularly: () => void): void {
  const account = state.account;
  if (!account) return;
  regularly = onRegularly;
  relay?.stop();
  relay = new RelayClient(
    {
      url: account.config.relayUrl,
      username: account.config.localUsername,
      token: account.config.relayToken,
      deviceId: state.deviceId,
    },
    {
      onConnected: (presence, id) => {
        connected = true;
        relayId = id;
        peerPresence = presence;
        emit('connection', {connected});
        emitPresence();
        send({type: 'presence', state: localPresence});
        goReady();
      },
      onDisconnected: () => {
        connected = false;
        peerPresence = 'OFFLINE';
        // Without a connection that is the reason for waiting, not a full relay.
        if (relayFull) emit('waiting', 0);
        relayFull = null;
        emit('connection', {connected});
        emitPresence();
      },
      onFrame: handleFrame,
      onReadAcked: ids => state.session?.store.markReadAcked(ids),
      onPing: () => {
        if (relayFull) offerWaiting();
        if (++pings % KEY_CHECK_PINGS === 0 && state.session) renewKeys(state.session);
        regularly();
      },
    },
  );
  relay.start();
}

const send = (frame: ClientFrame): boolean => relay?.send(frame) ?? false;

/** The phone woke up, or the network came back. */
export const retryNow = () => relay?.retryNow();

// --- presence --------------------------------------------------------------------

const lastSeen = () => Number(state.session?.store.getSetting(LAST_SEEN)) || null;
const emitPresence = () => emit('peerPresence', {state: peerPresence, lastSeen: lastSeen()});

export const peerStatus = (): PeerStatus => ({
  state: connected ? peerPresence : 'OFFLINE',
  lastSeen: lastSeen(),
  connected,
});

export function setPresence(presence: PresenceState): void {
  localPresence = presence;
  send({type: 'presence', state: presence});
  // Opening the chat reads what arrived meanwhile.
  sendReadReceipts();
}

/** The app came to the front or left it. */
export function setForeground(on: boolean): void {
  foreground = on;
  if (!on) return;
  retryNow();
  sendReadReceipts();
}

/** The chat is open on a screen that is in use, so new messages are read. */
const isReading = () => foreground && localPresence === 'CHAT_ACTIVE';

/** Only while the other person has the chat open, so it costs next to nothing. */
export function sendTyping({peerUsername}: Session): void {
  if (peerPresence === 'CHAT_ACTIVE') send({type: 'read_ack', to: peerUsername, ids: [TYPING_ID]});
}

/** Announce a new message, without its text, unless the person is reading the chat. */
function announce(): void {
  if (!isReading() && state.options.notifications) void notifyNewMessage();
}

// --- sending -----------------------------------------------------------------------

/**
 * Store an outgoing message (or a change to one) and hand it to the relay. Storing comes
 * first, so it survives a crash or a lost connection. `then` completes the stored message
 * before it goes out.
 */
export function storeAndSend(session: Session, content: string, id = uuidv4(), then?: () => void): string {
  const createdAt = Date.now();
  session.store.transaction(() => {
    session.store.insertMessage({
      id,
      sender: session.username,
      recipient: session.peerUsername,
      content,
      createdAt,
      status: STATUS.PENDING,
      readAcked: true,
      needsSend: true,
    });
    then?.();
  });
  sendEnvelope(session, {id, content, createdAt});
  return id;
}

/** Seal one message for the devices of both people and hand it to the relay. */
function sendEnvelope({store, convKey, username, peerUsername}: Session, {id, content, createdAt}: Outgoing): void {
  if (!connected) return; // sent from the store after reconnecting
  const aad = transportAad(username, peerUsername, id, createdAt);
  const text = utf8ToBytes(content);
  // A key is public anyway, and for devices whose keys are not known yet.
  const sealed =
    parseControl(content)?.kind === 'key'
      ? keys.sealStatic(convKey, text, aad)
      : keys.seal(store, convKey, peerUsername, text, aad);
  send({type: 'send', to: peerUsername, envelope: {id, ...sealed, sent_at: createdAt}});
}

/**
 * Tell the relay this device can store messages, and hand it everything that is
 * waiting. Called after login and after every reconnect; does nothing until both a
 * session and a connection exist.
 */
export function goReady(): void {
  const session = state.session;
  if (!session?.opened || !connected) return;
  const {store} = session;
  send({type: 'ready'});
  renewKeys(session);
  // An older relay sends no id, so every connection may be a new run.
  if (relayId === null || store.getSetting('relay_id') !== relayId) {
    store.resendUnread();
    store.setSetting('relay_id', relayId ?? '');
  }
  for (const message of store.unsent()) sendEnvelope(session, message);
  sendReadReceipts();
}

/**
 * Send read receipts for everything on screen that has none yet. They count as sent once
 * the relay has answered the ping behind them. Nothing happens while the person is away
 * or the relay is unreachable; this runs again when either changes.
 */
function sendReadReceipts(): void {
  const session = state.session;
  if (!session || !connected || !isReading()) return;
  const ids = session.store.unackedIncomingIds();
  if (!ids.length) return;
  // The relay ignores receipts with more than 4096 ids.
  for (let i = 0; i < ids.length; i += 1000) {
    send({type: 'read_ack', to: session.peerUsername, ids: ids.slice(i, i + 1000)});
  }
  send({type: 'ping'});
}

// --- a relay without room -------------------------------------------------------------

export const waitingCount = () => (relayFull && state.session ? state.session.store.unsentCount() : 0);

/** Offer the oldest waiting message to a relay that was full. */
function offerWaiting(): void {
  const session = state.session;
  if (!session) return;
  const [oldest] = session.store.unsent(1);
  if (oldest) {
    relayFull = {offered: oldest.id};
    sendEnvelope(session, oldest);
  } else {
    relayFull = null;
    emit('waiting', 0);
  }
}

/** The relay took a message. If it was full and this is the one that was offered, there
 *  is room again, so the next one follows. */
function relayTook(id: string): void {
  if (!relayFull) return;
  const count = waitingCount();
  emit('waiting', count);
  if (!count) relayFull = null;
  else if (relayFull.offered === id) offerWaiting();
}

// --- receiving ----------------------------------------------------------------------------

function handleFrame(frame: ServerFrame): void {
  switch (frame.type) {
    case 'receipt':
      state.session?.store.markSent(frame.id);
      relayTook(frame.id);
      upgradeStatus([frame.id], STATUS.SENT);
      break;
    case 'delivered':
      upgradeStatus(frame.ids, STATUS.DELIVERED);
      break;
    case 'read':
      if (frame.ids.length === 1 && frame.ids[0] === TYPING_ID) {
        emit('typing', null);
        break;
      }
      // Signals from before the login come together with receipts.
      frame.ids.filter(id => id.startsWith(SIGNAL_PREFIX)).forEach(receiveSignal);
      upgradeStatus(
        frame.ids.filter(id => !id.startsWith(SIGNAL_PREFIX)),
        STATUS.READ,
      );
      break;
    case 'message':
      receive(frame.from, frame.envelope);
      break;
    case 'peer_presence':
      peerPresence = frame.state;
      if (frame.state === 'OFFLINE') state.session?.store.setSetting(LAST_SEEN, String(Date.now()));
      emitPresence();
      break;
    case 'notify':
      announce();
      break;
    case 'error':
      if (frame.code !== 'queue_full') break;
      relayFull ??= {offered: null};
      emit('waiting', waitingCount());
      break;
    case 'welcome':
    case 'pong':
      break;
  }
}

function upgradeStatus(ids: string[], status: MessageStatus): void {
  const changed = state.session?.store.upgradeStatus(ids, status) ?? [];
  if (changed.length) emit('status', {ids: changed, status});
}

/** What a stored message leads to. */
interface Incoming {
  /** The ids of messages that need a read receipt. */
  read: string[];
  /** What to show, when something is new. Of a change, that is the changed message. */
  shown?: Message | null;
  isNew?: boolean;
  isChange?: boolean;
}

/**
 * Decrypt, store, acknowledge and show one message of the relay.
 *
 * Two shapes arrive here:
 *   * from === peer - a genuine incoming message from the other person.
 *   * from === me   - an echo of a message I sent from ANOTHER of my own devices (phone
 *     and desktop signed in as the same user). It is stored as an OUTGOING message, so
 *     both devices show the same history.
 */
function receive(from: string, envelope: Envelope): void {
  const session = state.session;
  if (!session) return; // not logged in: the relay keeps it for later

  // The recipient in the transport AAD is always the one who is not the sender; that is
  // what makes an echo open correctly.
  const isEcho = from === session.username;
  if (!isEcho && from !== session.peerUsername) return;
  const recipient = isEcho ? session.peerUsername : session.username;
  const {id} = envelope;

  let content: string;
  try {
    const aad = transportAad(from, recipient, id, envelope.sent_at);
    const text = keys.open(session.store, session.convKey, envelope.nonce, envelope.ciphertext, aad);
    if (!text) {
      // It was not sealed for this device. Whoever wrote it still has it.
      if (!session.store.isStored(id)) storeAndSend(session, encodeAskAgain(id));
      send({type: 'stored', ids: [id]});
      return;
    }
    content = bytesToUtf8(text);
  } catch {
    // It was changed or damaged. A genuine message is removed from the relay, so it does
    // not come again forever; an echo was never queued for us.
    if (!isEcho) send({type: 'stored', ids: [id]});
    return;
  }

  let incoming: Incoming;
  try {
    // What the apps say to each other is not kept, only what it brings.
    const control = parseControl(content);
    if (isService(control)) {
      incoming = {read: []};
      if (control.kind === 'key') learnKey(session, from, control.targetId, control.key);
      else if (control.kind === 'askAgain') sendAgain(session, control.targetId);
      else incoming = store(session, isEcho, control.targetId, control.content, control.createdAt);
      if (!isEcho) incoming.read.push(id);
    } else {
      incoming = store(session, isEcho, id, content, envelope.sent_at);
    }
  } catch {
    return; // storing failed: the relay keeps it and delivers it again
  }

  // The relay holds each message until every device has stored it, so this goes out for
  // echoes too. The read receipt goes first. If the connection breaks before the relay
  // has both, it delivers the message again, and that repeats the receipt.
  if (incoming.read.length) send({type: 'read_ack', to: from, ids: incoming.read});
  send({type: 'stored', ids: [id]});
  show(session, isEcho, incoming);
}

function store(session: Session, isEcho: boolean, id: string, content: string, createdAt: number): Incoming {
  // Changes to a message are not something to read: they count as read as soon as they
  // are stored, which also tells the sender they have arrived.
  const isChange = isControl(content);
  const readNow = !isEcho && (isChange || isReading());
  const {username: me, peerUsername: peer} = session;
  const isNew = session.store.insertMessage({
    id,
    sender: isEcho ? me : peer,
    recipient: isEcho ? peer : me,
    content,
    createdAt,
    // An echo is already accepted by the relay, so it is at least "sent". Its ticks are
    // upgraded by the receipts the relay sends to all devices of the sender.
    status: isEcho ? STATUS.SENT : STATUS.PENDING,
    readAcked: isEcho || readNow,
    needsSend: false,
  });
  // A message we have read before was sent again because our receipt got lost, so repeat it.
  const acknowledge = readNow || (!isEcho && session.store.isReadAcked(id));
  const shown = session.store.getMessage(parseControl(content)?.targetId ?? id);
  return {read: acknowledge ? [id] : [], shown, isNew, isChange};
}

function show(session: Session, isEcho: boolean, {shown, isNew, isChange}: Incoming): void {
  if (!isNew) return;
  if (!isEcho && !isChange) announce();
  if (!shown) return;
  if (shown.deleted) session.files.remove(shown.id);
  emit(isChange ? 'updated' : 'message', shown);
}

// --- keys that change (see keys.ts) -----------------------------------------------------------

/** Make a new key when it is time, and tell the other devices. */
function renewKeys(session: Session): void {
  session.store.tidyService(null, Date.now());
  if (keys.renew(session.store, Date.now())) announceKey(session);
}

function announceKey(session: Session): void {
  session.store.tidyService(state.deviceId, Date.now());
  const key = keys.announcement(session.store);
  if (key) storeAndSend(session, encodeKey(state.deviceId, key));
}

/** Another device has a new key. One that is new here has to hear about ours too. */
function learnKey(session: Session, username: string, device: string, key: Announcement): void {
  if (device === state.deviceId) return;
  try {
    if (keys.learn(session.store, username, device, key)) announceKey(session);
  } catch {
    // Not a key.
  }
}

/** Another device could not open a message. Answer when it is one of ours. */
function sendAgain(session: Session, id: string): void {
  const message = session.store.ownMessage(id);
  if (message) storeAndSend(session, encodeAgain(id, message.createdAt, message.content));
}

// --- signals ---------------------------------------------------------------------------------------

/** Longest text one app can tell the other while they connect. */
const MAX_SIGNAL = 32 * 1024;

/** Tell the other app something it needs to connect directly. It gets there at once or
 *  not at all, and the relay cannot read it. */
export function sendSignal({username, peerUsername, convKey}: Session, text: string): void {
  if (text.length > MAX_SIGNAL) throw new MessageError('The connection details are too long.');
  const sealed = sealBlob(convKey, utf8ToBytes(text), signalAad(username, peerUsername));
  send({type: 'read_ack', to: peerUsername, ids: [SIGNAL_PREFIX + bytesToBase64(sealed)]});
}

function receiveSignal(id: string): void {
  const session = state.session;
  if (!session) return;
  let text: string;
  try {
    const sealed = base64ToBytes(id.slice(SIGNAL_PREFIX.length));
    text = bytesToUtf8(openBlob(session.convKey, sealed, signalAad(session.peerUsername, session.username)));
  } catch {
    return; // not from the other person
  }
  emit('signal', text);
}
