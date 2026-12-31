// Every edit is a small, self-contained operation. buildOp() turns a request from the window into
// one, choosing any new IDs up front, so replaying it on another copy gives an identical result.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SongTags } from '../shared/library.ts';
import type { EditInputs, EditType } from '../shared/messages.ts';
import { driveMap, noteMove, type Database } from './db.ts';
import { DUPLICATE_TAG } from '../shared/duplicates.ts';
import { fileChecker } from './duplicates.ts';
import { fail } from './errors.ts';
import { hasMoved, type FileMove } from './file-moves.ts';
import { fold, rootOf } from './files.ts';
import { findMissing } from './missing.ts';
import { newId, ownerValues, songValues } from './new-song.ts';
import type { PlaylistChanges } from './playlist-xml.ts';

/* ---- what is stored for each pending change; saved to disk, so keep old ones readable ---- */

interface NewIds { id: string; uuid: string }
interface NewLink extends NewIds { contentId: string }
interface Named extends NewIds { name: string } // the IDs are only used when the library doesn't have that name yet
type Values = Record<string, string | number | null>;

interface NewSong extends NewIds { values: Values; names: { artist: Named | null; album: Named | null; genre: Named | null } }

interface OpArgs {
  createPlaylist: NewIds & { name: string; parentId: string; folder: boolean };
  renamePlaylist: { id: string; name: string };
  movePlaylist: { id: string; parentId: string; beforeId: string | null };
  deletePlaylist: { id: string };
  addTracks: { playlistId: string; rows: NewLink[] };
  removeTracks: { playlistId: string; entryIds: string[] };
  moveTracks: { playlistId: string; entryIds: string[]; toId: string; rows: NewLink[] }; // rows: the ones that aren't there yet
  reorderTracks: { playlistId: string; entryIds: string[]; beforeId: string | null };
  setTrackField: { contentIds: string[] } & (
    | { field: 'rating'; value: number }
    | { field: 'color' | 'comment'; value: string }
    | { field: 'genre'; value: string; genre: NewIds });
  createTag: NewIds & { name: string; categoryId: string };
  addTag: { tagId: string; rows: NewLink[] };
  removeTag: { tagId: string; contentIds: string[] };
  reconnectTracks: {
    moves: { id: string; from: string; to: string; file: string }[];
    swaps: { from: string; to: string }[];
  };
  mergeTracks: {
    tagId: string; // the "Duplicate" tag
    newTag: OpArgs['createTag'] | null; // set when the library doesn't have that tag yet
    merges: { keepId: string; replaced: NewLink[]; tags: (NewIds & { tagId: string })[] }[];
    removes?: { id: string; from: string }[]; // the replaced tracks with their files, when they also leave the library
  };
  syncSongs: {
    adds: (NewSong & { file: string })[];
    moves: OpArgs['reconnectTracks']['moves'];
    leaves: { playlistId: string; contentId: string }[];
    places: { playlistId: string; rows: NewLink[] }[];
  };
  fileSongs: {
    files: FileMove[]; // moved right before the library is written
    adds: NewSong[];
    moves: { id: string; from: string; to: string }[]; // songs that rekordbox had already
    newPlaylist: OpArgs['createPlaylist'] | null;
    playlistId: string;
    rows: NewLink[];
  };
  removeSongs: { files: FileMove[] };
}

export interface Op<T extends EditType = EditType> {
  type: T;
  args: OpArgs[T];
  label: string;
  ts: string;
}

/* ---- the parts of rekordbox's tables that are read here ---- */

interface Synced { usn: number | null }
interface Rows {
  djmdContent: Synced & { ID: string; Title: string | null; FolderPath: string | null; Rating: number | null };
  djmdPlaylist: Synced & { ID: string; Name: string; Attribute: number; ParentID: string };
  djmdMyTag: Synced & { ID: string; Name: string; Attribute: number };
  djmdColor: Synced & { ID: string; Commnt: string };
}
type Song = Synced & { ID: string; TrackNo: number };
type Sibling = { ID: string; Seq: number | null; usn?: number | null };

const PROTECTED_PLAYLISTS = new Set(['100000', '200000']); // created and managed by rekordbox
const PLAYLIST = 0;
const FOLDER = 1;

const timestamp = () => new Date().toISOString().replace('T', ' ').replace('Z', ' +00:00');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function cleanName(name: string): string {
  const s = String(name ?? '').trim();
  if (!s) fail('A name is required.');
  if (s.length > 255) fail('That name is too long.');
  return s;
}

function idList(ids: string[]): string[] {
  if (!Array.isArray(ids) || !ids.length) fail('Nothing is selected.');
  return [...new Set(ids.map(String))];
}

/* ---- lookups that also enforce what may be edited ---- */

function row<T extends keyof Rows>(db: Database, table: T, id: string, what: string): Rows[T] {
  const r = db.prepare<[string], Rows[T]>(`select * from ${table} where ID = ? and rb_local_deleted = 0`).get(String(id));
  return r ?? fail(`${what} no longer exists.`);
}

