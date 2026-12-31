// Finds tracks that are the same song, and what is known about each, to choose which one to keep.

import fs from 'node:fs';
import path from 'node:path';
import { compareCopies, DUPLICATE_TAG, findCopies, findVersions, wasReplaced } from '../shared/duplicates.ts';
import type { Copy, DuplicateGroup, DuplicateReport } from '../shared/library.ts';
import { driveMap, readable, type Database } from './db.ts';
import { fold, rootOf } from './files.ts';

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

/** What rekordbox calls the memory cue it puts on the first beat by itself. It isn't work that could be lost. */
const AUTO_CUE = '1.1Bars';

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

/** Tracks another one was used instead of. */
export function replacedTracks(db: Database) {
  return db.prepare<[string], { id: string; path: string | null }>(`
    select distinct c.ID id, c.FolderPath path from djmdContent c join djmdSongMyTag s on s.ContentID = c.ID join djmdMyTag t on t.ID = s.MyTagID
    where c.rb_local_deleted = 0 and s.rb_local_deleted = 0 and t.rb_local_deleted = 0 and t.Name = ? collate nocase`).all(DUPLICATE_TAG);
}

/** `dismissed` holds groups of track IDs that were marked as not duplicates. */
export function findDuplicates(db: Database, dismissed: string[][]): DuplicateReport {
  // Tracks that were replaced stay in the library until they are removed in rekordbox. They only show when a playlist
  // still uses them.
  const replaced = new Set(replacedTracks(db).map((t) => t.id));
  // The sounds that come with rekordbox's sampler are in there too, some of them twice.
  const rows = db.prepare<[], TrackRow>(`
    select c.ID id, ${readable('c.Title')} title, ${readable('a.Name')} artist, c.FolderPath path, c.Length length,
           c.FileType type, c.BitRate bitrate, c.Rating rating, c.StockDate added, c.usn usn
    from djmdContent c left join djmdArtist a on a.ID = c.ArtistID
    where c.rb_local_deleted = 0 and coalesce(c.SamplerTrackInfo, 0) = 0
    order by c.Title collate nocase, c.ID`).all();

  const playlists = db.prepare<[string], string>(`
    select distinct p.Name from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = 0
      and p.ID not in ('100000', '200000') order by p.Name collate nocase`).pluck();
  const everything = rows.filter((t) => rootOf(t.path)).map((t) => ({ ...t, id: String(t.id), path: fold(t.path), row: t }));
  const unused = new Set(everything.filter((t) => replaced.has(t.id) && !playlists.get(t.id)).map((t) => t.id));
  const songs = everything.filter((t) => !unused.has(t.id));
  const cues = db.prepare<[string], string>(`
    select distinct Kind || '@' || InMsec from djmdCue
    where ContentID = ? and rb_local_deleted = 0 and not (Kind = 0 and coalesce(Comment, '') = '${AUTO_CUE}')`).pluck();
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
  const again = (a: DuplicateGroup, b: DuplicateGroup) => Number(b.copies.some(wasReplaced)) - Number(a.copies.some(wasReplaced));
  copies.sort(again);
  versions.sort(again);

  // The ones that can go, each with the tracks that may be used instead. Copies say more than other versions.
  const done = new Map<string, typeof songs>();
  for (const group of unused.size ? [...findCopies(everything), ...findVersions(everything)] : []) {
    const others = group.filter((s) => !replaced.has(s.id));
    const gone = group.filter((s) => unused.has(s.id));
    if (!others.length || !gone.length) continue;
    done.set(gone[0]!.id, [...others, ...gone]);
    gone.forEach((s) => unused.delete(s.id));
  }
  return { copies, versions, dismissed: [...hidden.values()], replaced: [...done.values()].map(toGroup) };
}
