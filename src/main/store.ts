// Edits go to a working copy of the library and are remembered as a list of pending changes.
// The real library is only opened for writing in apply() and restore(), and both back it up first.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DuplicateReport, InboxReport, LeftoverReport, LibraryState, MissingReport, SongTags, SyncReport } from '../shared/library.ts';
import type { BackupSummary, Dropped, EditInputs, EditType, FileTarget } from '../shared/messages.ts';
import { driveMap, movesOf, openDb, readLibrary, type Database } from './db.ts';
import { findDuplicates, replacedTracks } from './duplicates.ts';
import { fail, messageOf } from './errors.ts';
import { moveAll } from './file-moves.ts';
import { fold, rootOf } from './files.ts';
import { findInbox, inboxFiles } from './inbox.ts';
import { findLeftovers, leftoverFiles } from './leftovers.ts';
import { findMissing, REMOVED, SKIP } from './missing.ts';
import { buildOp, checkIntegrity, filesOf, runOp, type Op } from './ops.ts';
import { syncPlaylistXml, type PlaylistChanges } from './playlist-xml.ts';
import { findPlaces, findSync, musicRoot, tracksOf, type SyncChoices } from './sync.ts';
import { readTags } from './tags.ts';

const DB = 'master.db';
const XML = 'masterPlaylists6.xml';
const LIBRARY_FILES = [DB, `${DB}-wal`, `${DB}-shm`, XML];

const sha = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function writeFileAtomic(file: string, data: string) {
  const tmp = `${file}.rbm-tmp`;
  fs.writeFileSync(tmp, data, { flush: true });
  fs.renameSync(tmp, file);
}

/** The same name with a number, when there already is such a file. */
function freeName(file: string, isTaken: (file: string) => boolean = fs.existsSync): string {
  const { dir, name, ext } = path.posix.parse(file);
  let free = file;
  for (let i = 2; isTaken(free); i++) free = `${dir}/${name} (${i})${ext}`;
  return free;
}