// Rows with a "usn" have been through Cloud Library Sync, which has its own rules for changes.
function local<R extends { usn?: number | null }>(r: R, what: string): R {
  if (r.usn != null) fail(`${what} is managed by Cloud Library Sync, so it can't be edited here.`);
  return r;
}

const getTrack = (db: Database, id: string) => local(row(db, 'djmdContent', id, 'A selected track'), 'A selected track');

function getPlaylist(db: Database, id: string) {
  const p = row(db, 'djmdPlaylist', id, 'That playlist');
  if (PROTECTED_PLAYLISTS.has(p.ID)) fail(`"${p.Name}" is managed by rekordbox, so it can't be edited here.`);
  return local(p, `"${p.Name}"`);
}

function getTrackPlaylist(db: Database, id: string) {
  const p = getPlaylist(db, id);
  if (p.Attribute !== PLAYLIST) fail(`"${p.Name}" is not a regular playlist.`);
  return p;
}

function checkParent(db: Database, id: string) {
  if (id !== 'root' && getPlaylist(db, id).Attribute !== FOLDER) fail('Playlists can only go inside folders.');
}

const siblings = (db: Database, parentId: string) => db.prepare<[string], Sibling>(`
  select ID, Seq, usn from djmdPlaylist where ParentID = ? and rb_local_deleted = 0 order by Seq, Name`).all(parentId);

const songs = (db: Database, playlistId: string) => db.prepare<[string], Song>(`
  select ID, TrackNo, usn from djmdSongPlaylist
  where PlaylistID = ? and rb_local_deleted = 0 order by TrackNo`).all(playlistId);

/* ---- the edits themselves ---- */

interface Context {
  db: Database;
  usn: number;
  ts: string;
  playlists: PlaylistChanges;
}

// Notes which playlists masterPlaylists6.xml must catch up on. `timeOnly` is for changes that
// rekordbox records there as a new timestamp and nothing else.
function touch(c: Context, id: string, timeOnly = false) {
  if (id === 'root') return;
  c.playlists.set(id, { ts: c.ts, timeOnly: timeOnly && (c.playlists.get(id)?.timeOnly ?? true) });
}

function insert(c: Context, table: string, values: Values) {
  const all: Values = { ...values, rb_local_usn: c.usn, created_at: c.ts, updated_at: c.ts };
  const keys = Object.keys(all);
  c.db.prepare(`insert into ${table} (${keys.join(', ')}) values (${keys.map((k) => '@' + k).join(', ')})`).run(all);
}

/** The ID of an artist, album or genre, which is added when it is new. */
function idOf(c: Context, table: 'djmdArtist' | 'djmdAlbum' | 'djmdGenre', { name, id, uuid }: Named): string {
  const old = c.db.prepare<[string], string>(`select ID from ${table} where Name = ? and rb_local_deleted = 0`).pluck().get(name);
  if (!old) insert(c, table, { ID: id, Name: name, UUID: uuid, ...(table === 'djmdAlbum' && { Compilation: 0 }) });
  return old ?? id;
}

function renumberSongs(c: Context, ordered: Song[]) {
  const set = c.db.prepare('update djmdSongPlaylist set TrackNo = ?, rb_local_usn = ?, updated_at = ? where ID = ?');
  ordered.forEach((s, i) => {
    if (s.TrackNo !== i + 1) set.run(i + 1, c.usn, c.ts, local(s, 'A playlist entry').ID);
  });
}

function placePlaylist(c: Context, id: string, parentId: string, beforeId: string | null) {
  const order = siblings(c.db, parentId).filter((s) => s.ID !== id);
  const at = beforeId == null ? order.length : order.findIndex((s) => s.ID === beforeId);
  if (at < 0) fail('The playlist it was placed next to no longer exists.');
  order.splice(at, 0, { ID: id, Seq: null });
  const set = c.db.prepare('update djmdPlaylist set Seq = ?, rb_local_usn = ?, updated_at = ? where ID = ?');
  order.forEach((s, i) => {
    if (s.Seq === i + 1) return;
    set.run(i + 1, c.usn, c.ts, local(s, 'A playlist').ID);
    touch(c, s.ID);
  });
}

/** Every playlist with one track gets the other one in its place, or just loses it if it has both. */
function useInstead(c: Context, from: string, to: string) {
  row(c.db, 'djmdContent', to, 'A replacement track');
  const has = c.db.prepare('select 1 from djmdSongPlaylist where PlaylistID = ? and ContentID = ? and rb_local_deleted = 0');
  const entries = c.db.prepare<[string], Synced & { ID: string; PlaylistID: string }>(`
    select s.ID, s.PlaylistID, s.usn from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = ${PLAYLIST}`).all(from);
  for (const s of entries) {
    if (PROTECTED_PLAYLISTS.has(s.PlaylistID)) continue;
    getTrackPlaylist(c.db, s.PlaylistID);
    local(s, 'A playlist entry');
    if (has.get(s.PlaylistID, to)) {
      c.db.prepare('delete from djmdSongPlaylist where ID = ?').run(s.ID);
      renumberSongs(c, songs(c.db, s.PlaylistID));
    } else c.db.prepare('update djmdSongPlaylist set ContentID = ?, rb_local_usn = ?, updated_at = ? where ID = ?').run(to, c.usn, c.ts, s.ID);
    touch(c, s.PlaylistID, true);
  }
}

