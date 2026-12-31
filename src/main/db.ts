import SqliteDatabase from 'better-sqlite3-multiple-ciphers';
import type { Color, Entry, Library, MyTag, Playlist, Track, TrackTag } from '../shared/library.ts';
import { fold, rootOf } from './files.ts';
import { KEY } from './key.ts';

export type Database = SqliteDatabase.Database;

export function openDb(file: string, { readonly = false } = {}): Database {
  const db = new SqliteDatabase(file, { fileMustExist: true, readonly, timeout: 2000 });
  try {
    db.pragma(`cipher='sqlcipher'`);
    db.pragma('legacy=4');
    db.pragma(`key='${KEY}'`);
    db.prepare('select count(*) from sqlite_master').get(); // fails here if the key is wrong
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

// rekordbox keeps the drive letter a library was made with and notes which letter that drive has now.
export function driveMap(db: Database) {
  const { base, now } = db.prepare<[], { base?: string | null; now?: string | null }>(
    'select BaseDBDrive base, CurrentDBDrive now from djmdProperty').get() ?? {};
  const swap = (from?: string | null, to?: string | null) => (p: string) => (from && to && fold(p).startsWith(fold(from)) ? to + p.slice(from.length) : p);
  return { toDisk: swap(base, now), toLibrary: swap(now, base) };
}

// rekordbox 7.3 stores the names of Spotify tracks encrypted. Those are left out rather than shown scrambled.
export const readable = (column: string) => `case when ${column} like '$A7:%' then null else ${column} end`;

/** Everything the window needs, read in one go. */
export function readLibrary(db: Database): Library {
  const tracks = db.prepare<[], Omit<Track, 'folder' | 'format'> & { path: string | null }>(`
    select c.ID id, ${readable('c.Title')} title, ${readable('a.Name')} artist, ${readable('al.Name')} album, g.Name genre, k.ScaleName key,
           c.BPM / 100.0 bpm, c.Length length, c.Rating rating, c.ColorID color, c.Commnt comment,
           c.StockDate added, c.DJPlayCount plays,
           c.FolderPath like 'spotify:%' spotify, c.FolderPath path, nullif(c.ImagePath, '') cover
    from djmdContent c
    left join djmdArtist a on a.ID = c.ArtistID
    left join djmdAlbum al on al.ID = c.AlbumID
    left join djmdGenre g on g.ID = c.GenreID
    left join djmdKey k on k.ID = c.KeyID
    where c.rb_local_deleted = 0`).all().map(({ path, ...t }): Track => {
    const file = rootOf(path) ? path!.split('/') : []; // streaming tracks have no file
    const name = file.at(-1) ?? '';
    return { ...t, folder: file.at(-2) ?? null, format: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toUpperCase() : null };
  });
  const playlists = db.prepare<[], Playlist>(`
    select ID id, Name name, ParentID parentId, Attribute attribute, Seq seq
    from djmdPlaylist where rb_local_deleted = 0 order by Seq, Name`).all();
  const entries = db.prepare<[], Entry>(`
    select ID id, PlaylistID playlistId, ContentID contentId, TrackNo trackNo
    from djmdSongPlaylist where rb_local_deleted = 0 order by PlaylistID, TrackNo`).all();
  const genres = db.prepare<[], string>(`
    select Name from djmdGenre where rb_local_deleted = 0 and Name <> '' order by Name collate nocase`).pluck().all();
  const colors = db.prepare<[], Color>(`
    select ID id, Commnt name from djmdColor where rb_local_deleted = 0 order by SortKey`).all();
  const myTags = db.prepare<[], MyTag>(`
    select ID id, Name name, ParentID parentId, Attribute attribute
    from djmdMyTag where rb_local_deleted = 0 order by Seq`).all();
  const trackTags = db.prepare<[], TrackTag>(`
    select ContentID contentId, MyTagID tagId from djmdSongMyTag where rb_local_deleted = 0`).all();
  return { tracks, playlists, entries, genres, colors, myTags, trackTags };
}
