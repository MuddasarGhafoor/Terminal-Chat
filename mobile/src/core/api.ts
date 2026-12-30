// Everything the screens can ask for. The names and the types are the same as in
// desktop/src/api.ts, where the Rust backend does the work.

import {Directory, File} from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import {Linking} from 'react-native';
import {isPin} from '@shared/console';
import {
  encodeDelete,
  encodeEdit,
  encodeFile,
  encodePin,
  encodeReaction,
  isControl,
  isReaction,
  parseMessageContent,
} from '@shared/messageText';
import {MAX_HEADER_CHARS, MAX_MESSAGE_CHARS} from '@shared/protocol';
import {FILE_STATE, type Message, type PeerStatus, type PresenceState} from '@shared/types';

import {installAccount, loadAccount, type IdentityFile, type LoadedConfig} from './account';
import {passwordFailed, passwordSucceeded, pinSucceeded, pinTried, pinTriesLeft, secondsToWait} from './attempts';
import {applyBackground} from './background';
import {backUpNow, backUpWhenDue, deleteAutomatic, openBackup, sealBackup} from './backup';
import {encodeFileState} from './control';
import {aeadEncrypt, conversationKey, decryptIdentity, deriveKey32} from './crypto';
import {MessageStore, type FileRow} from './db';
import {AuthError, MessageError} from './errors';
import * as exchange from './exchange';
import {canOpen, FileStore, safeName, sealedSize} from './files';
import {clearNotifications, setUpNotifications} from './notifications';
import {loadOptions, loadOrCreateDeviceId, saveOptions, type Options} from './prefs';
import {applyHiding} from './screen';
import {currentSession, emit, on as backendEvents, state, type Session} from './state';
import * as unlock from './unlock';
import {base64ToBytes, bytesToBase64, utf8ToBytes} from '../lib/encoding';
import {mimeOf} from '../lib/mime';
import {randomBytes} from '../lib/rand';
import {chooseFolder, folderName, newFile, writeText} from '../lib/save';
import {fileStamp} from '../lib/time';

export {errorText} from './errors';

/** The same as on the desktop (provision/src/lib.rs). */
const MIN_PASSWORD_CHARS = 10;
/** Search shows at most this many matches, the newest ones. */
const MAX_SEARCH_RESULTS = 300;
const MAX_PIXELS = 100_000;
/** Setting with the identity under a changed password. */
const IDENTITY_SETTING = 'identity';

export interface Bootstrap {
  configured: boolean;
  /** Without an account. */
  needsSetup: boolean;
  configError: string | null;
  /** Whose install this is. */
  username: string | null;
  options: Options;
}

export interface LoginResult {
  username: string;
  peerUsername: string;
  /** The first message that came in since the chat was last open. */
  firstUnreadId: string | null;
  unreadCount: number;
  peerPresence: PresenceState;
  connected: boolean;
  /** Messages that wait because the relay is full. */
  waiting: number;
}

// --- the account ---------------------------------------------------------------------

/** The database is there before anybody has logged in, but nothing in it can be read. */
let store: MessageStore | null = null;

function requireAccount(): LoadedConfig {
  if (!state.account) throw new AuthError();
  return state.account;
}

function openStore(): MessageStore {
  const {localUser, peerUser} = requireAccount();
  store ??= MessageStore.open({
    localUsername: localUser.username,
    peerUsername: peerUser.username,
    localPublic: localUser.x25519Public,
    peerPublic: peerUser.x25519Public,
  });
  return store;
}

/** After a password change the identity of the account no longer counts. One that is
 *  left over from another account is ignored. */
function currentIdentity(): IdentityFile {
  const {identity} = requireAccount();
  const saved = openStore().getSetting(IDENTITY_SETTING);
  const changed = saved === null ? null : (JSON.parse(saved) as IdentityFile);
  return changed?.x25519Public === identity.x25519Public ? changed : identity;
}

let checking: Promise<unknown> = Promise.resolve();

/** Passwords and PINs are checked one after the other. */
function inTurn<T>(check: () => Promise<T>): Promise<T> {
  const turn = checking.then(check);
  checking = turn.catch(() => undefined);
  return turn;
}

/**
 * Check the password by opening the private key with it. Wrong ones cost time, more and
 * more of it. Returns the private key.
 */
