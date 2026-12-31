// The songs in the inbox folder: what they say about themselves, whether the library has them already, and where they can go.

import path from 'node:path';
import { inboxId, type InboxMatch, type InboxReport, type SongTags } from '../shared/library.ts';
import { findCopies, findVersions, type Song } from '../shared/duplicates.ts';
import { driveMap, movesOf, readable, type Database } from './db.ts';
import { replacedTracks } from './duplicates.ts';
import { fold, rootOf } from './files.ts';
import { findMusic, findPlaces, musicRoot, type SyncChoices } from './sync.ts';

interface TrackRow { id: string; title: string | null; artist: string | null; path: string; length: number | null }

const formatOf = (file: string) => path.posix.extname(file).slice(1).toUpperCase();

export async function findInbox(db: Database, choices: SyncChoices, readTags: (file: string) => SongTags): Promise<InboxReport> {
  const root = musicRoot(db, choices);
  const folder = choices.inbox ?? null;
  const places = root ? findPlaces(db, root, choices) : null;
  const report: InboxReport = { folder, root, connected: !!places, places: places?.places ?? [], parents: places?.parents ?? [], songs: [], unsupported: 0 };
  const music = folder && findMusic(folder);
  if (!music) return { ...report, connected: false };

  const { toDisk } = driveMap(db);
  const replaced = new Set(replacedTracks(db).map((t) => t.id));
  const tracks = db.prepare<[], TrackRow>(`
    select c.ID id, ${readable('c.Title')} title, ${readable('a.Name')} artist, c.FolderPath path, c.Length length
    from djmdContent c left join djmdArtist a on a.ID = c.ArtistID
    where c.rb_local_deleted = 0 and coalesce(c.SamplerTrackInfo, 0) = 0`).all()
    .filter((t) => rootOf(t.path)).map((t) => ({ ...t, file: toDisk(t.path) }));
  const owner = new Map(tracks.map((t) => [fold(t.file), t]));
  const filed = new Set([...movesOf(db).values()].map(fold));

  const files = [...music.folders].flatMap(([dir, names]) => names.map((name) => ({ dir, name, file: [folder, dir, name].filter(Boolean).join('/') })))
    .filter((f) => !filed.has(fold(f.file)));
  const songs: (typeof files[number] & { tags: SongTags })[] = [];
  for (const f of files) {
    try {
      songs.push({ ...f, tags: readTags(f.file) });
    } catch { /* it is still being downloaded, or it was moved just now */ }
    await new Promise(setImmediate); // keeps the window working while many files are read
  }

  const here = new Set(songs.map((s) => fold(s.file)));
  const others = tracks.filter((t) => !replaced.has(t.id) && !here.has(fold(t.file)));
  const known = new Map<string, InboxMatch>();
  const playlists = db.prepare<[string], string>(`
    select distinct p.Name from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = 0
      and p.ID not in ('100000', '200000') order by p.Name collate nocase`).pluck();
  const inInbox = new Map(songs.map((s) => [inboxId(s.file), s]));
  const inLibrary = new Map(others.map((t) => [t.id, t]));
  const describe = (id: string): InboxMatch => {
    const old = known.get(id);
    if (old) return old;
    const song = inInbox.get(id);
    const track = inLibrary.get(id);
    const file = song?.file ?? track!.file;
    const match = {
      id, name: path.posix.basename(file), format: formatOf(file), length: song?.tags.length ?? track!.length,
      inbox: !!song, playlists: song ? [] : playlists.all(id),
    };
    known.set(id, match);
    return match;
  };
  const everything: Song[] = [
    ...others.map((t) => ({ id: t.id, title: t.title, artist: t.artist, path: fold(t.file), length: t.length })),
    ...songs.map((s) => ({ id: inboxId(s.file), title: s.tags.title, artist: s.tags.artist || null, path: fold(s.file), length: s.tags.length })),
  ];
  const groupOf = (groups: Song[][]) => new Map(groups.flatMap((g) => g.filter((s) => inInbox.has(s.id)).map((s) => [s.id, g.map((x) => x.id)])));
  const copies = groupOf(findCopies(everything));
  const versions = groupOf(findVersions(everything));

  return {
    ...report, unsupported: music.unsupported,
    songs: songs.map(({ file, name, dir, tags }) => {
      const id = inboxId(file);
      const same = (copies.get(id) ?? []).filter((x) => x !== id);
      return {
        file, name, dir, contentId: owner.get(fold(file))?.id ?? null, format: formatOf(file),
        title: tags.title, artist: tags.artist, album: tags.album, genre: tags.genre, comment: tags.comment, bpm: tags.bpm, key: tags.key, length: tags.length,
        copies: same.map(describe), versions: (versions.get(id) ?? []).filter((x) => x !== id && !same.includes(x)).map(describe),
      };
    }),
  };
}