const tidyPath = (dir: string) => dir.replaceAll('\\', '/').replace(/\/$/, '');
/** Whether something is inside a folder, or is that folder. */
const contains = (dir: string, file: string) => `${fold(path.posix.normalize(file))}/`.startsWith(`${fold(dir)}/`);
/** What Windows doesn't allow in the name of a folder, and names that sync skips. */
const BAD_NAME = /[<>:"/\\|?*\x00-\x1f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** What is written to backup.json. */
interface BackupInfo {
  createdAt: string;
  reason: string;
  files: Record<string, string>; // name -> hash
  size: number;
}
/** The file of a removed track. `waiting`: it still has to be moved, because another program had it open for example. */
interface RemovedFile { from: string; to: string; waiting: boolean }

export type Backup = BackupInfo & BackupSummary & { dir: string };

interface StoreOptions {
  libraryDir: string; // folder holding rekordbox's master.db
  dataDir: string; // this app's own folder (working copy, pending changes, backups)
  runningPrograms: () => Promise<string[]>; // names of open rekordbox programs
}

export class Store {
  readonly libraryDir: string;
  readonly backupDir: string;
  private readonly workDir: string;
  private readonly pendingFile: string;
  private readonly notDuplicatesFile: string;
  private readonly syncFile: string;
  private readonly removedFile: string;
  private readonly runningPrograms: () => Promise<string[]>;
  private readonly live: string;
  private readonly base: string; // untouched copy, for undo
  private readonly work: string; // copy with the pending changes in it
  private copiedStamp = '';
  private readonly tags = new Map<string, { stamp: string; tags: SongTags }>(); // of files that aren't tracks yet
  pending: Op[] = [];
  db: Database | null = null;

  constructor({ libraryDir, dataDir, runningPrograms }: StoreOptions) {
    this.libraryDir = libraryDir;
    this.workDir = path.join(dataDir, 'working-copy');
    this.backupDir = path.join(dataDir, 'backups');
    this.pendingFile = path.join(dataDir, 'pending.json');
    this.notDuplicatesFile = path.join(dataDir, 'not-duplicates.json');
    this.syncFile = path.join(dataDir, 'sync.json');
    this.removedFile = path.join(dataDir, 'removed.json');
    this.runningPrograms = runningPrograms;
    this.live = path.join(libraryDir, DB);
    this.base = path.join(this.workDir, 'base.db');
    this.work = path.join(this.workDir, 'work.db');
    fs.mkdirSync(this.workDir, { recursive: true });
    fs.mkdirSync(this.backupDir, { recursive: true });
  }

  /** Opens the library. Returns labels of pending changes that no longer fit and were dropped. */
  open(): Dropped {
    if (fs.existsSync(this.pendingFile)) this.pending = JSON.parse(fs.readFileSync(this.pendingFile, 'utf8')) as Op[];
    return this.refresh();
  }

  close() {
    this.db?.close();
    this.db = null;
  }

  /** Takes a new copy of the real library and re-does the pending changes on it. */
  refresh(): Dropped {
    if (!fs.existsSync(this.live)) throw new Error(`No rekordbox library found at ${this.live}`);
    this.close();
    this.copyLive(this.base);
    this.rememberReplaced();
    this.moveRemoved();
    return this.rebuild();
  }

  /** Once a replaced duplicate is removed in rekordbox, its file would look like a new song. */
  private rememberReplaced() {
    const db = openDb(this.base);
    try {
      const { toDisk } = driveMap(db);
      const choices = this.syncChoices();
      const old = choices.replaced ?? [];
      const all = [...new Set([...old, ...replacedTracks(db).flatMap((t) => (t.path ? [toDisk(t.path)] : []))])];
      if (all.length > old.length) this.saveSyncChoices({ ...choices, replaced: all });
    } finally {
      db.close();
    }
  }

  /** Moves the files of removed tracks out of the music folder, and back when their track is in the library again. */
  private moveRemoved() {
    const all = this.removed();
    if (!all.length) return;
    const db = openDb(this.base);
    try {
      const { toLibrary } = driveMap(db);
      const used = db.prepare('select 1 from djmdContent where FolderPath = ? collate nocase and rb_local_deleted = 0');
      const move = (from: string, to: string) => {
        try {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.renameSync(from, to);
          return true;
        } catch {
          return false; // tried again next time
        }
      };
      const moved: string[] = [];
      const left = all.filter((f) => {
        if (used.get(toLibrary(f.from))) return !f.waiting && fs.existsSync(f.to) && !fs.existsSync(f.from) && !move(f.to, f.from);
        if (!f.waiting) return true;
        if (!fs.existsSync(f.from)) return !fs.existsSync(rootOf(f.from) ?? '/'); // already gone, or its drive isn't connected
        f.to = freeName(f.to);
        f.waiting = !move(f.from, f.to);
        if (!f.waiting) moved.push(f.from);
        return true;
      });
      writeFileAtomic(this.removedFile, JSON.stringify(left));
      this.forgetReplaced(moved);
    } finally {
      db.close();
    }
  }

  /** For files that have moved away, because another file could get that name later. */
  private forgetReplaced(files: string[]) {
    const gone = new Set(files.map(fold));
    const { replaced, ...choices } = this.syncChoices();
    if (gone.size && replaced) this.saveSyncChoices({ ...choices, replaced: replaced.filter((f) => !gone.has(fold(f))) });
  }

  private removed(): RemovedFile[] {
    return fs.existsSync(this.removedFile) ? (JSON.parse(fs.readFileSync(this.removedFile, 'utf8')) as RemovedFile[]) : [];
  }

  /** The files of tracks that the pending changes remove. */
  private removing(db: Database): string[] {
    const { toDisk } = driveMap(db);
    const paths = this.pending.flatMap((op) => (op.type === 'mergeTracks' ? (op as Op<'mergeTracks'>).args.removes ?? [] : []));
    return [...new Set(paths.map((r) => r.from).filter(rootOf).map(toDisk))];
  }

  private rebuild(): Dropped {
    this.close();
    this.discardFile(this.work);
    fs.copyFileSync(this.base, this.work);
    const db = openDb(this.work);
    this.db = db;
    const dropped: Dropped = [];
    this.pending = this.pending.filter((op) => {
      try {
        db.transaction(() => runOp(db, op, new Map()))();
        return true;
      } catch (err) {
        dropped.push(`${op.label} (${messageOf(err)})`);
        return false;
      }
    });
    this.savePending();
    return dropped;
  }

  state(): LibraryState {
    return { ...readLibrary(this.copy()), pending: this.pending.map((op) => op.label), libraryChanged: this.libraryChanged(), filesLeft: this.removed().filter((f) => f.waiting).length };
  }

  /** Where the music file of a track is on disk. Null for streaming tracks, which have none. */
  fileOf(id: string): string | null {
    if (!this.db) return null;
    const file = this.db.prepare<[string], string | null>('select FolderPath from djmdContent where ID = ? and rb_local_deleted = 0').pluck().get(id);
    return file && rootOf(file) ? driveMap(this.db).toDisk(file) : null;
  }

  missing(): MissingReport {
    return findMissing(this.copy());
  }

  duplicates(): DuplicateReport {
    return findDuplicates(this.copy(), this.notDuplicates());
  }

  /** Remembers that these tracks are different songs, or forgets it again. */
  markNotDuplicates(ids: string[], on: boolean) {
    const marks = this.notDuplicates().filter((mark) => !ids.every((id) => mark.includes(id)));
    if (on) marks.push(ids);
    writeFileAtomic(this.notDuplicatesFile, JSON.stringify(marks));
  }

  private notDuplicates(): string[][] {
    return fs.existsSync(this.notDuplicatesFile) ? (JSON.parse(fs.readFileSync(this.notDuplicatesFile, 'utf8')) as string[][]) : [];
  }

  compareFolders(): SyncReport {
    const db = this.copy();
    const choices = this.syncChoices();
    return findSync(db, { ...choices, replaced: [...(choices.replaced ?? []), ...this.leaving(db)] });
  }

  /** The files that still have to move to the _Removed folder. */
  private leaving(db: Database): string[] {
    return [...this.removing(db), ...this.removed().filter((f) => f.waiting).map((f) => f.from)];
  }

  linkFolder(dir: string, playlistId: string | null) {
    const { links, ...rest } = this.syncChoices();
    const next = { ...links };
    if (playlistId == null) delete next[dir];
    else next[dir] = playlistId;
    this.saveSyncChoices({ ...rest, links: next });
  }

  keepInPlaylist(playlistId: string, on: boolean) {
    const choices = this.syncChoices();
    const kept = (choices.kept ?? []).filter((id) => id !== playlistId);
    this.saveSyncChoices({ ...choices, kept: on ? [...kept, playlistId] : kept });
  }

  /** Links belong to a music folder, so they start over with another one. */
  setMusicFolder(root: string) {
    const { replaced, kept, inbox } = this.syncChoices();
    this.saveSyncChoices({ root: tidyPath(root), replaced, kept, ...(inbox && !contains(inbox, tidyPath(root)) && { inbox }) });
  }

  private saveSyncChoices(choices: SyncChoices) {
    writeFileAtomic(this.syncFile, JSON.stringify(choices));
  }

  private syncChoices(): SyncChoices {
    return fs.existsSync(this.syncFile) ? (JSON.parse(fs.readFileSync(this.syncFile, 'utf8')) as SyncChoices) : {};
  }

  /** Makes the library match the folders for these files, as one change. */
  async sync(files: string[]) {
    const wanted = new Set(files);
    const found = this.compareFolders().folders.flatMap((f) => f.songs).filter((s) => wanted.has(s.file));
    if (found.length !== wanted.size) fail('The folders have changed. Look at the list again.');
    const songs: EditInputs['syncSongs']['songs'] = [];
    for (const song of found) {
      songs.push({ song, tags: song.kind === 'new' ? readTags(song.file) : null });
      await new Promise(setImmediate); // keeps the window working while many files are read
    }
    this.edit('syncSongs', { songs });
  }

  async inbox(): Promise<InboxReport> {
    return findInbox(this.copy(), this.syncChoices(), this.tagsOf);
  }

  async leftovers(): Promise<LeftoverReport> {
    const db = this.copy();
    return findLeftovers(db, this.syncChoices(), this.leaving(db), this.tagsOf);
  }

  /** What a file says about itself. It is only read again when it has changed. */
  private readonly tagsOf = (file: string): SongTags => {
    const { size, mtimeMs } = fs.statSync(file);
    const stamp = `${size}:${mtimeMs}`;
    const known = this.tags.get(file);
    if (known?.stamp === stamp) return known.tags;
    const tags = readTags(file);
    this.tags.set(file, { stamp, tags });
    return tags;
  };

  setInbox(folder: string) {
    const inbox = tidyPath(folder);
    const choices = this.syncChoices();
    const root = musicRoot(this.copy(), choices);
    if (/^([a-z]:)?$/i.test(inbox)) fail('Choose a folder, not a whole drive.');
    if (root && contains(inbox, root)) fail('Your music folder is in there. Choose a folder that only has new downloads in it.');
    const place = this.compareFolders().folders.find((f) => f.playlistId && f.sure && contains(inbox, `${root}/${f.dir}`));
    if (place) fail(`${place.name} already goes with a playlist. Choose a folder that only has new downloads in it.`);
    this.saveSyncChoices({ ...choices, inbox });
  }

  /** A song in the inbox or the music folder, for playing it. Null for any other file. */
  looseSong(file: string): string | null {
    if (!this.db) return null;
    const choices = this.syncChoices();
    return [choices.inbox, musicRoot(this.db, choices)].some((dir) => dir && contains(dir, file)) ? file : null;
  }

  /** Songs in the inbox and leftover files, by where they are. */
  private chosen(files: string[]) {
    const db = this.copy();
    const choices = this.syncChoices();
    const root = musicRoot(db, choices) ?? fail('Choose your music folder under Sync first.');
    const inbox = new Map(inboxFiles(db, choices)?.files.map((f) => [f.file, f]));
    const leftovers = new Map(leftoverFiles(db, choices, this.leaving(db))?.map((f) => [f.file, f]));
    const owner = new Map(tracksOf(db).map((t) => [fold(t.file), t.id]));
    const songs = [...new Set(files)].map((file) => ({
      ...(inbox.get(file) ?? leftovers.get(file) ?? fail('That song is no longer in the list.')), inInbox: inbox.has(file), contentId: owner.get(fold(file)) ?? null,
    }));
    return { db, root, songs, places: findPlaces(db, root, choices) ?? fail('Your music folder was not found. Is its drive connected?') };
  }

  /** Moves songs from the inbox, or leftover files, to the _Removed folder when the changes are applied. */
  removeSongs(files: string[]) {
    const { db, root, songs } = this.chosen(files);
    const kept = songs.find((s) => s.contentId);
    if (kept) fail(`"${kept.name}" is a track in rekordbox, which would lose its file. Move it to a folder instead.`);
    const taken = new Set(movesOf(db).keys());
    const inbox = path.posix.basename(this.syncChoices().inbox ?? '');
    const moves = songs.map((s) => {
      const wanted = path.posix.join(path.posix.dirname(root), REMOVED, s.inInbox ? inbox : '', s.dir, s.name);
      const to = freeName(wanted, (file) => taken.has(fold(file)) || fs.existsSync(file));
      taken.add(fold(to));
      return { from: s.file, to };
    });
    this.edit('removeSongs', { songs: moves, where: songs[0]?.inInbox ? 'the inbox' : 'your music folder' });
  }

  /** Files songs from the inbox, or leftover files, as one change. The files themselves move when it is applied. */
  fileSongs(files: string[], to: FileTarget) {
    const { db, root, songs, places: { places, parents } } = this.chosen(files);
    let dir: string;
    let playlist: EditInputs['fileSongs']['playlist'];
    if ('playlistId' in to) {
      dir = places.find((p) => p.playlistId === to.playlistId)?.dir ?? fail('No folder goes with that playlist. Link one to it under Sync first.');
      playlist = { id: to.playlistId };
    } else {
      const name = to.name.trim();
      const parent = parents.find((p) => p.dir === to.parent) ?? fail('That folder is no longer there.');
      if (!name || BAD_NAME.test(name) || SKIP.test(name)) fail(`"${name}" can't be the name of a folder.`);
      dir = parent.dir ? `${parent.dir}/${name}` : name;
      if (fs.existsSync(`${root}/${dir}`) || places.some((p) => fold(p.dir) === fold(dir))) fail(`There already is a folder ${dir}. Link a playlist to it under Sync first.`);
      playlist = { name, parentId: parent.home };
    }
    const { toLibrary } = driveMap(db);
    const used = db.prepare('select 1 from djmdContent where FolderPath = ? collate nocase and rb_local_deleted = 0');
    const taken = new Set<string>();
    const isTaken = (file: string) => taken.has(fold(file)) || fs.existsSync(file) || !!used.get(toLibrary(file));
    const moves = songs.map((s) => {
      const wanted = [root, dir, s.name].filter(Boolean).join('/');
      const free = fold(wanted) === fold(s.file) ? s.file : freeName(wanted, isTaken); // a leftover file can be in the right folder already
      // rekordbox keeps the name of a song in its analysis too.
      if (s.contentId && fold(free) !== fold(wanted)) fail(`There already is another "${s.name}" in ${dir}.`);
      taken.add(fold(free));
      return { from: s.file, to: free, contentId: s.contentId, tags: this.tagsOf(s.file) };
    });
    this.edit('fileSongs', { songs: moves, folder: dir, playlist });
    if (!('playlistId' in to)) this.linkFolder(dir, (this.pending.at(-1) as Op<'fileSongs'>).args.playlistId);
  }

  edit<T extends EditType>(type: T, input: EditInputs[T]) {
    const db = this.copy();
    const op = buildOp(db, type, input);
    db.transaction(() => runOp(db, op, new Map()))();
    this.pending.push(op);
    this.savePending();
  }

  undo(): Dropped {
    this.pending.pop();
    return this.rebuild();
  }

  discard(): Dropped {
    this.pending = [];
    return this.refresh();
  }

  /** Writes the pending changes to the real library: rehearse on a new copy, back up, write, verify. */
  async apply(): Promise<Backup> {
    if (!this.pending.length) throw new Error('There are no changes to apply.');
    await this.assertClosed();

    const rehearsal = path.join(this.workDir, 'rehearsal.db');
    this.copyLive(rehearsal);
    let expected: string;
    const trial = openDb(rehearsal);
    try {
      trial.transaction(() => this.replay(trial))();
      expected = this.digest(trial);
    } catch (err) {
      throw new Error(`Your library was not touched. The test run failed: ${messageOf(err)}`);
    } finally {
      trial.close();
      this.discardFile(rehearsal);
    }

    const backup = this.backup(`Before applying ${this.pending.length} change${this.pending.length === 1 ? '' : 's'}`);
    const putBack = await moveAll(this.pending.flatMap(filesOf))
      .catch((err: unknown) => fail(`Your library was not changed: ${messageOf(err)}`));
    try {
      await this.assertClosed();
      this.write(backup, expected);
    } catch (err) {
      await putBack();
      throw err;
    }

    const files = this.removing(this.copy());
    if (files.length) {
      const choices = this.syncChoices();
      const root = musicRoot(this.copy(), choices);
      const { inside = [], outside = [] } = Object.groupBy(files, (f) => (root && fold(f).startsWith(fold(`${root}/`)) ? 'inside' : 'outside'));
      // Next to the music folder, in the same folders as before. Files anywhere else are not the app's to move.
      const moves = inside.map((from) => ({ from, to: path.posix.join(path.posix.dirname(root!), REMOVED, from.slice(root!.length + 1)), waiting: true }));
      writeFileAtomic(this.removedFile, JSON.stringify([...this.removed(), ...moves]));
      if (outside.length) this.saveSyncChoices({ ...choices, replaced: [...new Set([...(choices.replaced ?? []), ...outside])] });
    }
    this.forgetReplaced(this.pending.flatMap(filesOf).filter((f) => f.from !== f.to).map((f) => f.from));
    this.pending = [];
    this.savePending();
    this.refresh();
    return backup;
  }

  /** Does the pending changes on the real library, or leaves it as it was. */
  private write(backup: Backup, expected: string) {
    let committed = false;
    const db = openDb(this.live);
    try {
      const xml = db.transaction(() => this.nextXml(db, this.replay(db))).immediate();
      committed = true;
      if (xml != null) writeFileAtomic(path.join(this.libraryDir, XML), xml);
      if (this.digest(db) !== expected) throw new Error('the saved result did not match the test run');
      db.close();
    } catch (err) {
      db.close();
      if (!committed) throw new Error(`Your library was not changed: ${messageOf(err)}`);
      this.copyBack(backup.dir);
      throw new Error(`Your library was put back from the backup, because ${messageOf(err)}`);
    }
  }

  async restore(id: string) {
    const entry = this.backups().find((b) => b.id === id);
    if (!entry) throw new Error('That backup no longer exists.');
    await this.assertClosed();
    for (const [name, hash] of Object.entries(entry.files)) {
      if (sha(path.join(entry.dir, name)) !== hash) throw new Error('That backup is damaged, so nothing was changed.');
    }
    this.backup(`Before restoring the backup from ${entry.createdAt}`);
    this.copyBack(entry.dir);
    this.pending = [];
    this.savePending();
    this.refresh();
  }

  backups(): Backup[] {
    return fs.readdirSync(this.backupDir)
      .map((id): Backup | null => {
        const dir = path.join(this.backupDir, id);
        try {
          return { id, dir, ...(JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8')) as BackupInfo) };
        } catch {
          return null; // unfinished or unrelated folder
        }
      })
      .filter((b) => b != null)
      .sort((a, b) => b.id.localeCompare(a.id));
  }

  /* ---- internals ---- */

  /** The working copy that edits go to. */
  private copy(): Database {
    return this.db ?? fail('No library is open.');
  }

  private replay(db: Database): PlaylistChanges {
    const playlists: PlaylistChanges = new Map();
    for (const op of this.pending) {
      try {
        runOp(db, op, playlists);
      } catch (err) {
        throw new Error(`"${op.label}": ${messageOf(err)}`);
      }
    }
    checkIntegrity(db);
    return playlists;
  }

  private nextXml(db: Database, playlists: PlaylistChanges): string | null {
    const file = path.join(this.libraryDir, XML);
    if (!playlists.size || !fs.existsSync(file)) return null;
    return syncPlaylistXml(fs.readFileSync(file, 'utf8'), db, playlists);
  }

  private backup(reason: string): Backup {
    const createdAt = new Date().toISOString();
    const id = createdAt.replace(/[:.]/g, '-');
    const dir = path.join(this.backupDir, id);
    fs.mkdirSync(dir);
    const files: Record<string, string> = {};
    for (const name of LIBRARY_FILES) {
      const from = path.join(this.libraryDir, name);
      if (!fs.existsSync(from)) continue;
      const to = path.join(dir, name);
      fs.copyFileSync(from, to);
      files[name] = sha(from);
      if (sha(to) !== files[name]) throw new Error('The backup could not be verified, so nothing was changed.');
    }
    const info: BackupInfo = { createdAt, reason, files, size: fs.statSync(path.join(dir, DB)).size };
    fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(info, null, 2));
    return { id, dir, ...info };
  }

  private copyBack(dir: string) {
    for (const name of LIBRARY_FILES) {
      const from = path.join(dir, name);
      const to = path.join(this.libraryDir, name);
      if (fs.existsSync(from)) {
        fs.copyFileSync(from, `${to}.rbm-tmp`);
        fs.renameSync(`${to}.rbm-tmp`, to);
      } else if (name !== XML) fs.rmSync(to, { force: true }); // leftover journal of the replaced database
    }
  }

  private copyLive(target: string) {
    this.discardFile(target);
    const before = this.liveStamp();
    fs.copyFileSync(this.live, target);
    if (fs.existsSync(`${this.live}-wal`)) fs.copyFileSync(`${this.live}-wal`, `${target}-wal`);
    if (this.liveStamp() !== before) throw new Error('rekordbox is saving its library right now. Try again in a moment.');
    const db = openDb(target);
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    this.copiedStamp = before;
  }

  private liveStamp(): string {
    return [this.live, `${this.live}-wal`].map((f) => {
      const s = fs.statSync(f, { throwIfNoEntry: false });
      return s?.size ? `${s.size}:${s.mtimeMs}` : '-';
    }).join('|');
  }

  libraryChanged(): boolean {
    return this.liveStamp() !== this.copiedStamp;
  }

  digest(db: Database): string {
    const h = createHash('sha256');
    for (const t of ['djmdPlaylist', 'djmdSongPlaylist', 'djmdContent', 'djmdArtist', 'djmdAlbum', 'djmdGenre', 'djmdMyTag', 'djmdSongMyTag', 'agentRegistry']) {
      for (const r of db.prepare(`select * from ${t} order by 1`).raw().iterate()) h.update(JSON.stringify(r));
    }
    return h.digest('hex');
  }

  private async assertClosed() {
    const names = await this.runningPrograms();
    if (names.length) throw new Error(`Close rekordbox first. Still running: ${names.join(', ')}.`);
  }

  private discardFile(file: string) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  }

  private savePending() {
    writeFileAtomic(this.pendingFile, JSON.stringify(this.pending));
  }
}