/** Takes a track out of the library, after its playlists got the other one. Its history and sampler slots get that one too. */
function removeTrack(c: Context, id: string, keepId: string) {
  for (const table of ['djmdSongHistory', 'djmdSongSampler']) {
    c.db.prepare(`update ${table} set ContentID = ?, rb_local_usn = ?, updated_at = ? where ContentID = ?`).run(keepId, c.usn, c.ts, id);
  }
  const lists = c.db.prepare<[string], string>('select distinct PlaylistID from djmdSongPlaylist where ContentID = ?').pluck().all(id);
  const tables = c.db.prepare<[], string>(`
    select m.name from sqlite_master m join pragma_table_info(m.name) p where m.type = 'table' and p.name = 'ContentID'`).pluck().all();
  for (const table of tables) c.db.prepare(`delete from "${table}" where ContentID = ?`).run(id);
  c.db.prepare('delete from djmdContent where ID = ?').run(id);
  for (const list of lists) renumberSongs(c, songs(c.db, list)); // only the ones rekordbox manages are left
}

function addSong(c: Context, { id, uuid, values, names }: NewSong) {
  if (c.db.prepare('select 1 from djmdContent where FolderPath = ? collate nocase and rb_local_deleted = 0').get(values.FolderPath)) {
    fail(`"${values.Title}" is already in the library.`);
  }
  insert(c, 'djmdContent', {
    ...values, ...ownerValues(c.db), ID: id, MasterSongID: id, UUID: uuid,
    ArtistID: names.artist && idOf(c, 'djmdArtist', names.artist),
    AlbumID: names.album && idOf(c, 'djmdAlbum', names.album),
    GenreID: names.genre && idOf(c, 'djmdGenre', names.genre),
  });
}

/** Points a track at the new place of its file. */
function relocate(c: Context, { id, from, to }: { id: string; from: string; to: string }) {
  const t = getTrack(c.db, id);
  if (t.FolderPath !== from) fail(`"${t.Title}" has been given another file since.`);
  if (c.db.prepare('select 1 from djmdContent where FolderPath = ? and rb_local_deleted = 0').get(to)) fail(`The file for "${t.Title}" is used by another track now.`);
  // Relocate in rekordbox 7.3 changes these same columns and also sets the file ID to 0.
  c.db.prepare(`
    update djmdContent set FolderPath = ?, rb_file_id = '0', rb_local_usn = ?, updated_at = ? where ID = ?`).run(to, c.usn, c.ts, t.ID);
  return t;
}

