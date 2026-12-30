// The account of this phone.
//
// Every install belongs to ONE of the two people. Its two files, `app.config.json` and
// `identity.json`, are either built into the app (`src/config/`, made by
// scripts/provision-mobile.mjs, for private builds), or they come from a setup file that
// was made on the desktop and opened with the command "setup". Those are kept encrypted
// with a key of the phone.

import * as SecureStore from 'expo-secure-store';

import {MessageError} from './errors';

const CONFIG_ITEM = 'account.config';
const IDENTITY_ITEM = 'account.identity';
const ITEMS = [CONFIG_ITEM, IDENTITY_ITEM];

const SETUP_FORMAT = 'terminalchat-setup';
const SETUP_VERSION = 1;

/** The files that were built in. A public build has none. */
function bundled(): [unknown, unknown] | null {
  try {
    return [require('../config/app.config.json'), require('../config/identity.json')];
  } catch {
    return null;
  }
}

export interface AppUserEntry {
  username: string;
  passwordHash?: string;
  x25519Public: string;
}

export interface AppConfigFile {
  relayUrl: string;
  localUsername: string;
  relayToken: string;
  users: AppUserEntry[];
}

export interface EncryptedBlob {
  nonce: string;
  ciphertext: string;
}

export interface IdentityFile {
  username: string;
  x25519Public: string;
  keySalt: string;
  dbSalt: string;
  encryptedPrivateKey: EncryptedBlob;
}

export interface LoadedConfig {
  config: AppConfigFile;
  identity: IdentityFile;
  localUser: AppUserEntry;
  peerUser: AppUserEntry;
}

export interface ConfigResult {
  loaded: LoadedConfig | null;
  /** What is wrong; null without any account. */
  error: string | null;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function check(config: AppConfigFile, identity: IdentityFile): ConfigResult {
  if (!Array.isArray(config.users) || config.users.length !== 2) {
    return {loaded: null, error: 'configuration must define exactly two users'};
  }
  if (!nonEmpty(config.relayUrl) || !/^wss?:\/\//i.test(config.relayUrl)) {
    return {loaded: null, error: 'relayUrl must start with ws:// or wss://'};
  }
  if (!nonEmpty(config.localUsername) || !nonEmpty(config.relayToken)) {
    return {loaded: null, error: 'this device has not been provisioned (missing user/token)'};
  }

  const localUser = config.users.find(u => u.username === config.localUsername);
  const peerUser = config.users.find(u => u.username !== config.localUsername);
  if (!localUser || !peerUser) {
    return {loaded: null, error: 'localUsername does not match a configured user'};
  }
  if (!nonEmpty(localUser.passwordHash) || !nonEmpty(localUser.x25519Public)) {
    return {loaded: null, error: 'local user is missing a password hash or public key'};
  }
  if (!nonEmpty(peerUser.x25519Public)) {
    return {loaded: null, error: 'peer user is missing a public key'};
  }
  if (identity.username !== config.localUsername) {
    return {loaded: null, error: 'identity.json does not match the local user'};
  }
  if (
    !nonEmpty(identity.keySalt) ||
    !nonEmpty(identity.dbSalt) ||
    !nonEmpty(identity.encryptedPrivateKey?.nonce) ||
    !nonEmpty(identity.encryptedPrivateKey?.ciphertext)
  ) {
    return {loaded: null, error: 'identity.json is incomplete (re-run the keytool)'};
  }

  return {loaded: {config, identity, localUser, peerUser}, error: null};
}

const readSaved = () => Promise.all(ITEMS.map(item => SecureStore.getItemAsync(item)));

/** What was built in is kept as well: the next version of the app may be a public one,
 *  without an account, and must not lose it. */
async function keep(files: [unknown, unknown]): Promise<void> {
  const saved = await readSaved();
  for (const [i, file] of files.entries()) {
    const text = JSON.stringify(file);
    if (text !== saved[i]) await SecureStore.setItemAsync(ITEMS[i], text);
  }
}

export async function loadAccount(): Promise<ConfigResult> {
  let files = bundled();
  if (files) {
    await keep(files).catch(() => undefined);
  } else {
    const [config, identity] = await readSaved();
    if (!config || !identity) return {loaded: null, error: null};
    files = [JSON.parse(config), JSON.parse(identity)];
  }
  return check(files[0] as AppConfigFile, files[1] as IdentityFile);
}

/** Use the setup file that was made on the other person's computer. */
export async function installAccount(text: string): Promise<LoadedConfig> {
  const notSetup = () => new MessageError('This is not a setup file.');
  let file: {format?: string; version?: number; appConfig?: AppConfigFile; identity?: IdentityFile};
  try {
    file = JSON.parse(text);
  } catch {
    throw notSetup();
  }
  if (file?.format !== SETUP_FORMAT || !file.appConfig || !file.identity) throw notSetup();
  if (file.version !== SETUP_VERSION) throw new MessageError('This file was made by a newer version of the app.');
  const {loaded} = check(file.appConfig, file.identity);
  if (!loaded) throw notSetup();
  await SecureStore.setItemAsync(CONFIG_ITEM, JSON.stringify(file.appConfig));
  await SecureStore.setItemAsync(IDENTITY_ITEM, JSON.stringify(file.identity));
  return loaded;
}
