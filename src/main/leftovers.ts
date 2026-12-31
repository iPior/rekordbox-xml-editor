// Music files in the music folder that no track in rekordbox uses, and where they can go. The opposite of missing files.

import type { LeftoverReport, SongTags } from '../shared/library.ts';
import { movingFrom, type Database } from './db.ts';
import { describeFiles, filesIn } from './file-songs.ts';
import { fold } from './files.ts';
import { findMusic, findPlaces, musicRoot, tracksOf, type SyncChoices } from './sync.ts';

const same = (file: string) => fold(file.normalize('NFC'));

/** Null when the music folder isn't there. `leaving`: files that are about to move to the _Removed folder, so they don't count. */
export function leftoverFiles(db: Database, choices: SyncChoices, leaving: string[]) {
  const root = musicRoot(db, choices);
  const music = root ? findMusic(root, { ...choices, moving: movingFrom(db) }) : null;
  if (!root || !music) return null;
  const known = new Set([...tracksOf(db).map((t) => t.file), ...leaving].map(same));
  return filesIn(root, music.folders).filter((f) => !known.has(same(f.file)));
}

export async function findLeftovers(db: Database, choices: SyncChoices, leaving: string[], readTags: (file: string) => SongTags): Promise<LeftoverReport> {
  const root = musicRoot(db, choices);
  const files = leftoverFiles(db, choices, leaving);
  const places = root ? findPlaces(db, root, choices) : null;
  return {
    root, connected: !!files, places: places?.places ?? [], parents: places?.parents ?? [], songs: await describeFiles(db, files ?? [], readTags),
  };
}
