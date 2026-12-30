// Finds tracks whose music file is gone, and files elsewhere in the library's folders that match them.
// A match needs exactly the same name and size. rekordbox stores the name in its analysis files too,
// so a file that was also renamed is left alone.

import fs from 'node:fs';
import path from 'node:path';
import type { FoundFile, MissingReport } from '../shared/library.ts';
import type { Database } from './db.ts';

interface TrackRow {
  id: string;
  title: string | null;
  artist: string | null;
  path: string;
  size: number | null;
  rating: number | null;
}
type Located = TrackRow & { file: string };

const SKIP = /^(\$RECYCLE\.BIN|System Volume Information|PIONEER|node_modules|AppData|\..*)$/i;
const fold = (s: string) => (process.platform === 'linux' ? s : s.toLowerCase());

// rekordbox keeps the drive letter a library was made with and notes which letter that drive has now.
function driveMap(db: Database) {
  const { base, now } = db.prepare<[], { base?: string | null; now?: string | null }>(
    'select BaseDBDrive base, CurrentDBDrive now from djmdProperty').get() ?? {};
  const swap = (from?: string | null, to?: string | null) => (p: string) => (from && to && fold(p).startsWith(fold(from)) ? to + p.slice(from.length) : p);
  return { toDisk: swap(base, now), toLibrary: swap(now, base) };
}

function readDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

const isRoot = (dir: string) => path.posix.dirname(dir) === dir || /^[a-z]:\/?$/i.test(dir);
const join = (dir: string, name: string) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`);

/** Every file with one of the wanted names, in the given folders and the folders inside them. */
function findByName(dirs: Set<string>, wanted: Set<string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const seen = new Set<string>();
  const walk = (dir: string, deep: boolean) => {
    if (seen.has(fold(dir))) return;
    seen.add(fold(dir));
    for (const e of readDir(dir)) {
      if (e.isDirectory()) {
        if (deep && !SKIP.test(e.name)) walk(join(dir, e.name), true);
      } else if (wanted.has(e.name)) {
        const files = found.get(e.name) ?? [];
        files.push(join(dir, e.name));
        found.set(e.name, files);
      }
    }
  };
  for (const dir of [...dirs].sort((a, b) => a.length - b.length)) walk(dir, !isRoot(dir)); // never a whole drive
  return found;
}

/**
 * Returns { tracks, offline }. Each track has `options`: matching files, best first. An option with a
 * `contentId` is already in the library as another track. `offline` counts tracks on drives that aren't connected.
 */
export function findMissing(db: Database): MissingReport {
  const { toDisk, toLibrary } = driveMap(db);
  const all = db.prepare<[], TrackRow>(`
    select c.ID id, c.Title title, a.Name artist, c.FolderPath path, c.FileSize size, c.Rating rating
    from djmdContent c left join djmdArtist a on a.ID = c.ArtistID
    where c.rb_local_deleted = 0 order by c.Title collate nocase`).all()
    .filter((t) => /^([a-z]:)?\//i.test(t.path ?? '')); // streaming tracks have no file

  const names = new Map<string, Set<string>>(); // folder -> names in it
  const drives = new Map<string, boolean>();
  const missing: Located[] = [];
  const owner = new Map<string, Located>(); // file -> track that uses it
  const dirs = new Set<string>();
  let offline = 0;
  for (const row of all) {
    const t = { ...row, file: toDisk(row.path) };
    const root = t.file.match(/^([a-z]:)?\//i)?.[0] ?? '/';
    if (!drives.has(root)) drives.set(root, fs.existsSync(root));
    if (!drives.get(root)) { offline += 1; continue; }
    const dir = path.posix.dirname(t.file);
    let here = names.get(dir);
    if (!here) {
      here = new Set(readDir(dir).map((e) => fold(e.name.normalize('NFC'))));
      names.set(dir, here);
      if (here.size) dirs.add(dir);
    }
    if (here.has(fold(path.posix.basename(t.file).normalize('NFC')))) owner.set(fold(t.file), t);
    else missing.push(t);
  }
  if (!missing.length) return { tracks: [], offline };

  const found = findByName(dirs, new Set(missing.map((t) => path.posix.basename(t.file))));
  const playlists = db.prepare<[string], string>(`
    select distinct p.Name from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = 0
      and p.ID not in ('100000', '200000') order by p.Name`).pluck();
  const cues = db.prepare<[string], { Kind: number; InMsec: number }>('select Kind, InMsec from djmdCue where ContentID = ? and rb_local_deleted = 0');
  const tags = db.prepare<[string], string>('select MyTagID from djmdSongMyTag where ContentID = ? and rb_local_deleted = 0').pluck();
  const cueSet = (id: string) => new Set(cues.all(id).map((c) => `${c.Kind}@${c.InMsec}`));

  // What the broken entry has that the other one lacks, so a swap never hides it silently.
  const extras = (from: Located, to: Located) => {
    const out: string[] = [];
    const has = cueSet(to.id);
    if ([...cueSet(from.id)].some((c) => !has.has(c))) out.push('cue points');
    if (from.rating && from.rating !== to.rating) out.push('rating');
    const tagged = new Set(tags.all(to.id));
    if (tags.all(from.id).some((id) => !tagged.has(id))) out.push('My Tags');
    return out;
  };

  const tracks = missing.map((t) => {
    const options = (found.get(path.posix.basename(t.file)) ?? []).flatMap((file): FoundFile[] => {
      if (fs.statSync(file, { throwIfNoEntry: false })?.size !== t.size) return [];
      const other = owner.get(fold(file));
      return [{
        path: other?.path ?? toLibrary(file), file, contentId: other?.id ?? null, extras: other ? extras(t, other) : [],
      }];
    }).sort((a, b) => Number(!!b.contentId) - Number(!!a.contentId) || a.path.localeCompare(b.path));
    return { id: t.id, title: t.title, artist: t.artist, path: t.path, file: t.file, playlists: playlists.all(t.id), options };
  });
  return { tracks, offline };
}
