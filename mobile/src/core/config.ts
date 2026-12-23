// Load and validate this device's provisioned configuration.
//
// Exactly like the desktop client, the mobile app is provisioned out of band:
// each install is configured for ONE of the two users. The user's
// `app.config.json` and `identity.json` are bundled at `src/config/` (replace
// the committed placeholders with the values printed by the keytool — see
// mobile/README.md "Provisioning"). Nothing is created in-app.
//
// If the config is missing/placeholder/invalid, `loadConfig` returns an error
// string instead of throwing; the Terminal screen surfaces it (mirroring the
// desktop's red "config" line) and login simply fails until it is fixed.

import appConfigJson from '../config/app.config.json';
import identityJson from '../config/identity.json';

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
  error: string | null;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function loadConfig(): ConfigResult {
  const config = appConfigJson as AppConfigFile;
  const identity = identityJson as IdentityFile;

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
