import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, type Database } from '../src/main/db.ts';

/** Takes a library folder or the master.db in it. */
export function libraryFolder(given: string): string {
  const dir = path.basename(given) === 'master.db' ? path.dirname(given) : given;
  if (!fs.existsSync(path.join(dir, 'master.db'))) throw new Error(`There is no master.db in ${dir}`);
  return dir;
}

/** Copies the database out first, because even reading it can write to the files next to it. */
export function readCopy<T>(dir: string, read: (db: Database) => T): T {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rbm-read-'));
  try {
    for (const name of ['master.db', 'master.db-wal']) {
      if (fs.existsSync(path.join(dir, name))) fs.copyFileSync(path.join(dir, name), path.join(tmp, name));
    }
    const db = openDb(path.join(tmp, 'master.db'));
    try {
      return read(db);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
