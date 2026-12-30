// Edits go to a working copy of the library and are remembered as a list of pending changes.
// The real library is only opened for writing in apply() and restore(), and both back it up first.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { openDb, readLibrary } = require('./db');
const { buildOp, runOp, checkIntegrity } = require('./ops');
const { syncPlaylistXml } = require('./playlist-xml');
const { findMissing } = require('./missing');

const DB = 'master.db';
const XML = 'masterPlaylists6.xml';
const LIBRARY_FILES = [DB, `${DB}-wal`, `${DB}-shm`, XML];

const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function writeFileAtomic(file, data) {
  const tmp = `${file}.rbm-tmp`;
  fs.writeFileSync(tmp, data, { flush: true });
  fs.renameSync(tmp, file);
}

class Store {
  /**
   * @param {string} libraryDir folder holding rekordbox's master.db
   * @param {string} dataDir    this app's own folder (working copy, pending changes, backups)
   * @param {() => Promise<string[]>} runningPrograms names of open rekordbox programs
   */
  constructor({ libraryDir, dataDir, runningPrograms }) {
    this.libraryDir = libraryDir;
    this.workDir = path.join(dataDir, 'working-copy');
    this.backupDir = path.join(dataDir, 'backups');
    this.pendingFile = path.join(dataDir, 'pending.json');
    this.runningPrograms = runningPrograms;
    this.live = path.join(libraryDir, DB);
    this.base = path.join(this.workDir, 'base.db'); // untouched copy, for undo
    this.work = path.join(this.workDir, 'work.db'); // copy with the pending changes in it
    this.pending = [];
    this.db = null;
    fs.mkdirSync(this.workDir, { recursive: true });
    fs.mkdirSync(this.backupDir, { recursive: true });
  }

  /** Opens the library. Returns labels of pending changes that no longer fit and were dropped. */
  open() {
    if (fs.existsSync(this.pendingFile)) this.pending = JSON.parse(fs.readFileSync(this.pendingFile, 'utf8'));
    return this.refresh();
  }

  close() {
    this.db?.close();
    this.db = null;
  }

  /** Takes a new copy of the real library and re-does the pending changes on it. */
  refresh() {
    if (!fs.existsSync(this.live)) throw new Error(`No rekordbox library found at ${this.live}`);
    this.close();
    this.copyLive(this.base);
    return this.rebuild();
  }

  rebuild() {
    this.close();
    this.discardFile(this.work);
    fs.copyFileSync(this.base, this.work);
    this.db = openDb(this.work);
    const dropped = [];
    this.pending = this.pending.filter((op) => {
      try {
        this.db.transaction(() => runOp(this.db, op, new Map()))();
        return true;
      } catch (err) {
        dropped.push(`${op.label} (${err.message})`);
        return false;
      }
    });
    this.savePending();
    return dropped;
  }

  state() {
    return { ...readLibrary(this.db), pending: this.pending.map((op) => op.label), libraryChanged: this.libraryChanged() };
  }

  missing() {
    return findMissing(this.db);
  }

  edit(type, input) {
    const op = buildOp(this.db, type, input);
    this.db.transaction(() => runOp(this.db, op, new Map()))();
    this.pending.push(op);
    this.savePending();
  }

  undo() {
    this.pending.pop();
    return this.rebuild();
  }

  discard() {
    this.pending = [];
    return this.refresh();
  }

