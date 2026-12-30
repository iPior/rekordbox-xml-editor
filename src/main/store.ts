// Edits go to a working copy of the library and are remembered as a list of pending changes.
// The real library is only opened for writing in apply() and restore(), and both back it up first.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DuplicateReport, LibraryState, MissingReport } from '../shared/library.ts';
import type { BackupSummary, Dropped, EditInputs, EditType } from '../shared/messages.ts';
import { openDb, readLibrary, type Database } from './db.ts';
import { findDuplicates } from './duplicates.ts';
import { fail, messageOf } from './errors.ts';
import { findMissing } from './missing.ts';
import { buildOp, checkIntegrity, runOp, type Op } from './ops.ts';
import { syncPlaylistXml, type PlaylistChanges } from './playlist-xml.ts';

const DB = 'master.db';
const XML = 'masterPlaylists6.xml';
const LIBRARY_FILES = [DB, `${DB}-wal`, `${DB}-shm`, XML];

const sha = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function writeFileAtomic(file: string, data: string) {
  const tmp = `${file}.rbm-tmp`;
  fs.writeFileSync(tmp, data, { flush: true });
  fs.renameSync(tmp, file);
}

/** What is written to backup.json. */
interface BackupInfo {
  createdAt: string;
  reason: string;
  files: Record<string, string>; // name -> hash
  size: number;
}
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
  private readonly runningPrograms: () => Promise<string[]>;
  private readonly live: string;
  private readonly base: string; // untouched copy, for undo
  private readonly work: string; // copy with the pending changes in it
  private copiedStamp = '';
  pending: Op[] = [];
  db: Database | null = null;

  constructor({ libraryDir, dataDir, runningPrograms }: StoreOptions) {
    this.libraryDir = libraryDir;
    this.workDir = path.join(dataDir, 'working-copy');
    this.backupDir = path.join(dataDir, 'backups');
    this.pendingFile = path.join(dataDir, 'pending.json');
    this.notDuplicatesFile = path.join(dataDir, 'not-duplicates.json');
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
    return this.rebuild();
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
    return { ...readLibrary(this.copy()), pending: this.pending.map((op) => op.label), libraryChanged: this.libraryChanged() };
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
    await this.assertClosed();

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

    this.pending = [];
    this.savePending();
    this.refresh();
    return backup;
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
    for (const t of ['djmdPlaylist', 'djmdSongPlaylist', 'djmdContent', 'djmdGenre', 'djmdMyTag', 'djmdSongMyTag', 'agentRegistry']) {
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
