// Finds tracks whose music file is gone, and files elsewhere in the library's folders that match them.
// A match needs exactly the same name and size. rekordbox stores the name in its analysis files too,
// so a file that was also renamed is left alone.

const fs = require('node:fs');
const path = require('node:path');

const SKIP = /^(\$RECYCLE\.BIN|System Volume Information|PIONEER|node_modules|AppData|\..*)$/i;
const fold = (s) => (process.platform === 'linux' ? s : s.toLowerCase());

// rekordbox keeps the drive letter a library was made with and notes which letter that drive has now.
function driveMap(db) {
  const { base, now } = db.prepare('select BaseDBDrive base, CurrentDBDrive now from djmdProperty').get() ?? {};
  const swap = (from, to) => (p) => (from && to && fold(p).startsWith(fold(from)) ? to + p.slice(from.length) : p);
  return { toDisk: swap(base, now), toLibrary: swap(now, base) };
}

function readDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

const isRoot = (dir) => path.posix.dirname(dir) === dir || /^[a-z]:\/?$/i.test(dir);
const join = (dir, name) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`);

/** Every file with one of the wanted names, in the given folders and the folders inside them. */
function findByName(dirs, wanted) {
  const found = new Map();
  const seen = new Set();
  const walk = (dir, deep) => {
    if (seen.has(fold(dir))) return;
    seen.add(fold(dir));
    for (const e of readDir(dir)) {
      if (e.isDirectory()) {
        if (deep && !SKIP.test(e.name)) walk(join(dir, e.name), true);
      } else if (wanted.has(e.name)) {
        if (!found.has(e.name)) found.set(e.name, []);
        found.get(e.name).push(join(dir, e.name));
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
function findMissing(db) {
  const { toDisk, toLibrary } = driveMap(db);
  const all = db.prepare(`
    select c.ID id, c.Title title, a.Name artist, c.FolderPath path, c.FileSize size, c.Rating rating
    from djmdContent c left join djmdArtist a on a.ID = c.ArtistID
    where c.rb_local_deleted = 0 order by c.Title collate nocase`).all()
    .filter((t) => /^([a-z]:)?\//i.test(t.path ?? '')); // streaming tracks have no file

  const names = new Map(); // folder -> names in it
  const drives = new Map();
  const missing = [];
  const owner = new Map(); // file -> track that uses it
  const dirs = new Set();
  let offline = 0;
  for (const t of all) {
    t.file = toDisk(t.path);
    const root = t.file.match(/^([a-z]:)?\//i)[0];
    if (!drives.has(root)) drives.set(root, fs.existsSync(root));
    if (!drives.get(root)) { offline += 1; continue; }
    const dir = path.posix.dirname(t.file);
    if (!names.has(dir)) {
      names.set(dir, new Set(readDir(dir).map((e) => fold(e.name.normalize('NFC')))));
      if (names.get(dir).size) dirs.add(dir);
    }
    if (names.get(dir).has(fold(path.posix.basename(t.file).normalize('NFC')))) owner.set(fold(t.file), t);
    else missing.push(t);
  }
  if (!missing.length) return { tracks: [], offline };

  const found = findByName(dirs, new Set(missing.map((t) => path.posix.basename(t.file))));
  const playlists = db.prepare(`
    select distinct p.Name from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
    where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = 0
      and p.ID not in ('100000', '200000') order by p.Name`).pluck();
  const cues = db.prepare('select Kind, InMsec from djmdCue where ContentID = ? and rb_local_deleted = 0');
  const tags = db.prepare('select MyTagID from djmdSongMyTag where ContentID = ? and rb_local_deleted = 0').pluck();
  const cueSet = (id) => new Set(cues.all(id).map((c) => `${c.Kind}@${c.InMsec}`));

  // What the broken entry has that the other one lacks, so a swap never hides it silently.
  const extras = (from, to) => {
    const out = [];
    const has = cueSet(to.id);
    if ([...cueSet(from.id)].some((c) => !has.has(c))) out.push('cue points');
    if (from.rating && from.rating !== to.rating) out.push('rating');
    const tagged = new Set(tags.all(to.id));
    if (tags.all(from.id).some((id) => !tagged.has(id))) out.push('My Tags');
    return out;
  };

  const tracks = missing.map((t) => {
    const options = (found.get(path.posix.basename(t.file)) ?? []).flatMap((file) => {
      if (fs.statSync(file, { throwIfNoEntry: false })?.size !== t.size) return [];
      const other = owner.get(fold(file));
      return [{
        path: other?.path ?? toLibrary(file), file, contentId: other?.id ?? null, extras: other ? extras(t, other) : [],
      }];
    }).sort((a, b) => !!b.contentId - !!a.contentId || a.path.localeCompare(b.path));
    return { id: t.id, title: t.title, artist: t.artist, path: t.path, file: t.file, playlists: playlists.all(t.id), options };
  });
  return { tracks, offline };
}

module.exports = { findMissing };