const checkPassword = (password: string) =>
  inTurn(async () => {
    const wait = await secondsToWait();
    if (wait > 0) {
      const left = wait < 60 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`;
      throw new MessageError(`Too many attempts. Try again in ${left}.`);
    }
    let secret: Uint8Array;
    try {
      secret = await decryptIdentity(currentIdentity(), password);
    } catch {
      await passwordFailed();
      throw new AuthError();
    }
    await passwordSucceeded();
    return secret;
  });

const checkPin = (pin: string) =>
  inTurn(async () => {
    if (!(await pinTriesLeft())) throw new MessageError('Enter your password now.');
    await pinTried();
    const keys = await unlock.withPin(openStore(), pin);
    if (keys) {
      await pinSucceeded();
      return keys;
    }
    const left = await pinTriesLeft();
    if (left === 0) throw new MessageError('Wrong PIN. Enter your password now.');
    throw new MessageError(`Wrong PIN. You can try it ${left === 1 ? 'once more' : `${left} more times`}.`);
  });

function openSession({dbKey, convKey}: unlock.Keys): void {
  if (state.session) return; // only the screen was locked
  const {localUser, peerUser} = requireAccount();
  const opened = openStore();
  opened.unlock(dbKey);
  const files = new FileStore(localUser.username);
  for (const id of files.tidy(opened.allFiles())) opened.setFileHere(id, false);
  state.session = {
    username: localUser.username,
    peerUsername: peerUser.username,
    convKey,
    store: opened,
    files,
    identity: currentIdentity(),
    opened: false,
  };
}

function loginResult(): LoginResult {
  const session = currentSession();
  const unread = session.store.firstUnread();
  const peer = exchange.peerStatus();
  void backUpWhenDue();
  return {
    username: session.username,
    peerUsername: session.peerUsername,
    firstUnreadId: unread?.id ?? null,
    unreadCount: unread?.count ?? 0,
    peerPresence: peer.state,
    connected: peer.connected,
    waiting: exchange.waitingCount(),
  };
}

const connect = () => exchange.connect(() => void backUpWhenDue());

async function change(next: Partial<Options>): Promise<void> {
  state.options = {...state.options, ...next};
  await saveOptions(state.options);
}

// --- messages --------------------------------------------------------------------------------

/** Check text from the composer (it may carry a reply header). */
function checkedContent(content: string): string {
  const text = content.trimEnd();
  const {body, file} = parseMessageContent(text);
  if (!body.trim()) throw new MessageError('The message is empty.');
  if (Array.from(body).length > MAX_MESSAGE_CHARS || text.length - body.length > MAX_HEADER_CHARS) {
    throw new MessageError(`The message is longer than ${MAX_MESSAGE_CHARS} characters.`);
  }
  if (isControl(text) || file) throw new MessageError('The message cannot be sent.');
  return text;
}

function stored(session: Session, id: string): Message {
  const message = session.store.getMessage(id);
  if (!message) throw new MessageError('The message is no longer here.');
  return message;
}

/** Send a change to a message, if there is something to change. */
function changed(id: string, control: (current: Message) => string | false): Message {
  const session = currentSession();
  const content = control(stored(session, id));
  if (content) exchange.storeAndSend(session, content);
  return stored(session, id);
}

// --- files ----------------------------------------------------------------------------------------

function fileRow(session: Session, id: string): FileRow {
  const row = session.store.getFile(id);
  if (!row) throw new MessageError('This file is not on this phone.');
  return row;
}

function incoming(session: Session, id: string): FileRow {
  const row = fileRow(session, id);
  if (row.outgoing || row.here) throw new MessageError('This file is already here.');
  return row;
}

function complete(session: Session, id: string): FileRow {
  const row = fileRow(session, id);
  if (!row.here) throw new MessageError('This file is not on this phone.');
  return row;
}

const showChange = (session: Session, id: string) => emit('updated', stored(session, id));

/** A file of this phone that should be sent. */
export interface NewFile {
  uri: string;
  name: string;
  width?: number;
  height?: number;
  /** Of a voice message: how many seconds it is long. */
  voice?: number;
}

const FILE_STEPS = {go: FILE_STATE.GO, hold: FILE_STATE.HOLD, gone: FILE_STATE.GONE} as const;

async function begin(): Promise<void> {
  const [options, deviceId, account] = await Promise.all([loadOptions(), loadOrCreateDeviceId(), loadAccount()]);
  Object.assign(state, {options, deviceId, account: account.loaded, accountError: account.error});
  if (state.account) {
    connect();
    if (options.notifications) void setUpNotifications().catch(() => undefined);
    applyBackground();
  }
}
let begun: Promise<void> | null = null;

/** What the app really does. The screens use `api` below. */
export const backend = {
  /** Read what is saved and connect. Only the first call does it: the app can lose its
   *  window and get a new one while it goes on. */
  start: (): Promise<void> => (begun ??= begin()),

  bootstrap: (): Bootstrap => ({
    configured: state.account !== null,
    needsSetup: !state.account && !state.accountError,
    configError: state.accountError,
    username: state.account?.config.localUsername ?? null,
    options: state.options,
  }),

  /** Use the account of a setup file. */
  async importSetup(text: string): Promise<void> {
    if (state.account) throw new MessageError('This app already has an account.');
    state.account = await installAccount(text);
    state.accountError = null;
    connect();
    void setUpNotifications().catch(() => undefined);
    applyBackground();
  },

  // --- opening and locking -----------------------------------------------------------------

  /** Seconds until the next password can be tried, and what is enough instead of it. */
  async loginState(): Promise<{wait: number; pin: boolean; fingerprint: boolean}> {
    if (!state.account) return {wait: 0, pin: false, fingerprint: false};
    const [wait, pin, left] = await Promise.all([secondsToWait(), unlock.hasPin(), pinTriesLeft()]);
    return {wait, pin: pin && left > 0, fingerprint: unlock.usesFingerprint(openStore())};
  },

  /** With the password, or the PIN when there is one. */
  async login(password: string): Promise<LoginResult> {
    if (isPin(password) && (await unlock.hasPin()) && (await pinTriesLeft()) > 0) {
      openSession(await checkPin(password));
    } else {
      const secret = await checkPassword(password);
      if (!state.session) {
        const {localUser, peerUser} = requireAccount();
        openSession({
          dbKey: await deriveKey32(password, base64ToBytes(currentIdentity().dbSalt)),
          convKey: conversationKey(secret, peerUser.x25519Public, localUser.username, peerUser.username),
        });
      }
    }
    return loginResult();
  },

  /** Ask for the fingerprint; null when the person cancelled. */
  async loginWithFingerprint(): Promise<LoginResult | null> {
    const keys = await unlock.withFingerprint(openStore());
    if (!keys) return null;
    openSession(keys);
    return loginResult();
  },

  /** The chat listens for events; what is waiting can come in. */
  chatOpened(): void {
    const session = currentSession();
    if (session.opened) return;
    session.opened = true;
    exchange.goReady();
  },

  /** The chat went off the screen. The connection stays, but nothing readable. */
  chatLocked: () => state.session?.files.removeCopies(),

  /** Set the PIN, or remove it with null. */
  async setPin(password: string, pin: string | null): Promise<void> {
    if (pin !== null && !isPin(pin)) throw new MessageError('A PIN has 4 to 8 digits.');
    const {store: open, convKey} = currentSession();
    await checkPassword(password);
    await unlock.setPin(open, {dbKey: open.key, convKey}, pin);
  },

  async setFingerprint(password: string, enabled: boolean): Promise<void> {
    const {store: open, convKey} = currentSession();
    await checkPassword(password);
    try {
      await unlock.setFingerprint(open, {dbKey: open.key, convKey}, enabled);
    } catch {
      throw new MessageError('The fingerprint could not be used.');
    }
  },

  async unlockOptions(): Promise<{pin: boolean; fingerprint: boolean; canUseFingerprint: boolean}> {
    return {
      pin: await unlock.hasPin(),
      fingerprint: unlock.usesFingerprint(openStore()),
      canUseFingerprint: unlock.canUseFingerprint(),
    };
  },

  /** Change the password of this phone. PIN and fingerprint stay. */
  async changePassword(current: string, next: string): Promise<void> {
    const session = currentSession();
    if (Array.from(next).length < MIN_PASSWORD_CHARS) {
      throw new MessageError(`The new password needs at least ${MIN_PASSWORD_CHARS} characters.`);
    }
    const secret = await checkPassword(current);
    const [keySalt, dbSalt] = [randomBytes(16), randomBytes(16)];
    const {username, x25519Public} = session.identity;
    const sealed = aeadEncrypt(await deriveKey32(next, keySalt), secret, utf8ToBytes(username));
    const dbKey = await deriveKey32(next, dbSalt);
    const identity: IdentityFile = {
      username,
      x25519Public,
      keySalt: bytesToBase64(keySalt),
      dbSalt: bytesToBase64(dbSalt),
      encryptedPrivateKey: {nonce: bytesToBase64(sealed.nonce), ciphertext: bytesToBase64(sealed.ciphertext)},
    };
    session.store.changeKey(dbKey, () => {
      session.store.setSetting(IDENTITY_SETTING, JSON.stringify(identity));
      unlock.takeOver(session.store, {dbKey, convKey: session.convKey});
    });
    session.identity = identity;
  },

  /** Delete the history of this phone. The other person keeps theirs. */
  async deleteChat(password: string): Promise<void> {
    const session = currentSession();
    await checkPassword(password);
    session.store.deleteAllMessages();
    session.files.removeAll();
    deleteAutomatic(session.username);
  },

  // --- messages ----------------------------------------------------------------------------------

  /** The newest messages, or the ones before `before`. The oldest first. */
  listMessages: async (limit: number, before?: Message) => currentSession().store.listPage(limit, before),

  async getMessages(ids: string[]): Promise<Message[]> {
    const {store: open} = currentSession();
    return ids.map(id => open.getMessage(id)).filter(message => message !== null);
  },

  searchMessages: async (query: string) => currentSession().store.search(query, MAX_SEARCH_RESULTS),

  async sendMessage(content: string): Promise<Message> {
    const session = currentSession();
    return stored(session, exchange.storeAndSend(session, checkedContent(content)));
  },

  /** Change the text of one of your own messages, for both people. */
  async editMessage(id: string, content: string): Promise<Message> {
    const text = checkedContent(content);
    return changed(id, current => {
      if (current.direction !== 'out' || current.deleted || parseMessageContent(current.content).file) {
        throw new MessageError('Only your own text messages can be edited.');
      }
      return current.content !== text && encodeEdit(id, text);
    });
  },

  /**
   * Delete one message: for both people (own messages only), or just here.
   * Returns what is left to show, or null.
   */
  async deleteMessage(id: string, forEveryone: boolean): Promise<Message | null> {
    const session = currentSession();
    if (forEveryone) {
      const left = changed(id, current => {
        if (current.direction !== 'out') {
          throw new MessageError('Only your own messages can be deleted for everyone.');
        }
        return encodeDelete(id);
      });
      session.files.remove(id);
      return left;
    }
    const row = session.store.getFile(id);
    session.store.deleteHere(id);
    session.files.remove(id);
    // Otherwise the other person would wait forever for it to arrive.
    if (row && !row.outgoing && !row.here) exchange.storeAndSend(session, encodeFileState(id, false));
    return null;
  },

  /** React to a message, or take the reaction back with an empty one. */
  async setReaction(id: string, emoji: string): Promise<Message> {
    if (!isReaction(emoji)) throw new MessageError('This reaction cannot be sent.');
    return changed(id, m => !m.deleted && (m.myReaction ?? '') !== emoji && encodeReaction(id, emoji));
  },

  /** Pin a message for both people, or unpin it. */
  setPinned: async (id: string, pinned: boolean) =>
    changed(id, m => !m.deleted && m.pinned !== pinned && encodePin(id, pinned)),

  /** Star a message on this phone only. */
  async setStarred(id: string, starred: boolean): Promise<Message> {
    const session = currentSession();
    session.store.setStarred(id, starred);
    return stored(session, id);
  },

  listPinned: async () => currentSession().store.listMarked(true),
  listStarred: async () => currentSession().store.listMarked(false),

  // --- the other person ------------------------------------------------------------------------------

  sendTyping: () => exchange.sendTyping(currentSession()),

  setPresence(presence: PresenceState): void {
    exchange.setPresence(presence);
    if (presence === 'CHAT_ACTIVE') void clearNotifications();
  },

  /** The app came to the front or left it. */
  setForeground: exchange.setForeground,

  getPeerStatus: async (): Promise<PeerStatus> => exchange.peerStatus(),

  /** Reaches the other app at once or not at all. */
  sendSignal: async (text: string) => exchange.sendSignal(currentSession(), text),

  // --- settings -----------------------------------------------------------------------------------------

  options: () => state.options,

  async setOption<K extends keyof Options>(name: K, value: Options[K]): Promise<void> {
    await change({[name]: value});
    if (name === 'notifications' && value) await setUpNotifications().catch(() => undefined);
    if (name === 'background') applyBackground();
    if (name === 'hideScreen') await applyHiding();
  },

  /** Back up every night into a folder. Returns whether it is on now. */
  async setAutoBackup(enabled: boolean): Promise<boolean> {
    if (!enabled) {
      await change({backupFolder: null});
      return false;
    }
    const folder = await chooseFolder();
    if (!folder) return false;
    await backUpNow(currentSession(), folder);
    await change({backupFolder: folder.uri});
    return true;
  },

  /** Save an encrypted backup. Returns the name of the file, or null without a folder. */
  async exportBackup(password: string): Promise<string | null> {
    const session = currentSession();
    await checkPassword(password);
    const text = await sealBackup(password, session.store.exportMessages());
    const folder = await chooseFolder();
    if (!folder) return null;
    const name = `backup-${fileStamp()}.json`;
    await writeText(folder, name, text);
    return `${folderName(folder.uri)}/${name}`;
  },

  /** Add the messages of a backup; returns how many were new. */
  async importBackup(content: string, password: string): Promise<number> {
    const session = currentSession();
    const added = session.store.importMessages(await openBackup(password, content));
    if (added === null) throw new MessageError('This backup belongs to a different chat.');
    return added;
  },

  /** Save the chat for anyone to read; returns the folder, or null without one. */
  async exportChat(password: string, text: string, files: Array<{id: string; name: string}>): Promise<string | null> {
    const session = currentSession();
    await checkPassword(password);
    const parent = await chooseFolder();
    if (!parent) return null;
    const name = `chat-${session.peerUsername}-${fileStamp()}`;
    let folder: Directory;
    try {
      folder = parent.createDirectory(name);
    } catch {
      throw new MessageError('The chat could not be saved in this folder.');
    }
    try {
      await writeText(folder, 'chat.txt', text);
      const inside = files.length ? folder.createDirectory('files') : folder;
      for (const file of files) {
        const row = fileRow(session, file.id);
        if (row.here) await session.files.export(file.id, row, newFile(inside, safeName(file.name)));
      }
    } catch (err) {
      // Nothing readable stays behind when it did not work.
      try {
        folder.delete();
      } catch {
        // The person sees the folder and can remove it.
      }
      throw err;
    }
    return `${folderName(parent.uri)}/${name}`;
  },

  /** Open a web link in the browser. */
  async openLink(url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url)) throw new MessageError('This link cannot be opened.');
    await Linking.openURL(url).catch(() => {
      throw new MessageError('There is no browser to open this link.');
    });
  },

  // --- files: sending -------------------------------------------------------------------------------------

  /** Seal a file and send the message that announces it. Null when it was cancelled. */
  async sendFile(
    {uri, name, width, height, voice}: NewFile,
    replyTo: string | null,
    cancelled: () => boolean,
    onPart: (part: number) => void,
  ): Promise<Message | null> {
    const session = currentSession();
    const added = await session.files.add(new File(uri), onPart, cancelled);
    if (!added) return null;
    const {id, key, size} = added;
    const fits = (pixels?: number) => Number.isInteger(pixels) && pixels! >= 1 && pixels! <= MAX_PIXELS;
    const header = {
      key: bytesToBase64(key),
      size,
      ...(fits(width) && fits(height) && {width, height}),
      ...(voice !== undefined && {voice: Math.max(0, Math.round(voice))}),
    };
    try {
      exchange.storeAndSend(session, encodeFile(replyTo, header, safeName(name)), id, () =>
        session.store.setFileHere(id, true),
      );
    } catch (err) {
      session.files.remove(id);
      throw err;
    }
    return stored(session, id);
  },

  // --- files: between the two apps (see shared/transfers.ts) --------------------------------------------------

  /** Files that should come here now, and how many bytes each has to move. */
  async wantedFiles(): Promise<Array<{id: string; total: number}>> {
    return currentSession()
      .store.wantedFiles()
      .map(({id, size}) => ({id, total: sealedSize(size)}));
  },

  async offeredFile(id: string): Promise<{known: boolean; here: boolean; paused: boolean; total: number}> {
    const row = currentSession().store.getFile(id);
    if (!row?.outgoing) return {known: false, here: false, paused: false, total: 0};
    return {known: true, here: row.here, paused: row.state === FILE_STATE.HOLD, total: sealedSize(row.header.size)};
  },

  async readFile(id: string, from: number, length: number): Promise<ArrayBuffer> {
    const session = currentSession();
    if (!fileRow(session, id).outgoing) throw new MessageError('This file cannot be sent.');
    const piece = await session.files.readSealed(id, from, length);
    return piece.slice().buffer as ArrayBuffer;
  },

  async arrivedBytes(id: string): Promise<number> {
    const session = currentSession();
    return session.files.arrived(id, incoming(session, id));
  },

  async writeFile(id: string, from: number, part: Uint8Array): Promise<void> {
    const session = currentSession();
    await session.files.writeArrived(id, incoming(session, id), from, part);
  },

  /** The file is complete: show it, and let the other person know. */
  async finishFile(id: string): Promise<void> {
    const session = currentSession();
    session.files.finishArrived(id, incoming(session, id));
    session.store.setFileHere(id, true);
    exchange.storeAndSend(session, encodeFileState(id, true));
    showChange(session, id);
  },

  async setFileStep(id: string, step: keyof typeof FILE_STEPS): Promise<void> {
    const session = currentSession();
    session.store.setFileState(id, FILE_STEPS[step]);
    showChange(session, id);
  },

  // --- files: using them ------------------------------------------------------------------------------------------

  /** The address of a readable copy, for the screen. */
  async fileUri(id: string): Promise<string> {
    const session = currentSession();
    return session.files.readable(id, complete(session, id));
  },

  /** Ask for a folder and save a file there; null when the person changed their mind. */
  async saveFile(id: string): Promise<string | null> {
    const session = currentSession();
    const row = complete(session, id);
    const folder = await chooseFolder();
    if (!folder) return null;
    const name = safeName(row.name);
    await session.files.export(id, row, newFile(folder, name));
    return `${folderName(folder.uri)}/${name}`;
  },

  /** Open a file with the app that belongs to it. */
  async openFile(id: string): Promise<void> {
    const session = currentSession();
    const row = complete(session, id);
    if (!canOpen(row.name)) {
      throw new MessageError(
        'This kind of file can be a program, so it is not opened from here. You can save it instead.',
      );
    }
    const copy = new File(await session.files.readable(id, row));
    try {
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: copy.contentUri,
        type: mimeOf(row.name),
        flags: 1, // the other app may read it
      });
    } catch {
      throw new MessageError('There is no app for this kind of file. You can save it instead.');
    }
  },

  /** All messages with files, the newest first. */
  listFiles: async () => currentSession().store.listFiles(),

  /**
   * Remove files from this phone. Their messages stay, and what the other person sent can
   * be fetched again as long as they have it. Something that has not reached the other
   * person yet is left alone. Returns how many were removed.
   */
  async removeFiles(ids: string[]): Promise<number> {
    const session = currentSession();
    let removed = 0;
    for (const id of ids) {
      const row = session.store.getFile(id);
      if (!row?.here) continue;
      if (row.outgoing && row.state !== FILE_STATE.ARRIVED && row.state !== FILE_STATE.GONE) continue;
      session.store.fileRemoved(id);
      session.files.remove(id);
      showChange(session, id);
      removed++;
    }
    return removed;
  },
};

/** The same, or what takes its place while the demo is open (see lib/demo.ts). */
export const api: typeof backend = {...backend};

export {backendEvents};
/** Like `api`: what the demo says, while it is open. */
export const on: typeof backendEvents = {...backendEvents};
