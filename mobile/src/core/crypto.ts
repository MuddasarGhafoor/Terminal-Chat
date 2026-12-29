// Cryptography for the TerminalChat mobile client.
//
// This is a byte-for-byte port of the desktop backend (desktop/src-tauri/src/
// crypto.rs). Protocol compatibility is mandatory: a message sealed by the
// desktop must open here and vice versa, so every parameter, salt, AAD, and
// info string below matches the Rust side exactly.
//
//  * Argon2id (64 MiB, 3 passes, 1 lane, 32-byte output) for key derivation.
//  * X25519 ECDH -> HKDF-SHA256 (salt "terminalchat-e2e-v1",
//    info "conversation|<lo>|<hi>") -> 256-bit conversation key.
//  * AES-256-GCM with a fresh random 96-bit nonce; ciphertext includes the tag.
//  * Transport AAD = "sender|recipient|id|sent_at"; at-rest AAD = message id.
//
// Argon2id and AES-GCM are native (OpenSSL, through react-native-quick-crypto).
// X25519 and HKDF come from the audited @noble libraries.

import {x25519} from '@noble/curves/ed25519';
import {hkdf} from '@noble/hashes/hkdf';
import {sha256} from '@noble/hashes/sha256';
import {argon2, createCipheriv, createDecipheriv} from 'react-native-quick-crypto';

import {base64ToBytes, concatBytes, utf8ToBytes} from '../lib/encoding';
import {randomBytes} from '../lib/rand';
import type {IdentityFile} from './account';

/** Domain-separation salt for the conversation-key HKDF (matches crypto.rs). */
const E2E_HKDF_SALT = utf8ToBytes('terminalchat-e2e-v1');

/** Argon2id parameters - MUST match keytool / crypto.rs. */
const ARGON2 = {memory: 64 * 1024, passes: 3, parallelism: 1, tagLength: 32};

export const NONCE = 12;
const TAG = 16;
const NO_AAD = new Uint8Array(0);

/** Derive a 256-bit key from a password and a raw salt with Argon2id. */
export function deriveKey32(password: string, salt: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', {...ARGON2, message: utf8ToBytes(password), nonce: salt}, (err, key) => {
      if (err) reject(err);
      else if (key.length !== 32) reject(new Error('argon2 returned an unexpected key length'));
      else resolve(new Uint8Array(key));
    });
  });
}

/** AES-256-GCM seal; the tag is at the end. */
export function gcmSeal(key: Uint8Array, nonce: Uint8Array, text: Uint8Array, aad: Uint8Array = NO_AAD): Uint8Array {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  if (aad.length) cipher.setAAD(aad as never);
  const sealed = cipher.update(text) as Uint8Array;
  return concatBytes(sealed, cipher.final() as Uint8Array, cipher.getAuthTag());
}

/** AES-256-GCM open. Throws on any tampering / wrong key / wrong AAD. */
export function gcmOpen(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array, aad: Uint8Array = NO_AAD): Uint8Array {
  if (nonce.length !== NONCE) throw new Error('invalid nonce length');
  if (sealed.length < TAG) throw new Error('the sealed text is too short');
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  if (aad.length) decipher.setAAD(aad as never);
  decipher.setAuthTag(sealed.slice(sealed.length - TAG) as never);
  const text = decipher.update(sealed.slice(0, sealed.length - TAG)) as Uint8Array;
  return concatBytes(text, decipher.final() as Uint8Array);
}

/** AES-256-GCM seal with a fresh random 96-bit nonce. Returns nonce + ciphertext. */
export function aeadEncrypt(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): {nonce: Uint8Array; ciphertext: Uint8Array} {
  const nonce = randomBytes(NONCE);
  return {nonce, ciphertext: gcmSeal(key, nonce, plaintext, aad)};
}

export const aeadDecrypt = gcmOpen;

/** The same in one piece: the nonce, then the sealed text. */
export function sealBlob(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  const {nonce, ciphertext} = aeadEncrypt(key, plaintext, aad);
  return concatBytes(nonce, ciphertext);
}

export const openBlob = (key: Uint8Array, blob: Uint8Array, aad: Uint8Array): Uint8Array =>
  gcmOpen(key, blob.slice(0, NONCE), blob.slice(NONCE), aad);

/**
 * Derive the symmetric conversation key shared by the two users:
 * HKDF-SHA256(ECDH(local_priv, peer_pub)) with the sorted username pair in the
 * info string. Both sides derive the identical key.
 */
export function conversationKey(
  localSecret: Uint8Array,
  peerPublicB64: string,
  userA: string,
  userB: string,
): Uint8Array {
  const peerPublic = base64ToBytes(peerPublicB64);
  const shared = x25519.getSharedSecret(localSecret, peerPublic);
  // Reject the all-zero output produced by low-order points.
  if (shared.every(b => b === 0)) {
    throw new Error('invalid peer public key (low order point)');
  }
  const [lo, hi] = userA <= userB ? [userA, userB] : [userB, userA];
  const info = utf8ToBytes(`conversation|${lo}|${hi}`);
  return hkdf(sha256, shared, E2E_HKDF_SALT, info, 32);
}

/**
 * Decrypt the local user's X25519 private key with their password. Any failure
 * (wrong password or tampered material) throws, collapsing to "auth failed".
 */
export async function decryptIdentity(identity: IdentityFile, password: string): Promise<Uint8Array> {
  const kek = await deriveKey32(password, base64ToBytes(identity.keySalt));
  const nonce = base64ToBytes(identity.encryptedPrivateKey.nonce);
  const ciphertext = base64ToBytes(identity.encryptedPrivateKey.ciphertext);
  const secret = gcmOpen(kek, nonce, ciphertext, utf8ToBytes(identity.username));
  if (secret.length !== 32) {
    throw new Error('decrypted identity key has the wrong length');
  }
  return secret;
}

/** Associated data binding a transport ciphertext to its context. */
export function transportAad(sender: string, recipient: string, id: string, sentAt: number): Uint8Array {
  return utf8ToBytes(`${sender}|${recipient}|${id}|${sentAt}`);
}

/** Binds a signal to who says it to whom. */
export const signalAad = (from: string, to: string): Uint8Array => utf8ToBytes(`signal|${from}|${to}`);

/** Associated data binding a stored ciphertext to its message id. */
export const dbAad = (id: string): Uint8Array => utf8ToBytes(id);

/** The nonce of a block of a file is its number, so a file needs a key of its own. */
export function blockNonce(index: number): Uint8Array {
  const nonce = new Uint8Array(NONCE);
  new DataView(nonce.buffer).setUint32(NONCE - 4, index);
  return nonce;
}