const handlers: { [T in EditType]: (c: Context, args: OpArgs[T]) => void } = {
  createPlaylist(c, { id, uuid, name, parentId, folder }) {
    checkParent(c.db, parentId);
    insert(c, 'djmdPlaylist', {
      ID: id, Seq: null, Name: name, Attribute: folder ? FOLDER : PLAYLIST, ParentID: parentId, UUID: uuid,
    });
    placePlaylist(c, id, parentId, null);
    touch(c, id);
    touch(c, parentId, true);
  },

  renamePlaylist(c, { id, name }) {
    getPlaylist(c.db, id);
    c.db.prepare('update djmdPlaylist set Name = ?, rb_local_usn = ?, updated_at = ? where ID = ?')
      .run(name, c.usn, c.ts, id);
    touch(c, id);
  },

  movePlaylist(c, { id, parentId, beforeId }) {
    getPlaylist(c.db, id);
    checkParent(c.db, parentId);
    for (let p = parentId; p !== 'root'; p = row(c.db, 'djmdPlaylist', p, 'A parent folder').ParentID) {
      if (p === id) fail("A folder can't be moved inside itself.");
    }
    c.db.prepare('update djmdPlaylist set ParentID = ?, rb_local_usn = ?, updated_at = ? where ID = ?')
      .run(parentId, c.usn, c.ts, id);
    placePlaylist(c, id, parentId, beforeId);
    touch(c, id);
  },

  deletePlaylist(c, { id }) {
    const remove = (pid: string) => {
      getPlaylist(c.db, pid);
      for (const child of siblings(c.db, pid)) remove(child.ID);
      songs(c.db, pid).forEach((s) => local(s, 'A playlist entry'));
      c.db.prepare('delete from djmdSongPlaylist where PlaylistID = ?').run(pid);
      c.db.prepare('delete from djmdPlaylist where ID = ?').run(pid);
      touch(c, pid);
    };
    remove(id);
  },

  addTracks(c, { playlistId, rows }) {
    getTrackPlaylist(c.db, playlistId);
    let no = songs(c.db, playlistId).length;
    for (const r of rows) {
      row(c.db, 'djmdContent', r.contentId, 'A selected track');
      insert(c, 'djmdSongPlaylist', {
        ID: r.id, PlaylistID: playlistId, ContentID: r.contentId, TrackNo: ++no, UUID: r.uuid,
      });
    }
    touch(c, playlistId, true);
  },

  removeTracks(c, { playlistId, entryIds }) {
    getTrackPlaylist(c.db, playlistId);
    const gone = new Set(entryIds);
    const all = songs(c.db, playlistId);
    const removing = all.filter((s) => gone.has(s.ID));
    if (removing.length !== gone.size) fail('Some of those tracks are no longer in the playlist.');
    const del = c.db.prepare('delete from djmdSongPlaylist where ID = ?');
    removing.forEach((s) => del.run(local(s, 'A playlist entry').ID));
    renumberSongs(c, all.filter((s) => !gone.has(s.ID)));
    touch(c, playlistId, true);
  },

  moveTracks(c, { playlistId, entryIds, toId, rows }) {
    if (rows.length) handlers.addTracks(c, { playlistId: toId, rows });
    handlers.removeTracks(c, { playlistId, entryIds });
  },

  reorderTracks(c, { playlistId, entryIds, beforeId }) {
    getTrackPlaylist(c.db, playlistId);
    const moving = new Set(entryIds);
    const all = songs(c.db, playlistId);
    const moved = all.filter((s) => moving.has(s.ID));
    const rest = all.filter((s) => !moving.has(s.ID));
    if (moved.length !== moving.size) fail('Some of those tracks are no longer in the playlist.');
    const at = beforeId == null ? rest.length : rest.findIndex((s) => s.ID === beforeId);
    if (at < 0) fail('The track it was placed next to is no longer in the playlist.');
    rest.splice(at, 0, ...moved);
    renumberSongs(c, rest);
    touch(c, playlistId, true);
  },

  setTrackField(c, args) {
    const column = { rating: 'Rating', color: 'ColorID', comment: 'Commnt', genre: 'GenreID' }[args.field];
    let v: string | number | null = args.value;
    if (args.field === 'genre' && args.value) {
      v = idOf(c, 'djmdGenre', { ...args.genre, name: args.value });
    } else if (args.field === 'genre') v = null;
    const set = c.db.prepare(`
      update djmdContent set ${column} = ?, rb_local_usn = ?, updated_at = ?
      where ID = ? and ${column} is not ?`);
    for (const id of args.contentIds) set.run(v, c.usn, c.ts, getTrack(c.db, id).ID, v);
  },

  createTag(c, { id, uuid, name, categoryId }) {
    if (row(c.db, 'djmdMyTag', categoryId, 'That tag category').Attribute !== 1) fail('Tags must go inside a category.');
    const seq = c.db.prepare<[string], number>('select coalesce(max(Seq), 0) + 1 from djmdMyTag where ParentID = ?').pluck().get(categoryId) ?? 1;
    insert(c, 'djmdMyTag', { ID: id, Seq: seq, Name: name, Attribute: 0, ParentID: categoryId, UUID: uuid });
  },

  addTag(c, { tagId, rows }) {
    if (row(c.db, 'djmdMyTag', tagId, 'That tag').Attribute !== 0) fail("A category can't be used as a tag.");
    const has = c.db.prepare('select 1 from djmdSongMyTag where MyTagID = ? and ContentID = ? and rb_local_deleted = 0');
    for (const r of rows) {
      getTrack(c.db, r.contentId);
      if (has.get(tagId, r.contentId)) continue;
      insert(c, 'djmdSongMyTag', { ID: r.id, MyTagID: tagId, ContentID: r.contentId, UUID: r.uuid });
    }
  },

  removeTag(c, { tagId, contentIds }) {
    row(c.db, 'djmdMyTag', tagId, 'That tag');
    const get = c.db.prepare<[string, string], Synced & { ID: string }>('select ID, usn from djmdSongMyTag where MyTagID = ? and ContentID = ? and rb_local_deleted = 0');
    const del = c.db.prepare('delete from djmdSongMyTag where ID = ?');
    for (const cid of contentIds) for (const s of get.all(tagId, cid)) del.run(local(s, 'A tag').ID);
  },

  // moves: the track gets its file's new place. swaps: playlists use another track that has the same file.
  reconnectTracks(c, { moves, swaps }) {
    for (const m of moves) {
      const t = relocate(c, m);
      if (!fs.existsSync(m.file)) fail(`The file for "${t.Title}" is no longer at ${m.file}.`);
    }
    for (const { from, to } of swaps) useInstead(c, from, to);
  },

  mergeTracks(c, { tagId, newTag, merges, removes }) {
    if (newTag) handlers.createTag(c, newTag);
    const { toDisk } = driveMap(c.db);
    const rate = c.db.prepare('update djmdContent set Rating = ?, rb_local_usn = ?, updated_at = ? where ID = ?');
    for (const { keepId, replaced, tags } of merges) {
      const keep = getTrack(c.db, keepId);
      const rating = Math.max(...replaced.map((r) => getTrack(c.db, r.contentId).Rating ?? 0));
      if (!keep.Rating && rating) rate.run(rating, c.usn, c.ts, keep.ID);
      for (const { tagId, ...ids } of tags) handlers.addTag(c, { tagId, rows: [{ ...ids, contentId: keep.ID }] });
      for (const r of replaced) useInstead(c, r.contentId, keep.ID);
      if (!removes) handlers.addTag(c, { tagId, rows: replaced });
      else if (rootOf(keep.FolderPath) && !fs.existsSync(toDisk(keep.FolderPath!))) fail(`The file for "${keep.Title}" can't be found, so its duplicate stays.`);
    }
    const mergedInto = new Map(merges.flatMap((m) => m.replaced.map((r) => [r.contentId, m.keepId])));
    for (const { id, from } of removes ?? []) {
      const t = getTrack(c.db, id);
      if ((t.FolderPath ?? '') !== from) fail(`"${t.Title}" has been given another file since.`);
      removeTrack(c, id, mergedInto.get(id)!);
    }
  },

  syncSongs(c, { adds, moves, leaves, places }) {
    for (const { file, ...song } of adds) {
      if (!fs.existsSync(file)) fail(`"${song.values.Title}" is no longer at ${file}.`);
      addSong(c, song);
    }
    handlers.reconnectTracks(c, { moves, swaps: [] });
    for (const { playlistId, contentId } of leaves) {
      const entryIds = c.db.prepare<[string, string], string>(`
        select ID from djmdSongPlaylist where PlaylistID = ? and ContentID = ? and rb_local_deleted = 0`).pluck().all(playlistId, contentId);
      if (entryIds.length) handlers.removeTracks(c, { playlistId, entryIds });
    }
    for (const place of places) handlers.addTracks(c, place);
  },

  fileSongs(c, { files, adds, moves, newPlaylist, playlistId, rows }) {
    const waiting = files.filter((f) => !hasMoved(f));
    if (newPlaylist) handlers.createPlaylist(c, newPlaylist);
    for (const song of adds) addSong(c, song);
    for (const m of moves) relocate(c, m);
    if (rows.length) handlers.addTracks(c, { playlistId, rows });
    for (const { from, to } of waiting) noteMove(c.db, from, to);
  },

  // Only moves files, so the library stays as it is.
  removeSongs(c, { files }) {
    for (const { from, to } of files.filter((f) => !hasMoved(f))) noteMove(c.db, from, to);
  },
};

