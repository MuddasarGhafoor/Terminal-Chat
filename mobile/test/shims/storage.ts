// Small text values in a file, for async-storage and expo-secure-store.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function storage(name: string) {
  const file = () => join(process.env.PHONE_DIR!, `${name}.json`);
  const read = (): Record<string, string> => (existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : {});
  const write = (values: Record<string, string>) => {
    mkdirSync(process.env.PHONE_DIR!, {recursive: true});
    writeFileSync(file(), JSON.stringify(values));
  };
  return {
    getItem: async (key: string) => read()[key] ?? null,
    setItem: async (key: string, value: string) => write({...read(), [key]: value}),
    removeItem: async (key: string) => {
      const {[key]: _, ...rest} = read();
      write(rest);
    },
  };
}
