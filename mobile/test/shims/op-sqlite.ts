// @op-engineering/op-sqlite, on top of the SQLite of Node.
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const buffer = (value: unknown) =>
  value instanceof Uint8Array ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value;

export function open({name}: {name: string}) {
  const folder = join(process.env.PHONE_DIR!, 'databases');
  mkdirSync(folder, {recursive: true});
  const db = new DatabaseSync(join(folder, name));
  return {
    executeSync(sql: string, params: unknown[] = []) {
      const statement = db.prepare(sql);
      const values = params.map(value => (value instanceof ArrayBuffer ? new Uint8Array(value) : value));
      if (statement.columns().length) {
        const rows = statement.all(...(values as never[])).map(row =>
          Object.fromEntries(Object.entries(row).map(([column, value]) => [column, buffer(value)])),
        );
        return {rows, rowsAffected: 0};
      }
      return {rows: [], rowsAffected: Number(statement.run(...(values as never[])).changes)};
    },
    getDbPath: () => join(folder, name),
    close: () => db.close(),
  };
}

export type DB = ReturnType<typeof open>;
