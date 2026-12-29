// The same as the tests in desktop/src-tauri/src/keys.rs.
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {sealBlob} from '../src/core/crypto';
import type {MessageStore} from '../src/core/db';
import {announcement, learn, open, renew, reseal, seal, SEALED_V2, toBuffer} from '../src/core/keys';
import {base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes} from '../src/lib/encoding';
import {store} from './phone';

const CONV = new Uint8Array(32).fill(5);
const AAD = utf8ToBytes('aad');
const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

const sealFor = (from: MessageStore, text: string) => seal(from, CONV, 'beta', utf8ToBytes(text), AAD);
function openAt(to: MessageStore, {nonce, ciphertext}: {nonce: string; ciphertext: string}, conv = CONV, aad = AAD) {
  const text = open(to, conv, nonce, ciphertext, aad);
  return text && bytesToUtf8(text);
}

/** Two devices that know each other. */
function pair() {
  const [a, b] = [store('alpha'), store('beta')];
  assert(renew(a, NOW) && renew(b, NOW));
  assert(learn(b, 'alpha', 'a1', announcement(a)!));
  assert(learn(a, 'beta', 'b1', announcement(b)!));
  return [a, b];
}

test('a message opens only on devices it is for', () => {
  const [a, b] = pair();
  const sealed = sealFor(a, 'hello');
  assert.equal(sealed.nonce, SEALED_V2);
  assert.equal(openAt(b, sealed), 'hello');
  const stranger = store('beta');
  renew(stranger, NOW);
  assert.equal(openAt(stranger, sealed), null);
  assert.throws(() => openAt(b, sealed, new Uint8Array(32).fill(6)));
  assert.throws(() => openAt(b, sealed, CONV, utf8ToBytes('other')));
});

test('a changed message is refused', () => {
  const [a, b] = pair();
  const sealed = base64ToBytes(sealFor(a, 'hello').ciphertext);
  for (const at of [0, 50, 95, sealed.length - 1]) {
    const bad = sealed.slice();
    bad[at] ^= 1;
    assert.throws(() => openAt(b, {nonce: SEALED_V2, ciphertext: bytesToBase64(bad)}), `byte ${at}`);
  }
  for (const length of [0, 32, 33, 60, 95]) {
    assert.throws(() => openAt(b, {nonce: SEALED_V2, ciphertext: bytesToBase64(sealed.slice(0, length))}));
  }
});

test('without a known device the conversation key is used', () => {
  const [a, b] = [store('alpha'), store('beta')];
  renew(a, NOW);
  renew(b, NOW);
  learn(a, 'alpha', 'a2', announcement(b)!);
  const sealed = sealFor(a, 'first');
  assert.notEqual(sealed.nonce, SEALED_V2);
  assert.equal(openAt(store('beta'), sealed), 'first');
});

test('keys change every day and old ones disappear', () => {
  const [a, b] = pair();
  const old = sealFor(a, 'old');
  assert(!renew(b, NOW + DAY - 1));
  assert(renew(b, NOW + DAY));
  assert.equal(openAt(b, old), 'old');
  assert(!learn(a, 'beta', 'b1', announcement(b)!));
  learn(a, 'beta', 'b1', {...announcement(a)!, at: NOW - 1}); // late, so it changes nothing
  const recent = sealFor(a, 'new');
  assert.equal(openAt(b, recent), 'new');
  renew(b, NOW + 9 * DAY);
  assert.equal(openAt(b, old), null);
  assert.equal(openAt(b, recent), 'new');
  assert.equal(b.rows('SELECT id FROM own_keys').length, 2);
});

test('keys survive a new password', () => {
  const [a, b] = pair();
  const sealed = sealFor(a, 'hello');
  reseal(b, new Uint8Array(32).fill(1));
  assert.throws(() => openAt(b, sealed));
  b.unlock(new Uint8Array(32).fill(1));
  assert.equal(openAt(b, sealed), 'hello');
});

test('a message of the desktop opens', () => {
  const b = store('beta');
  const id = '0102030405060708';
  const secret = sealBlob(b.key, new Uint8Array(32).fill(7), utf8ToBytes(`key|${id}`));
  b.run('INSERT INTO own_keys(id, secret, created_at) VALUES(?, ?, ?)', [id, toBuffer(secret), NOW]);
  assert.equal(openAt(b, {nonce: SEALED_V2, ciphertext: FROM_DESKTOP}), 'from the desktop');
});

/** Made by the test of the same name in keys.rs. */
const FROM_DESKTOP =
  '2pEPFvtOtDVdiDp4WNpEqlcDB3QlhWVkXVTykRcngEUBAQIDBAUGBwguIrrCU9mmyLWyWsTpV3FsHykqI+xaNHs3mD' +
  'oFrBoxxqCAcUkbZGKAk2FurUmZuvjEPRSzuUrDw/1JorziDLlMPWudUGRlAyx+VjoUicD37SPXPfqdK2lhwEshow==';
