// Compares the music folder with the playlists. The folder a file is in decides which playlist it belongs in.

import fs from 'node:fs';
import path from 'node:path';
import type { Place, SyncFolder, SyncReport, SyncSong } from '../shared/library.ts';
import { driveMap, movingFrom, type Database } from './db.ts';
import { replacedTracks } from './duplicates.ts';
import { fold, rootOf } from './files.ts';
import { readDir, SKIP } from './missing.ts';
import { FILE_TYPES } from './tags.ts';

/** What was chosen by hand. Kept by this app, next to the pending changes. */
export interface SyncChoices {
  root?: string; // the music folder
  inbox?: string; // the folder new downloads are in
  links?: Record<string, string>; // folder inside it -> playlist ID, or '' for none
  kept?: string[]; // playlists that songs stay in when their file moves to another folder
  replaced?: string[]; // files of duplicates that were replaced, also once they are removed in rekordbox
}

interface TrackRow { id: string; path: string; size: number | null }
interface PlaylistRow { id: string; name: string; parentId: string; attribute: number; usn: number | null }

const PLAYLIST = 0;
const FOLDER = 1;
const MANAGED = new Set(['100000', '200000']); // by rekordbox

const key = (file: string) => fold(file.normalize('NFC'));
const dirOf = (file: string) => path.posix.dirname(file);
/** The same for names that only differ in capitals, punctuation or kind of file. */
const loose = (file: string) => path.posix.basename(file, path.posix.extname(file)).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The deepest folder that holds nearly all the songs. */
function guessRoot(files: string[]): string | null {
  const drives = Map.groupBy(files, (f) => rootOf(f) ?? '');
  let [root, inside] = [...drives].sort((a, b) => b[1].length - a[1].length)[0] ?? ['', []];
  const enough = files.length * 0.9;
  if (inside.length < enough) return null;
  for (;;) {
    const next = [...Map.groupBy(inside, (f) => f.slice(root.length).split('/')[0]!)].find(([, g]) => g.length >= enough);
    if (!next || next[1].some((f) => !f.slice(root.length).includes('/'))) break;
    [root, inside] = [`${root}${next[0]}/`, next[1]];
  }
  return root.length > (rootOf(root) ?? '').length ? root.slice(0, -1) : null; // never a whole drive
}

/** Every folder with music in it, and how many files can't be added. Null when the folder isn't there. `moving`: files that count as gone. */
export function findMusic(root: string, { inbox, moving, empty = false }: { inbox?: string; moving?: ReadonlySet<string>; empty?: boolean } = {}) {
  if (!fs.existsSync(root)) return null;
  const folders = new Map<string, string[]>(); // folder inside the root, '' for the root itself -> names
  let unsupported = 0;
  const walk = (inside: string) => {
    if (inbox && key(`${root}/${inside}`) === key(inbox)) return; // those still have to be sorted
    const names: string[] = [];
    for (const e of readDir(inside ? `${root}/${inside}` : root)) {
      if (e.isDirectory()) {
        if (!SKIP.test(e.name)) walk(inside ? `${inside}/${e.name}` : e.name);
      } else if (!e.name.startsWith('._') && !moving?.has(fold([root, inside, e.name].filter(Boolean).join('/')))) {
        if (FILE_TYPES[path.extname(e.name).toLowerCase()]) names.push(e.name);
        else if (/\.(m4a|aac|ogg|wma|alac)$/i.test(e.name)) unsupported++;
      }
    }
    if (names.length || empty) folders.set(inside, names);
  };
  walk('');
  return { folders, unsupported };
}

