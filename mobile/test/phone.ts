// A phone with an account, for the tests.
import {rmSync} from 'node:fs';
import {join} from 'node:path';
import {x25519} from '@noble/curves/ed25519';

import type {IdentityFile} from '../src/core/account';
import {aeadEncrypt, deriveKey32} from '../src/core/crypto';
import {MessageStore} from '../src/core/db';
import {bytesToBase64, utf8ToBytes} from '../src/lib/encoding';
import {randomBytes} from '../src/lib/rand';

export const PASSWORD = 'a long password';
/** Nobody answers there, so the phone stays offline. */
const NOWHERE = 'ws://127.0.0.1:9';

let phones = 0;

/** Start with an empty phone. */
export function newPhone(): string {
  process.env.PHONE_DIR = join(process.env.PHONE_DIR!, '..', `phone-${process.pid}-${phones++}`);
  rmSync(process.env.PHONE_DIR, {recursive: true, force: true});
  return process.env.PHONE_DIR;
}

export async function identity(username: string, password: string): Promise<IdentityFile> {
  const [secret, keySalt] = [randomBytes(32), randomBytes(16)];
  const {nonce, ciphertext} = aeadEncrypt(await deriveKey32(password, keySalt), secret, utf8ToBytes(username));
  return {
    username,
    x25519Public: bytesToBase64(x25519.getPublicKey(secret)),
    keySalt: bytesToBase64(keySalt),
    dbSalt: bytesToBase64(randomBytes(16)),
    encryptedPrivateKey: {nonce: bytesToBase64(nonce), ciphertext: bytesToBase64(ciphertext)},
  };
}

/** The setup file that the desktop makes for the other person. */
export async function setupFile(): Promise<string> {
  const [mine, peer] = await Promise.all([identity('alpha', PASSWORD), identity('beta', 'another password')]);
  return JSON.stringify({
    format: 'terminalchat-setup',
    version: 1,
    identity: mine,
    appConfig: {
      relayUrl: NOWHERE,
      localUsername: 'alpha',
      relayToken: 'token',
      users: [mine, peer].map(({username, x25519Public}) => ({username, x25519Public, passwordHash: '-'})),
    },
  });
}

/** Only the database of somebody, open. */
export function store(me: 'alpha' | 'beta'): MessageStore {
  newPhone();
  const opened = MessageStore.open({
    localUsername: me,
    peerUsername: me === 'alpha' ? 'beta' : 'alpha',
    localPublic: 'x',
    peerPublic: 'y',
  });
  opened.unlock(new Uint8Array(32).fill(9));
  return opened;
}
