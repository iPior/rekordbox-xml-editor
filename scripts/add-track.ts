// An experiment, not a feature: adds one music file to a library without importing it in rekordbox, to find
// out whether rekordbox then shows and analyzes it. See "Test: add tracks directly" in docs/roadmap.md.
// bun run add-track <library folder> <music file>

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { driveMap, openDb } from '../src/main/db.ts';
import { messageOf } from '../src/main/errors.ts';
import { runningPrograms } from '../src/main/locate.ts';
import { newId, ownerValues, songValues } from '../src/main/new-song.ts';
import { FILE_TYPES, readTags } from '../src/main/tags.ts';
import { libraryFolder } from './library-copy.ts';

/** Adds the file and returns the new track's ID. Does not back anything up. */
export function addTrack(dir: string, file: string): string {
  if (!FILE_TYPES[path.extname(file).toLowerCase()]) throw new Error(`Not a kind of file this script knows: ${path.basename(file)}`);
  const db = openDb(path.join(dir, 'master.db'));
  try {
    const folderPath = driveMap(db).toLibrary(path.resolve(file).replaceAll('\\', '/'));
    const usn = db.prepare<[], number>("select int_1 + 1 from agentRegistry where registry_id = 'localUpdateCount'").pluck().get();
    const ts = new Date().toISOString().replace('T', ' ').replace('Z', ' +00:00');
    const id = newId(db, 'djmdContent');
    const row = {
      ...songValues(file, readTags(file)), ...ownerValues(db), ID: id, MasterSongID: id, UUID: randomUUID(), FolderPath: folderPath,
      rb_data_status: 0, rb_local_data_status: 0, rb_local_deleted: 0, rb_local_synced: 0, usn: null, rb_local_usn: usn ?? null, created_at: ts, updated_at: ts,
    };
    db.transaction(() => {
      if (usn == null) throw new Error("rekordbox's change counter was not found.");
      if (db.prepare('select 1 from djmdContent where FolderPath = ? collate nocase and rb_local_deleted = 0').get(folderPath)) throw new Error('That file is already in the library.');
      db.prepare("update agentRegistry set int_1 = ? where registry_id = 'localUpdateCount'").run(usn);
      const columns = Object.keys(row);
      db.prepare(`insert into djmdContent (${columns.join(', ')}) values (${columns.map((c) => '@' + c).join(', ')})`).run(row);
    }).immediate();
    return id;
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  try {
    const [library, file] = process.argv.slice(2);
    if (!library || !file) throw new Error('Usage: bun run add-track <library folder> <music file>');
    const dir = libraryFolder(library);
    const open = await runningPrograms();
    if (open.length) throw new Error(`Close rekordbox first. Still running: ${open.join(', ')}.`);
    const backup = path.join(os.homedir(), 'Rekordbox Manager', 'add-track backups', new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(backup, { recursive: true });
    for (const name of ['master.db', 'master.db-wal', 'master.db-shm', 'masterPlaylists6.xml']) {
      if (fs.existsSync(path.join(dir, name))) fs.copyFileSync(path.join(dir, name), path.join(backup, name));
    }
    console.log(`Backed up to ${backup}`);
    const id = addTrack(dir, file);
    console.log(`Added ${path.basename(file)} as track ${id}. It has no artist, album or genre: use Sync in the app for those.`);
  } catch (err) {
    console.error(messageOf(err));
    process.exitCode = 1;
  }
}