const most = <T,>(items: Iterable<T>): T | undefined => {
  const counts = new Map<T, number>();
  for (const i of items) counts.set(i, (counts.get(i) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** The folder that holds the music, chosen by hand or found by where the tracks are. */
export function musicRoot(db: Database, choices: SyncChoices): string | null {
  if (choices.root) return choices.root;
  const { toDisk } = driveMap(db);
  return guessRoot(db.prepare<[], string>('select FolderPath from djmdContent where rb_local_deleted = 0').pluck().all().filter(rootOf).map(toDisk));
}

/** Every track that has a file, with where that is on disk. */
export function tracksOf(db: Database) {
  const { toDisk } = driveMap(db);
  return db.prepare<[], TrackRow>(`
    select ID id, FolderPath path, FileSize size from djmdContent where rb_local_deleted = 0 order by created_at desc`).all()
    .filter((t) => rootOf(t.path)).map((t) => ({ ...t, file: toDisk(t.path) }));
}

/** Which playlist goes with which folder. */
function linkFolders(db: Database, root: string, choices: SyncChoices, folders: Map<string, string[]>, owner: Map<string, TrackRow>) {
  const all = db.prepare<[], PlaylistRow>(`
    select ID id, Name name, ParentID parentId, Attribute attribute, usn from djmdPlaylist where rb_local_deleted = 0 order by Seq`).all();
  const playlists = new Map(all.filter((p) => p.attribute === PLAYLIST && p.usn == null && !MANAGED.has(p.id)).map((p) => [p.id, p]));
  const holds = new Map([...playlists.keys()].map((id) => [id, new Set<string>()]));
  const isIn = new Map<string, Set<string>>(); // track -> playlists
  for (const e of db.prepare<[], { p: string; t: string }>('select PlaylistID p, ContentID t from djmdSongPlaylist where rb_local_deleted = 0').all()) {
    if (!holds.has(e.p)) continue;
    holds.get(e.p)!.add(e.t);
    isIn.set(e.t, (isIn.get(e.t) ?? new Set()).add(e.p));
  }

  const sameName = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
  const nameOf = (dir: string) => path.posix.basename(dir || root);
  const known = new Map([...folders].map(([dir, names]) =>
    [dir, names.flatMap((n) => owner.get(key(dir ? `${root}/${dir}/${n}` : `${root}/${n}`))?.id ?? [])]));
  const shared = (dir: string, playlistId: string) => known.get(dir)!.filter((id) => holds.get(playlistId)!.has(id)).length;
  const links = new Map<string, { id: string; sure: boolean }>();
  for (const [dir, names] of folders) {
    const chosen = choices.links?.[dir];
    if (chosen && playlists.has(chosen)) links.set(dir, { id: chosen, sure: true });
    if (chosen === '' || links.has(dir)) continue;
    const best = [...playlists.values()].map((p) => ({ p, n: shared(dir, p.id), named: sameName(p.name, nameOf(dir)) })).filter((x) => x.n)
      .sort((a, b) => Number(b.named) - Number(a.named) || b.n - a.n)[0];
    // Another name is only a guess, and only when nearly everything in the folder is in it.
    if (best && (best.named || best.n >= names.length * 0.9)) links.set(dir, { id: best.p.id, sure: best.named });
  }
  /** The playlist folder that goes with a folder: where the playlists of the folders in it are, or the one with its name. */
  const home = (dir: string): string => {
    const top = !dir || dir === '.';
    const parents = [...links].filter(([d, l]) => d && l.sure && dirOf(d) === (dir || '.')).map(([, l]) => playlists.get(l.id)!.parentId);
    if (top) return most(parents) ?? 'root';
    return most(parents.filter((id) => id !== 'root')) ?? all.find((p) => p.attribute === FOLDER && sameName(p.name, nameOf(dir)))?.id ?? home(dirOf(dir));
  };
  for (const dir of folders.keys()) { // a new playlist with nothing in it yet
    if (links.has(dir) || choices.links?.[dir] === '' || !dir) continue;
    const empty = [...playlists.values()].find((p) => p.parentId === home(dirOf(dir)) && sameName(p.name, nameOf(dir)));
    if (empty) links.set(dir, { id: empty.id, sure: true });
  }
  return { links, playlists, isIn, home };
}

/** The folders that songs can be filed into: the ones that go with a playlist for sure. */
export function findPlaces(db: Database, root: string, choices: SyncChoices): { places: Place[]; parents: { dir: string; home: string }[] } | null {
  const folders = findMusic(root, { ...choices, moving: movingFrom(db), empty: true })?.folders;
  if (!folders) return null;
  for (const dir of Object.keys(choices.links ?? {})) if (!folders.has(dir)) folders.set(dir, []); // made when the changes are applied
  const { links, home } = linkFolders(db, root, choices, folders, new Map(tracksOf(db).map((t) => [key(t.file), t])));
  const best = new Map<string, Place>(); // a playlist can go with several folders
  for (const [dir, { id, sure }] of links) {
    const place = { dir, playlistId: id, files: folders.get(dir)!.length };
    const old = best.get(id);
    if (sure && (!old || place.files > old.files)) best.set(id, place);
  }
  const places = [...best.values()].sort((a, b) => a.dir.localeCompare(b.dir));
  const parents = [...new Set(places.filter((p) => p.dir).map((p) => dirOf(p.dir)))].map((dir) => (dir === '.' ? '' : dir));
  return { places, parents: parents.map((dir) => ({ dir, home: home(dir) })) };
}

export function findSync(db: Database, choices: SyncChoices): SyncReport {
  const tracks = tracksOf(db);
  const root = musicRoot(db, choices);
  const music = root ? findMusic(root, { ...choices, moving: movingFrom(db) }) : null;
  if (!root || !music) return { root, connected: false, folders: [], unsupported: 0, leaving: [] };

  const replaced = new Set(replacedTracks(db).map((t) => t.id));
  const oldFiles = new Set(choices.replaced?.map(key));
  const { folders, unsupported } = music;
  const onDisk = new Set([...folders].flatMap(([dir, names]) => names.map((n) => key(dir ? `${root}/${dir}/${n}` : `${root}/${n}`))));
  const dirIn = new Map([...folders.keys()].map((dir) => [key(dir ? `${root}/${dir}` : root), dir]));
  const owner = new Map(tracks.map((t) => [key(t.file), t]));
  const nameOf = (dir: string) => path.posix.basename(dir || root);
  const inside = key(`${root}/`);
  const gone = Map.groupBy(tracks.filter((t) => !replaced.has(t.id) && key(t.file).startsWith(inside) && !onDisk.has(key(t.file)) && !fs.existsSync(t.file)),
    (t) => path.posix.basename(t.file).normalize('NFC'));
  const shortDir = (file: string) => (key(file).startsWith(inside) ? dirOf(file).slice(root.length + 1) || nameOf('') : dirOf(file));
  const byName = new Map(tracks.filter((t) => onDisk.has(key(t.file))).map((t) => [loose(t.file), t]));

  const { links, playlists, isIn, home } = linkFolders(db, root, choices, folders, owner);
  const linked = new Set([...links.values()].map((l) => l.id));
  // A playlist without a folder, next to ones that have one, is for songs that still have to be sorted.
  const genres = new Set([...linked].map((id) => playlists.get(id)!.parentId).filter((id) => id !== 'root'));
  const isUnsorted = (p: PlaylistRow) => !linked.has(p.id) && genres.has(p.parentId);

  /* ---- what is different ---- */

  const kept = new Set(choices.kept);
  const leaving = new Map<string, number>(); // playlist -> how many moved songs came from its folder
  const report = [...folders].map(([dir, names]): SyncFolder => {
    const link = links.get(dir);
    const target = link && playlists.get(link.id);
    const waiting: Record<string, number> = {};
    const songs: SyncSong[] = [];
    let added = 0;
    let duplicates = 0;
    for (const name of names) {
      const file = dir ? `${root}/${dir}/${name}` : `${root}/${name}`;
      let track = owner.get(key(file));
      if (track ? replaced.has(track.id) : oldFiles.has(key(file))) { // its playlists use another copy now
        duplicates++;
        continue;
      }
      if (!track) added++;
      if (!target) continue;
      let moved = false;
      if (!track) {
        const lost = gone.get(name.normalize('NFC')) ?? [];
        const size = lost.length ? fs.statSync(file, { throwIfNoEntry: false })?.size : 0;
        // Of several, the one that playlists use.
        track = lost.filter((t) => t.size === size).sort((a, b) => (isIn.get(b.id)?.size ?? 0) - (isIn.get(a.id)?.size ?? 0))[0];
        if (track) {
          moved = true;
          lost.splice(lost.indexOf(track), 1);
        }
      }
      const has = track ? isIn.get(track.id) ?? new Set<string>() : new Set<string>();
      const unsorted = [...has].map((id) => playlists.get(id)!).find(isUnsorted);
      const waits = unsorted && !moved && !has.has(target.id); // moving a file is sorting it
      const place = !has.has(target.id) && !waits;
      if (waits) waiting[unsorted.name] = (waiting[unsorted.name] ?? 0) + 1;
      if (track && !moved && !place) continue;
      // It only leaves the playlist of the folder it was in, and any other one it's in was a choice. A folder with nothing
      // left in it doesn't count, so clearing out a folder never empties its playlist.
      const from = moved && key(track!.file).startsWith(inside) ? links.get(dirIn.get(key(dirOf(track!.file))) ?? '?') : undefined;
      const left = from?.sure && from.id !== target.id && has.has(from.id) ? from.id : null;
      if (left) leaving.set(left, (leaving.get(left) ?? 0) + 1);
      const leaves = left && !kept.has(left) ? [left] : [];
      const stays = moved ? [...has].filter((id) => id !== target.id && !leaves.includes(id)) : [];
      const copy = track ? undefined : byName.get(loose(name));
      songs.push({
        file, name, kind: !track ? 'new' : moved ? 'moved' : 'place', contentId: track?.id ?? null, playlistId: target.id, place,
        leaves: leaves.map((id) => ({ id, name: playlists.get(id)!.name })),
        stays: stays.map((id) => playlists.get(id)!.name),
        was: moved ? shortDir(track!.file) : null,
        copy: copy ? shortDir(copy.file) : null,
      });
    }
    return {
      dir, name: dir || nameOf(dir), files: names.length, added, duplicates, playlistId: target?.id ?? null, sure: link?.sure ?? true, songs,
      waiting: Object.entries(waiting).map(([playlist, count]) => ({ playlist, count })),
      home: home(dirOf(dir)),
    };
  }).sort((a, b) => a.dir.localeCompare(b.dir));
  return {
    root, connected: true, folders: report, unsupported,
    leaving: [...leaving].map(([id, count]) => ({ id, name: playlists.get(id)!.name, count, kept: kept.has(id) })),
  };
}
