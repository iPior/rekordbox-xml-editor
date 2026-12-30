import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Folder of the library rekordbox itself is set to use, or null. */
export function configuredLibrary(appData: string): string | null {
  try {
    const file = path.join(appData, 'Pioneer', 'rekordboxAgent', 'storage', 'options.json');
    const { options } = JSON.parse(fs.readFileSync(file, 'utf8')) as { options: [name: string, value: string][] };
    const db = options.find(([name]) => name === 'db-path')?.[1];
    return db ? path.dirname(db) : null;
  } catch {
    return null;
  }
}

export const defaultLibrary = (appData: string) => path.join(appData, 'Pioneer', 'rekordbox');
export const hasLibrary = (dir: string | null) => !!dir && fs.existsSync(path.join(dir, 'master.db'));

/** Names of open rekordbox programs that could be using the library. */
export async function runningPrograms(): Promise<string[]> {
  if (process.platform === 'win32') {
    const { stdout } = await run('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer: 1 << 24 });
    const names = stdout.split(/\r?\n/).map((l) => l.match(/^"([^"]+)"/)?.[1]).filter((n) => n != null);
    if (!names.length) throw new Error("Couldn't check whether rekordbox is closed, so nothing was changed.");
    return [...new Set(names.filter((n) => /^rekordbox(agent)?\.exe$/i.test(n)))];
  }
  const { stdout } = await run('ps', ['-axo', 'comm=']);
  return [...new Set(stdout.split('\n').map((l) => path.basename(l.trim())).filter((n) => /^rekordbox(agent)?$/i.test(n)))];
}