  /** Writes the pending changes to the real library: rehearse on a new copy, back up, write, verify. */
  async apply() {
    if (!this.pending.length) throw new Error('There are no changes to apply.');
    await this.assertClosed();

    const rehearsal = path.join(this.workDir, 'rehearsal.db');
    this.copyLive(rehearsal);
    let expected;
    const trial = openDb(rehearsal);
    try {
      trial.transaction(() => this.replay(trial))();
      expected = this.digest(trial);
    } catch (err) {
      throw new Error(`Your library was not touched. The test run failed: ${err.message}`);
    } finally {
      trial.close();
      this.discardFile(rehearsal);
    }

    const backup = this.backup(`Before applying ${this.pending.length} change${this.pending.length === 1 ? '' : 's'}`);
    await this.assertClosed();

    let committed = false;
    const db = openDb(this.live);
    try {
      db.transaction(() => {
        const playlists = this.replay(db);
        this.newXml = this.nextXml(db, playlists);
      }).immediate();
      committed = true;
      if (this.newXml != null) writeFileAtomic(path.join(this.libraryDir, XML), this.newXml);
      if (this.digest(db) !== expected) throw new Error('the saved result did not match the test run');
      db.close();
    } catch (err) {
      db.close();
      if (!committed) throw new Error(`Your library was not changed: ${err.message}`);
      this.copyBack(backup.dir);
      throw new Error(`Your library was put back from the backup, because ${err.message}`);
    }

    this.pending = [];
    this.savePending();
    this.refresh();
    return backup;
  }

  async restore(id) {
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

  backups() {
    return fs.readdirSync(this.backupDir)
      .map((id) => {
        const dir = path.join(this.backupDir, id);
        try {
          return { id, dir, ...JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8')) };
        } catch {
          return null; // unfinished or unrelated folder
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.id.localeCompare(a.id));
  }

  /* ---- internals ---- */

  replay(db) {
    const playlists = new Map();
    for (const op of this.pending) {
      try {
        runOp(db, op, playlists);
      } catch (err) {
        throw new Error(`"${op.label}": ${err.message}`);
      }
    }
    checkIntegrity(db);
    return playlists;
  }

  nextXml(db, playlists) {
    const file = path.join(this.libraryDir, XML);
    if (!playlists.size || !fs.existsSync(file)) return null;
    return syncPlaylistXml(fs.readFileSync(file, 'utf8'), db, playlists);
  }

  backup(reason) {
    const createdAt = new Date().toISOString();
    const id = createdAt.replace(/[:.]/g, '-');
    const dir = path.join(this.backupDir, id);
    fs.mkdirSync(dir);
    const files = {};
    for (const name of LIBRARY_FILES) {
      const from = path.join(this.libraryDir, name);
      if (!fs.existsSync(from)) continue;
      const to = path.join(dir, name);
      fs.copyFileSync(from, to);
      files[name] = sha(from);
      if (sha(to) !== files[name]) throw new Error('The backup could not be verified, so nothing was changed.');
    }
    const info = { createdAt, reason, files, size: fs.statSync(path.join(dir, DB)).size };
    fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(info, null, 2));
    return { id, dir, ...info };
  }

  copyBack(dir) {
    for (const name of LIBRARY_FILES) {
      const from = path.join(dir, name);
      const to = path.join(this.libraryDir, name);
      if (fs.existsSync(from)) {
        fs.copyFileSync(from, `${to}.rbm-tmp`);
        fs.renameSync(`${to}.rbm-tmp`, to);
      } else if (name !== XML) fs.rmSync(to, { force: true }); // leftover journal of the replaced database
    }
  }

  copyLive(target) {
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

  liveStamp() {
    return [this.live, `${this.live}-wal`].map((f) => {
      const s = fs.statSync(f, { throwIfNoEntry: false });
      return s?.size ? `${s.size}:${s.mtimeMs}` : '-';
    }).join('|');
  }

  libraryChanged() {
    return this.liveStamp() !== this.copiedStamp;
  }

  digest(db) {
    const h = createHash('sha256');
    for (const t of ['djmdPlaylist', 'djmdSongPlaylist', 'djmdContent', 'djmdGenre', 'djmdMyTag', 'djmdSongMyTag', 'agentRegistry']) {
      for (const r of db.prepare(`select * from ${t} order by 1`).raw().iterate()) h.update(JSON.stringify(r));
    }
    return h.digest('hex');
  }

  async assertClosed() {
    const names = await this.runningPrograms();
    if (names.length) throw new Error(`Close rekordbox first. Still running: ${names.join(', ')}.`);
  }

  discardFile(file) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  }

  savePending() {
    writeFileAtomic(this.pendingFile, JSON.stringify(this.pending));
  }
}

module.exports = { Store };
