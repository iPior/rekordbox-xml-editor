// The songs in the inbox folder, and where they can go.

import type { InboxReport, SongTags } from '../shared/library.ts';
import { movingFrom, type Database } from './db.ts';
import { describeFiles, filesIn } from './file-songs.ts';
import { findMusic, findPlaces, musicRoot, type SyncChoices } from './sync.ts';

/** The files that still have to be sorted. Null when there is no inbox, or it isn't there. */
export function inboxFiles(db: Database, { inbox }: SyncChoices) {
  const music = inbox && findMusic(inbox, { moving: movingFrom(db) });
  return inbox && music ? { files: filesIn(inbox, music.folders), unsupported: music.unsupported } : null;
}

export async function findInbox(db: Database, choices: SyncChoices, readTags: (file: string) => SongTags): Promise<InboxReport> {
  const root = musicRoot(db, choices);
  const found = inboxFiles(db, choices);
  const places = root ? findPlaces(db, root, choices) : null;
  return {
    folder: choices.inbox ?? null, root, connected: !!places && !!found, places: places?.places ?? [], parents: places?.parents ?? [],
    unsupported: found?.unsupported ?? 0, songs: await describeFiles(db, found?.files ?? [], readTags),
  };
}