/** The files that a change moves, right before the library is written. */
export const filesOf = (op: Op): FileMove[] => (op.type === 'fileSongs' || op.type === 'removeSongs' ? (op as Op<'fileSongs' | 'removeSongs'>).args.files : []);

/** Runs one operation inside the caller's transaction. Adds changed playlists to the `playlists` map. */
export function runOp<T extends EditType>(db: Database, op: Op<T>, playlists: PlaylistChanges) {
  if (op.type === 'removeSongs') return handlers[op.type]({ db, usn: 0, ts: op.ts, playlists }, op.args); // not a change to count
  const usn = db.prepare<[], number>(`
    update agentRegistry set int_1 = int_1 + 1 where registry_id = 'localUpdateCount' returning int_1`).pluck().get();
  if (usn == null || !Number.isInteger(usn)) fail("rekordbox's change counter was not found, so nothing was saved.");
  handlers[op.type]({ db, usn, ts: op.ts, playlists }, op.args);
}

/* ---- requests from the window -> operations ---- */

const withIds = (ids: string[]): NewLink[] => ids.map((contentId) => ({ id: randomUUID(), uuid: randomUUID(), contentId }));

/** Gives songs that share an artist, album or genre the same one. */
function namer(db: Database) {
  const known = { djmdArtist: new Map<string, Named>(), djmdAlbum: new Map<string, Named>(), djmdGenre: new Map<string, Named>() };
  const named = (table: keyof typeof known, name: string): Named | null => {
    if (!name) return null;
    const old = known[table].get(name) ?? { id: newId(db, table), uuid: randomUUID(), name };
    known[table].set(name, old);
    return old;
  };
  return (tags: SongTags): NewSong['names'] => ({ artist: named('djmdArtist', tags.artist), album: named('djmdAlbum', tags.album), genre: named('djmdGenre', tags.genre) });
}

