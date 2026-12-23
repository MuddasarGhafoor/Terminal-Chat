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
// X25519 / HKDF / AES-GCM come from the audited @noble libraries and run in pure
// JS. Argon2id needs a native module (see the interop note on `deriveKey32`).

import {gcm} from '@noble/ciphers/aes';
import {x25519} from '@noble/curves/ed25519';
import {hkdf} from '@noble/hashes/hkdf';
import {sha256} from '@noble/hashes/sha256';
import argon2 from 'react-native-argon2';

import {
  base64ToBytes,
  bytesToBase64,
  hexToBytes,
  utf8ToBytes,
} from '../lib/encoding';
import {randomBytes} from '../lib/rand';
import type {IdentityFile} from './config';

/** Domain-separation salt for the conversation-key HKDF (matches crypto.rs). */
const E2E_HKDF_SALT = utf8ToBytes('terminalchat-e2e-v1');

/** Argon2id parameters - MUST match keytool / crypto.rs. */
const ARGON2_MEMORY_KIB = 64 * 1024;
const ARGON2_ITERATIONS = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_HASH_LENGTH = 32;

/**
 * Derive a 256-bit key from a password and a raw salt with Argon2id.
 *
 * INTEROP (desktop parity): the desktop derives keys as `Argon2id(password_utf8,
 * RAW salt bytes)` where the salt is the 16 raw bytes decoded from `keySalt` /
 * `dbSalt`. We pass the salt to the native module as its standard-base64 string,
 * and the native side base64-decodes it back to those raw bytes before hashing
 * (see patches/react-native-argon2.patch - the stock module hashes the base64
 * characters' UTF-8 bytes, which would NOT match the desktop). With the patch the
 * mobile Argon2id is byte-identical to keytool/crypto.rs, so a desktop-provisioned
 * identity decrypts here and vice versa.
 */
export async function deriveKey32(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const result = await argon2(password, bytesToBase64(salt), {
    iterations: ARGON2_ITERATIONS,
    memory: ARGON2_MEMORY_KIB,
    parallelism: ARGON2_PARALLELISM,
    hashLength: ARGON2_HASH_LENGTH,
    mode: 'argon2id',
  });
  const key = hexToBytes(result.rawHash);
  if (key.length !== 32) {
    throw new Error('argon2 returned an unexpected key length');
  }
  return key;
}

/** AES-256-GCM seal with a fresh random 96-bit nonce. Returns nonce + ciphertext. */
export function aeadEncrypt(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): {nonce: Uint8Array; ciphertext: Uint8Array} {
  const nonce = randomBytes(12);
  const ciphertext = gcm(key, nonce, aad).encrypt(plaintext);
  return {nonce, ciphertext};
}

/** AES-256-GCM open. Throws on any tampering / wrong key / wrong AAD. */
export function aeadDecrypt(
  key: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad: Uint8Array,
): Uint8Array {
  if (nonce.length !== 12) {
    throw new Error('invalid nonce length');
  }
  return gcm(key, nonce, aad).decrypt(ciphertext);
}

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
export async function decryptIdentity(
  identity: IdentityFile,
  password: string,
): Promise<Uint8Array> {
  const keySalt = base64ToBytes(identity.keySalt);
  const kek = await deriveKey32(password, keySalt);
  const nonce = base64ToBytes(identity.encryptedPrivateKey.nonce);
  const ciphertext = base64ToBytes(identity.encryptedPrivateKey.ciphertext);
  const aad = utf8ToBytes(identity.username);
  const secret = aeadDecrypt(kek, nonce, ciphertext, aad);
  if (secret.length !== 32) {
    throw new Error('decrypted identity key has the wrong length');
  }
  return secret;
}

/** Associated data binding a transport ciphertext to its context. */
export function transportAad(
  sender: string,
  recipient: string,
  id: string,
  sentAt: number,
): Uint8Array {
  return utf8ToBytes(`${sender}|${recipient}|${id}|${sentAt}`);
}

/** Associated data binding a stored ciphertext to its message id. */
export function dbAad(id: string): Uint8Array {
  return utf8ToBytes(id);
}
