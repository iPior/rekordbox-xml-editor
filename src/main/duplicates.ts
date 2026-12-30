// Finds tracks that are the same song, and what is known about each, to choose which one to keep.

import fs from 'node:fs';
import path from 'node:path';
import { compareCopies, findCopies, findVersions } from '../shared/duplicates.ts';
import type { Copy, DuplicateGroup, DuplicateReport } from '../shared/library.ts';
import { driveMap, readable, type Database } from './db.ts';
import { fold, rootOf } from './files.ts';

/** The My Tag that replaced tracks get, so they can be found and removed in rekordbox. */
export const DUPLICATE_TAG = 'Duplicate';

interface TrackRow {
  id: string;
  title: string | null;
  artist: string | null;
  path: string;
  length: number | null;
  type: number | null;
  bitrate: number | null;
  rating: number | null;
  added: string | null;
  usn: number | null;
}

const ALAC = 6; // rekordbox's number for lossless audio in an .m4a file

/** Tells whether files are gone. Unknown counts as no, so a disconnected drive doesn't look like lost music. */
export function fileChecker(db: Database) {
  const { toDisk } = driveMap(db);
  const drives = new Map<string, boolean>();
  const isMissing = (file: string) => {
    const root = rootOf(file) ?? '/';
    if (!drives.has(root)) drives.set(root, fs.existsSync(root));
    return !!drives.get(root) && !fs.existsSync(file);
  };
  return { toDisk, isMissing };
}

/** `dismissed` holds groups of track IDs that were marked as not duplicates. */
export function findDuplicates(db: Database, dismissed: string[][]): DuplicateReport {
  // Tracks that were replaced stay in the library until they are removed in rekordbox.
  const rows = db.prepare<[string], TrackRow>(`
    select c.ID id, ${readable('c.Title')} title, ${readable('a.Name')} artist, c.FolderPath path, c.Length length,
           c.FileType type, c.BitRate bitrate, c.Rating rating, c.StockDate added, c.usn usn
    from djmdContent c left join djmdArtist a on a.ID = c.ArtistID
    where c.rb_local_deleted = 0 and not exists (
      select 1 from djmdSongMyTag s join djmdMyTag t on t.ID = s.MyTagID
      where s.ContentID = c.ID and s.rb_local_deleted = 0 and t.rb_local_deleted = 0 and t.Name = ? collate nocase)
    order by c.Title collate nocase, c.ID`).all(DUPLICATE_TAG)
    .filter((t) => rootOf(t.path));
  const songs = rows.map((t) => ({ ...t, id: String(t.id), path: fold(t.path), row: t }));

  const playlists = db.prepare<[string], string>(`
    select distinct p.Name from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = 0
      and p.ID not in ('100000', '200000') order by p.Name collate nocase`).pluck();
  const cues = db.prepare<[string], string>(`
    select distinct Kind || '@' || InMsec from djmdCue where ContentID = ? and rb_local_deleted = 0`).pluck();
  const tags = db.prepare<[string], string>(`
    select distinct t.Name from djmdSongMyTag s join djmdMyTag t on t.ID = s.MyTagID
    where s.ContentID = ? and s.rb_local_deleted = 0 and t.rb_local_deleted = 0 order by t.Name collate nocase`).pluck();
  const { toDisk, isMissing } = fileChecker(db);
  const known = new Map<string, Copy>();
  const describe = ({ id, row: t }: (typeof songs)[number]): Copy => {
    const had = known.get(id);
    if (had) return had;
    const file = toDisk(t.path);
    const format = path.posix.extname(file).slice(1).toUpperCase();
    const copy: Copy = {
      id, title: t.title, artist: t.artist, file, fileMissing: isMissing(file), format,
      lossless: ['FLAC', 'WAV', 'AIFF', 'AIF'].includes(format) || t.type === ALAC,
      bitrate: t.bitrate || null, length: t.length, cues: cues.all(id), rating: t.rating, tags: tags.all(id),
      added: t.added, playlists: playlists.all(id), synced: t.usn != null,
    };
    known.set(id, copy);
    return copy;
  };
  const toGroup = (group: typeof songs): DuplicateGroup => {
    const copies = group.map(describe).sort(compareCopies);
    return { key: copies.map((c) => c.id).sort().join(' '), copies };
  };

  const marks = dismissed.map((ids) => new Set(ids));
  const isDismissed = (g: DuplicateGroup) => marks.some((ids) => g.copies.every((c) => ids.has(c.id)));

  const allCopies = findCopies(songs).map(toGroup);
  const copies = allCopies.filter((g) => !isDismissed(g));
  // Next to other versions, a song that has copies is shown once. The copies have their own list.
  const spare = new Set(copies.flatMap((g) => g.copies.slice(1).map((c) => c.id)));
  const allVersions = findVersions(songs).map((g) => g.filter((s) => !spare.has(s.id))).filter((g) => g.length > 1).map(toGroup);
  const versions = allVersions.filter((g) => !isDismissed(g));
  const hidden = new Map([...allCopies, ...allVersions].filter(isDismissed).map((g) => [g.key, g]));
  return { copies, versions, dismissed: [...hidden.values()] };
}
