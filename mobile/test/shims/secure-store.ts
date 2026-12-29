import {storage} from './storage';

const store = storage('secure-store');
/** What the person does when Android asks for the fingerprint. */
export const finger = {works: true, asked: 0};

interface Options {
  requireAuthentication?: boolean;
  keychainService?: string;
}
const name = (key: string, options?: Options) => `${options?.keychainService ?? ''}/${key}`;
function ask(options?: Options) {
  if (!options?.requireAuthentication) return;
  finger.asked++;
  if (!finger.works) throw new Error('cancelled');
}

export const canUseBiometricAuthentication = () => true;
export async function getItemAsync(key: string, options?: Options) {
  ask(options);
  return store.getItem(name(key, options));
}
export async function setItemAsync(key: string, value: string, options?: Options) {
  ask(options);
  await store.setItem(name(key, options), value);
}
export const deleteItemAsync = (key: string, options?: Options) => store.removeItem(name(key, options));
