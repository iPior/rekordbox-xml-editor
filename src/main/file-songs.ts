// Songs that are only files so far: what they say about themselves, and whether the library has them already.

import path from 'node:path';
import { findCopies, findVersions, type Song } from '../shared/duplicates.ts';
import { fileId, type FileSong, type SongMatch, type SongTags } from '../shared/library.ts';
import { readable, type Database } from './db.ts';
import { fileChecker, replacedTracks } from './duplicates.ts';
import { fold, rootOf } from './files.ts';

interface TrackRow { id: string; title: string | null; artist: string | null; path: string; length: number | null }
export interface MusicFile { file: string; name: string; dir: string }

const formatOf = (file: string) => path.posix.extname(file).slice(1).toUpperCase();

/** The files that `findMusic` found in a folder. */
export const filesIn = (root: string, folders: Map<string, string[]>): MusicFile[] =>
  [...folders].flatMap(([dir, names]) => names.map((name) => ({ dir, name, file: [root, dir, name].filter(Boolean).join('/') })));

export async function describeFiles(db: Database, files: MusicFile[], readTags: (file: string) => SongTags): Promise<FileSong[]> {
  const { toDisk, isMissing } = fileChecker(db);
  const replaced = new Set(replacedTracks(db).map((t) => t.id));
  const tracks = db.prepare<[], TrackRow>(`
    select c.ID id, ${readable('c.Title')} title, ${readable('a.Name')} artist, c.FolderPath path, c.Length length
    from djmdContent c left join djmdArtist a on a.ID = c.ArtistID
    where c.rb_local_deleted = 0 and coalesce(c.SamplerTrackInfo, 0) = 0`).all()
    .filter((t) => rootOf(t.path)).map((t) => ({ ...t, file: toDisk(t.path) }));
  const owner = new Map(tracks.map((t) => [fold(t.file), t]));

  const songs: (typeof files[number] & { tags: SongTags })[] = [];
  for (const f of files) {
    try {
      songs.push({ ...f, tags: readTags(f.file) });
    } catch { /* it is still being downloaded, or it was moved just now */ }
    await new Promise(setImmediate); // keeps the window working while many files are read
  }

  const here = new Set(songs.map((s) => fold(s.file)));
  const others = tracks.filter((t) => !replaced.has(t.id) && !here.has(fold(t.file)));
  const known = new Map<string, SongMatch>();
  const playlists = db.prepare<[string], string>(`
    select distinct p.Name from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = 0
      and p.ID not in ('100000', '200000') order by p.Name collate nocase`).pluck();
  const inList = new Map(songs.map((s) => [fileId(s.file), s]));
  const inLibrary = new Map(others.map((t) => [t.id, t]));
  const describe = (id: string): SongMatch => {
    const old = known.get(id);
    if (old) return old;
    const song = inList.get(id);
    const track = inLibrary.get(id);
    const file = song?.file ?? track!.file;
    const match = {
      id, name: path.posix.basename(file), format: formatOf(file), length: song?.tags.length ?? track!.length,
      listed: !!song, fileMissing: !!track && isMissing(track.file), playlists: song ? [] : playlists.all(id),
    };
    known.set(id, match);
    return match;
  };
  const everything: Song[] = [
    ...others.map((t) => ({ id: t.id, title: t.title, artist: t.artist, path: fold(t.file), length: t.length })),
    ...songs.map((s) => ({ id: fileId(s.file), title: s.tags.title, artist: s.tags.artist || null, path: fold(s.file), length: s.tags.length })),
  ];
  const groupOf = (groups: Song[][]) => new Map(groups.flatMap((g) => g.filter((s) => inList.has(s.id)).map((s) => [s.id, g.map((x) => x.id)])));
  const copies = groupOf(findCopies(everything));
  const versions = groupOf(findVersions(everything));

  return songs.map(({ file, name, dir, tags }) => {
    const id = fileId(file);
    const same = (copies.get(id) ?? []).filter((x) => x !== id);
    return {
      file, name, dir, contentId: owner.get(fold(file))?.id ?? null, format: formatOf(file),
      title: tags.title, artist: tags.artist, album: tags.album, genre: tags.genre, comment: tags.comment, bpm: tags.bpm, key: tags.key, length: tags.length,
      copies: same.map(describe), versions: (versions.get(id) ?? []).filter((x) => x !== id && !same.includes(x)).map(describe),
    };
  });
}