const builders: { [T in EditType]: (db: Database, input: EditInputs[T]) => [args: OpArgs[T], label: string] } = {
  createPlaylist(db, { name, parentId = 'root', folder = false }) {
    const n = cleanName(name);
    return [{ id: newId(db, 'djmdPlaylist'), uuid: randomUUID(), name: n, parentId: String(parentId), folder: !!folder },
      `Create ${folder ? 'folder' : 'playlist'} "${n}"`];
  },
  renamePlaylist(db, { id, name }) {
    const n = cleanName(name);
    return [{ id: String(id), name: n }, `Rename "${getPlaylist(db, id).Name}" to "${n}"`];
  },
  movePlaylist(db, { id, parentId = 'root', beforeId = null }) {
    const p = getPlaylist(db, id);
    const where = parentId === 'root' ? 'the top level' : `"${getPlaylist(db, parentId).Name}"`;
    return [{ id: String(id), parentId: String(parentId), beforeId: beforeId && String(beforeId) },
      p.ParentID === parentId ? `Reorder "${p.Name}"` : `Move "${p.Name}" to ${where}`];
  },
  deletePlaylist(db, { id }) {
    const p = getPlaylist(db, id);
    return [{ id: String(id) }, `Delete ${p.Attribute === FOLDER ? 'folder' : 'playlist'} "${p.Name}"` +
      (p.Attribute === FOLDER ? ' and everything in it' : '')];
  },
  addTracks(db, { playlistId, contentIds }) {
    const p = getTrackPlaylist(db, playlistId);
    const has = db.prepare('select 1 from djmdSongPlaylist where PlaylistID = ? and ContentID = ? and rb_local_deleted = 0');
    const fresh = idList(contentIds).filter((id) => !has.get(p.ID, id));
    if (!fresh.length) fail(`Already in "${p.Name}".`);
    return [{ playlistId: p.ID, rows: withIds(fresh) }, `Add ${plural(fresh.length, 'track')} to "${p.Name}"`];
  },
  removeTracks(db, { playlistId, entryIds }) {
    const ids = idList(entryIds);
    return [{ playlistId: String(playlistId), entryIds: ids },
      `Remove ${plural(ids.length, 'track')} from "${getTrackPlaylist(db, playlistId).Name}"`];
  },
  moveTracks(db, { playlistId, entryIds, toId }) {
    const from = getTrackPlaylist(db, playlistId);
    const to = getTrackPlaylist(db, toId);
    if (from.ID === to.ID) fail(`Already in "${to.Name}".`);
    const ids = idList(entryIds);
    const contentOf = db.prepare<[string, string], string>('select ContentID from djmdSongPlaylist where ID = ? and PlaylistID = ? and rb_local_deleted = 0').pluck();
    const has = db.prepare('select 1 from djmdSongPlaylist where PlaylistID = ? and ContentID = ? and rb_local_deleted = 0');
    const contentIds = new Set(ids.map((id) => contentOf.get(id, from.ID) ?? fail('Some of those tracks are no longer in the playlist.')));
    return [{ playlistId: from.ID, entryIds: ids, toId: to.ID, rows: withIds([...contentIds].filter((id) => !has.get(to.ID, id))) },
      `Move ${plural(ids.length, 'track')} from "${from.Name}" to "${to.Name}"`];
  },
  reorderTracks(db, { playlistId, entryIds, beforeId = null }) {
    const ids = idList(entryIds);
    return [{ playlistId: String(playlistId), entryIds: ids, beforeId: beforeId && String(beforeId) },
      `Reorder ${plural(ids.length, 'track')} in "${getTrackPlaylist(db, playlistId).Name}"`];
  },
  setTrackField(db, change) {
    const contentIds = idList(change.contentIds);
    const label = (shown: string) => `Set ${change.field} to ${shown} on ${plural(contentIds.length, 'track')}`;
    if (change.field === 'rating') {
      const { field, value } = change;
      if (!Number.isInteger(value) || value < 0 || value > 5) fail('Ratings go from 0 to 5.');
      return [{ contentIds, field, value }, label(value ? plural(value, 'star') : 'none')];
    }
    if (change.field === 'color') {
      const value = String(change.value || '0');
      return [{ contentIds, field: 'color', value },
        label(value === '0' ? 'none' : row(db, 'djmdColor', value, 'That colour').Commnt)];
    }
    if (change.field === 'comment') {
      const value = String(change.value ?? '');
      return [{ contentIds, field: 'comment', value }, label(value ? `"${value.slice(0, 60)}"` : 'empty')];
    }
    if (change.field === 'genre') {
      const value = change.value ? cleanName(change.value) : '';
      return [{ contentIds, field: 'genre', value, genre: { id: newId(db, 'djmdGenre'), uuid: randomUUID() } },
        label(value ? `"${value}"` : 'none')];
    }
    return fail(`Unknown field: ${(change as { field: string }).field}`);
  },
  createTag(db, { name, categoryId }) {
    const n = cleanName(name);
    return [{ id: newId(db, 'djmdMyTag'), uuid: randomUUID(), name: n, categoryId: String(categoryId) }, `Create tag "${n}"`];
  },
  addTag(db, { tagId, contentIds }) {
    const ids = idList(contentIds);
    return [{ tagId: String(tagId), rows: withIds(ids) },
      `Tag ${plural(ids.length, 'track')} "${row(db, 'djmdMyTag', tagId, 'That tag').Name}"`];
  },
  removeTag(db, { tagId, contentIds }) {
    const ids = idList(contentIds);
    return [{ tagId: String(tagId), contentIds: ids },
      `Remove tag "${row(db, 'djmdMyTag', tagId, 'That tag').Name}" from ${plural(ids.length, 'track')}`];
  },
  reconnectTracks(db, { items }) {
    if (!Array.isArray(items) || !items.length) fail('Nothing is selected.');
    const missing = new Map(findMissing(db).tracks.map((t) => [t.id, t]));
    const moves: OpArgs['reconnectTracks']['moves'] = [];
    const swaps: OpArgs['reconnectTracks']['swaps'] = [];
    const taken = new Map<string, string>(); // file -> track that gets it in this same edit
    for (const { id, path } of items) {
      const t = missing.get(String(id)) ?? fail('A selected track is no longer missing.');
      const o = t.options.find((x) => x.path === path) ?? fail(`The file for "${t.title}" is no longer there.`);
      const other = o.contentId ?? taken.get(o.path);
      if (other) {
        if (t.playlists.length) swaps.push({ from: t.id, to: other });
      } else {
        moves.push({ id: t.id, from: t.path, to: o.path, file: o.file });
        taken.set(o.path, t.id);
      }
    }
    if (!moves.length && !swaps.length) fail('Those tracks are not in any playlist, so there is nothing to fix.');
    return [{ moves, swaps }, `Reconnect ${plural(moves.length + swaps.length, 'track')} to ${moves.length + swaps.length === 1 ? 'its file' : 'their files'}`];
  },
  mergeTracks(db, { groups, remove = false }) {
    if (!Array.isArray(groups) || !groups.length) fail('Nothing is selected.');
    const all = groups.flatMap((g) => [g.keepId, ...idList(g.replaceIds)]);
    if (new Set(all).size !== all.length) fail('A track can only be kept or replaced once.');

    const tag = db.prepare<[string], string>(`
      select ID from djmdMyTag where Name = ? collate nocase and Attribute = 0 and rb_local_deleted = 0`).pluck().get(DUPLICATE_TAG);
    const category = db.prepare<[], string>(`
      select ID from djmdMyTag where Attribute = 1 and rb_local_deleted = 0 order by Seq desc`).pluck().get();
    const newTag = tag || remove ? null : {
      id: newId(db, 'djmdMyTag'), uuid: randomUUID(), name: DUPLICATE_TAG,
      categoryId: category ?? fail('This library has no My Tag categories, so replaced tracks could not be marked. Open My Tag in rekordbox once.'),
    };
    const tagId = tag ?? newTag?.id ?? '';

    const { toDisk, isMissing } = fileChecker(db);
    const tagsOf = db.prepare<[string], string>(`
      select s.MyTagID from djmdSongMyTag s join djmdMyTag t on t.ID = s.MyTagID
      where s.ContentID = ? and s.rb_local_deleted = 0 and t.rb_local_deleted = 0`).pluck();
    const merges = groups.map(({ keepId, replaceIds }) => {
      const keep = getTrack(db, keepId);
      if (keep.FolderPath && isMissing(toDisk(keep.FolderPath))) fail(`The file for "${keep.Title}" is missing, so keep another copy.`);
      const has = new Set(tagsOf.all(keep.ID));
      const tags = [...new Set(replaceIds.flatMap((id) => tagsOf.all(id)))].filter((id) => !has.has(id) && id !== tagId);
      return {
        keepId: keep.ID, replaced: withIds(idList(replaceIds)),
        tags: tags.map((id) => ({ id: randomUUID(), uuid: randomUUID(), tagId: id })),
      };
    });
    const removes = remove ? merges.flatMap((m) => m.replaced.map((r) => ({ id: r.contentId, from: getTrack(db, r.contentId).FolderPath ?? '' }))) : undefined;
    const [only] = merges;
    const verb = remove ? 'Replace and remove' : 'Replace';
    const label = merges.length === 1 && only
      ? `${verb} ${only.replaced.length === 1 ? 'a duplicate' : `${only.replaced.length} duplicates`} of "${getTrack(db, only.keepId).Title}"`
      : `${verb} ${plural(all.length - groups.length, 'duplicate')} of ${plural(groups.length, 'song')}`;
    return [{ tagId, newTag, merges, ...(removes && { removes }) }, label];
  },
  syncSongs(db, { songs }) {
    if (!Array.isArray(songs) || !songs.length) fail('Nothing is selected.');
    const { toLibrary } = driveMap(db);
    const namesOf = namer(db);
    const args: OpArgs['syncSongs'] = { adds: [], moves: [], leaves: [], places: [] };
    const placed = new Map<string, string[]>();
    for (const { song, tags } of songs) {
      const target = toLibrary(song.file);
      let id = song.contentId;
      if (tags) {
        id = newId(db, 'djmdContent');
        args.adds.push({
          id, uuid: randomUUID(), file: song.file, values: { FolderPath: target, ...songValues(song.file, tags) },
          names: namesOf(tags),
        });
      }
      if (!id) return fail(`"${song.name}" could not be read.`);
      if (song.kind === 'moved') args.moves.push({ id, from: getTrack(db, id).FolderPath ?? '', to: target, file: song.file });
      args.leaves.push(...song.leaves.map((p) => ({ playlistId: p.id, contentId: id })));
      if (song.place) placed.set(song.playlistId, [...(placed.get(song.playlistId) ?? []), id]);
    }
    args.places = [...placed].map(([playlistId, ids]) => ({ playlistId, rows: withIds(ids) }));
    const count = { new: 0, moved: 0, place: 0 };
    songs.forEach(({ song }) => { count[song.kind]++; });
    const parts = [
      count.new && `add ${plural(count.new, 'new song')}`, count.moved && `follow ${plural(count.moved, 'moved file')}`,
      count.place && `put ${plural(count.place, 'song')} in the playlist of ${count.place === 1 ? 'its folder' : 'their folders'}`,
    ].filter(Boolean).join(', ');
    return [args, `Sync folders: ${parts}`];
  },
  fileSongs(db, { songs, folder, playlist }) {
    if (!Array.isArray(songs) || !songs.length) fail('Nothing is selected.');
    const { toLibrary } = driveMap(db);
    const namesOf = namer(db);
    const newPlaylist = 'name' in playlist ? builders.createPlaylist(db, playlist)[0] : null;
    const playlistId = newPlaylist?.id ?? getTrackPlaylist(db, (playlist as { id: string }).id).ID;
    const args: OpArgs['fileSongs'] = { files: [], adds: [], moves: [], newPlaylist, playlistId, rows: [] };
    const has = db.prepare('select 1 from djmdSongPlaylist where PlaylistID = ? and ContentID = ? and rb_local_deleted = 0');
    const ids: string[] = [];
    for (const { from, to, contentId, tags } of songs) {
      const values = songValues(from, tags, path.posix.basename(to));
      args.files.push({ from, to, size: Number(values.FileSize) });
      if (contentId) args.moves.push({ id: contentId, from: getTrack(db, contentId).FolderPath ?? '', to: toLibrary(to) });
      else {
        // Windows gives a file another ID on another drive. rekordbox itself writes 0 when it relocates a file.
        const sameDrive = fold(rootOf(from) ?? '') === fold(rootOf(to) ?? '');
        args.adds.push({
          id: newId(db, 'djmdContent'), uuid: randomUUID(), names: namesOf(tags),
          values: { ...values, FolderPath: toLibrary(to), ...(!sameDrive && { rb_file_id: '0' }) },
        });
      }
      const id = contentId ?? args.adds.at(-1)!.id;
      if (!has.get(playlistId, id)) ids.push(id);
    }
    args.rows = withIds(ids);
    const [only] = songs;
    return [args, `${newPlaylist ? 'Make a new folder and move' : 'Move'} ${songs.length === 1 ? `"${only!.tags.title}"` : plural(songs.length, 'song')} to ${folder}`];
  },
  removeSongs(_db, { songs, where }) {
    if (!Array.isArray(songs) || !songs.length) fail('Nothing is selected.');
    return [{ files: songs.map(({ from, to }) => ({ from, to, size: fs.statSync(from).size })) },
      `Remove ${songs.length === 1 ? `"${path.posix.basename(songs[0]!.from)}"` : plural(songs.length, 'song')} from ${where}`];
  },
};

