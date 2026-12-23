// Randomness helpers. `react-native-get-random-values` (imported first in
// index.js) installs a spec-compliant `crypto.getRandomValues`, so this is a
// cryptographically secure source on device.

type WebCrypto = {getRandomValues<T extends ArrayBufferView>(array: T): T};

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const webcrypto = (globalThis as {crypto?: WebCrypto}).crypto;
  if (!webcrypto || typeof webcrypto.getRandomValues !== 'function') {
    throw new Error('secure random source unavailable (react-native-get-random-values not loaded)');
  }
  webcrypto.getRandomValues(bytes);
  return bytes;
}

/** RFC 4122 version-4 UUID, matching the sender ids used by the desktop client. */
export function uuidv4(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex: string[] = [];
  for (let i = 0; i < 16; i++) hex.push(b[i].toString(16).padStart(2, '0'));
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
