// Ambient declarations for the mobile client.

// Pull in the Intl.Segmenter types (lib.es2022.intl) additively, without having
// to restate the React Native base tsconfig's granular `lib` list. Used by the
// shared emoji-grapheme counting in @shared/messageText.
/// <reference lib="es2022.intl" />

// react-native-argon2 ships no type declarations. Mirror the native module's
// contract (see node_modules/react-native-argon2 + the interop patch): the salt
// is a standard-base64 string that the (patched) native side base64-decodes to
// raw bytes before hashing, for byte-exact parity with the desktop.
declare module 'react-native-argon2' {
  export interface Argon2Config {
    iterations?: number;
    memory?: number;
    parallelism?: number;
    hashLength?: number;
    mode?: 'argon2d' | 'argon2i' | 'argon2id';
  }
  export interface Argon2Result {
    /** Lowercase hex of the raw derived key. */
    rawHash: string;
    /** PHC-encoded hash string. */
    encodedHash: string;
  }
  export default function argon2(
    password: string,
    salt: string,
    config?: Argon2Config,
  ): Promise<Argon2Result>;
}