export function buildOp<T extends EditType>(db: Database, type: T, input: EditInputs[T]): Op<T> {
  if (!Object.hasOwn(builders, type)) fail(`Unknown edit: ${type}`);
  const [args, label] = builders[type](db, input ?? {});
  return { type, args, label, ts: timestamp() };
}

/** Structural checks run after replaying edits, before anything is committed. */
export function checkIntegrity(db: Database) {
  const none = (sql: string, msg: string) => { if (db.prepare(sql).get()) fail(`Safety check failed: ${msg}`); };
  none(`select 1 from djmdSongPlaylist s left join djmdPlaylist p on p.ID = s.PlaylistID where p.ID is null`,
    'a track entry points to a missing playlist.');
  none(`select 1 from djmdPlaylist c left join djmdPlaylist p on p.ID = c.ParentID
        where c.rb_local_deleted = 0 and c.ParentID <> 'root' and (p.ID is null or p.Attribute <> 1)`,
    'a playlist points to a missing folder.');
  none(`select 1 from djmdSongPlaylist where rb_local_deleted = 0 group by PlaylistID
        having min(TrackNo) <> 1 or max(TrackNo) <> count(*) or count(distinct TrackNo) <> count(*)`,
    'playlist track numbers are out of sequence.');
  const result = db.pragma('quick_check', { simple: true });
  if (result !== 'ok') fail(`Safety check failed: ${result}`);
}
