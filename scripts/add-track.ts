// An experiment, not a feature: adds one music file to a library without importing it in rekordbox, to find
// out whether rekordbox then shows and analyzes it. See "Test: add tracks directly" in docs/roadmap.md.
// bun run add-track <library folder> <music file> <ID or title of a song rekordbox just imported>

import { randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { driveMap, openDb } from '../src/main/db.ts';
import { messageOf } from '../src/main/errors.ts';
import { runningPrograms } from '../src/main/locate.ts';
import { libraryFolder } from './library-copy.ts';

type Value = string | number | null;

const FILE_TYPES: Record<string, number> = { '.mp3': 1, '.m4a': 4, '.flac': 5, '.wav': 11, '.aif': 12, '.aiff': 12 };

// Columns that describe the library, or how rekordbox treats a new song. These are copied from the example song.
// Anything else describes that one song and starts out blank.
const COPIED = new Set(['MasterDBID', 'DeviceID', 'ContentLink', 'HotCueAutoLoad', 'ServiceID', 'DisableQuantize', 'LyricStatus',
  'ModifiedByRBM', 'DeliveryControl', 'rb_data_status', 'rb_local_data_status', 'rb_local_deleted', 'rb_local_synced']);
const blank = (v: Value): Value => (v == null ? null : typeof v === 'number' ? 0 : '');

/** Adds the file and returns the new track's ID. Does not back anything up. */
export function addTrack(dir: string, file: string, example: string): string {
  const type = FILE_TYPES[path.extname(file).toLowerCase()];
  if (type == null) throw new Error(`Not a kind of file this script knows: ${path.basename(file)}`);
  const { size } = fs.statSync(file);
  const db = openDb(path.join(dir, 'master.db'));
  try {
    return db.transaction(() => {
      const found = db.prepare<[string, string], Record<string, Value>>(`
        select * from djmdContent where (ID = ? or Title = ?) and rb_local_deleted = 0`).all(example, example);
      const from = found[0];
      if (!from || found.length > 1) throw new Error(`${found.length || 'No'} tracks have the ID or title "${example}". It has to be exactly one.`);

      const folderPath = driveMap(db).toLibrary(path.resolve(file).replaceAll('\\', '/'));
      if (db.prepare('select 1 from djmdContent where FolderPath = ? collate nocase and rb_local_deleted = 0').get(folderPath)) {
        throw new Error('That file is already in the library.');
      }
      const unused = (column: string) => {
        for (;;) {
          const id = String(randomInt(1_000_000, 2 ** 28));
          if (!db.prepare(`select 1 from djmdContent where ${column} = ?`).get(id)) return id;
        }
      };
      const usn = db.prepare<[], number>(`
        update agentRegistry set int_1 = int_1 + 1 where registry_id = 'localUpdateCount' returning int_1`).pluck().get();
      if (usn == null) throw new Error("rekordbox's change counter was not found.");
      const id = unused('ID');
      const now = new Date();
      const ts = now.toISOString().replace('T', ' ').replace('Z', ' +00:00');
      const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
      const own: Record<string, Value> = {
        ID: id, UUID: randomUUID(), MasterSongID: id, rb_file_id: unused('rb_file_id'),
        FolderPath: folderPath, FileNameL: path.basename(file), Title: path.basename(file, path.extname(file)),
        FileSize: size, FileType: type, StockDate: today, DateCreated: today,
        usn: null, rb_local_usn: usn, created_at: ts, updated_at: ts,
      };
      const row = Object.fromEntries(Object.entries(from).map(([column, v]) =>
        [column, column in own ? own[column]! : COPIED.has(column) ? v : blank(v)]));
      const columns = Object.keys(row);
      db.prepare(`insert into djmdContent (${columns.join(', ')}) values (${columns.map((c) => '@' + c).join(', ')})`).run(row);
      return id;
    }).immediate();
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  try {
    const [library, file, example] = process.argv.slice(2);
    if (!library || !file || !example) throw new Error('Usage: bun run add-track <library folder> <music file> <ID or title of an imported song>');
    const dir = libraryFolder(library);
    const open = await runningPrograms();
    if (open.length) throw new Error(`Close rekordbox first. Still running: ${open.join(', ')}.`);
    const backup = path.join(os.homedir(), 'Rekordbox Manager', 'add-track backups', new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(backup, { recursive: true });
    for (const name of ['master.db', 'master.db-wal', 'master.db-shm', 'masterPlaylists6.xml']) {
      if (fs.existsSync(path.join(dir, name))) fs.copyFileSync(path.join(dir, name), path.join(backup, name));
    }
    console.log(`Backed up to ${backup}`);
    const id = addTrack(dir, file, example);
    console.log(`Added ${path.basename(file)} as track ${id}. It has no length, artist or cover yet: this script doesn't read those.`);
  } catch (err) {
    console.error(messageOf(err));
    process.exitCode = 1;
  }
}
