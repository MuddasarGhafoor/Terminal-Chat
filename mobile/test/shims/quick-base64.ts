export const fromByteArray = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/** Strict like the native one. */
export function toByteArray(text: string): Uint8Array {
  if (text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('invalid base64');
  return new Uint8Array(Buffer.from(text, 'base64'));
}
