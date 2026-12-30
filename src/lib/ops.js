// Every edit is a small, self-contained operation. buildOp() turns a request from the window into
// one, choosing any new IDs up front, so replaying it on another copy gives an identical result.

const fs = require('node:fs');
const { randomUUID, randomInt } = require('node:crypto');
const { findMissing } = require('./missing');

const PROTECTED_PLAYLISTS = new Set(['100000', '200000']); // created and managed by rekordbox
const PLAYLIST = 0;
const FOLDER = 1;

const timestamp = () => new Date().toISOString().replace('T', ' ').replace('Z', ' +00:00');
const fail = (msg) => { throw new Error(msg); };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function cleanName(name) {
  const s = String(name ?? '').trim();
  if (!s) fail('A name is required.');
  if (s.length > 255) fail('That name is too long.');
  return s;
}

function idList(ids) {
  if (!Array.isArray(ids) || !ids.length) fail('Nothing is selected.');
  return [...new Set(ids.map(String))];
}

function newId(db, table) {
  for (;;) {
    const id = String(randomInt(1_000_000, 2 ** 28));
    if (!db.prepare(`select 1 from ${table} where ID = ?`).get(id)) return id;
  }
}

/* ---- lookups that also enforce what may be edited ---- */

function row(db, table, id, what) {
  const r = db.prepare(`select * from ${table} where ID = ? and rb_local_deleted = 0`).get(String(id));
  return r ?? fail(`${what} no longer exists.`);
}

// Rows with a "usn" have been through Cloud Library Sync, which has its own rules for changes.
function local(r, what) {
  if (r.usn != null) fail(`${what} is managed by Cloud Library Sync, so it can't be edited here.`);
  return r;
}

const getTrack = (db, id) => local(row(db, 'djmdContent', id, 'A selected track'), 'A selected track');

function getPlaylist(db, id) {
  const p = row(db, 'djmdPlaylist', id, 'That playlist');
  if (PROTECTED_PLAYLISTS.has(p.ID)) fail(`"${p.Name}" is managed by rekordbox, so it can't be edited here.`);
  return local(p, `"${p.Name}"`);
}

function getTrackPlaylist(db, id) {
  const p = getPlaylist(db, id);
  if (p.Attribute !== PLAYLIST) fail(`"${p.Name}" is not a regular playlist.`);
  return p;
}

function checkParent(db, id) {
  if (id !== 'root' && getPlaylist(db, id).Attribute !== FOLDER) fail('Playlists can only go inside folders.');
}

const siblings = (db, parentId) => db.prepare(`
  select ID, Seq, usn from djmdPlaylist where ParentID = ? and rb_local_deleted = 0 order by Seq, Name`).all(parentId);

const songs = (db, playlistId) => db.prepare(`
  select ID, TrackNo, usn from djmdSongPlaylist
  where PlaylistID = ? and rb_local_deleted = 0 order by TrackNo`).all(playlistId);

/* ---- the edits themselves; c = { db, usn, ts, playlists } ---- */

// Notes which playlists masterPlaylists6.xml must catch up on. `timeOnly` is for changes that
// rekordbox records there as a new timestamp and nothing else.
function touch(c, id, timeOnly = false) {
  if (id === 'root') return;
  c.playlists.set(id, { ts: c.ts, timeOnly: timeOnly && (c.playlists.get(id)?.timeOnly ?? true) });
}

function insert(c, table, values) {
  const all = { ...values, rb_local_usn: c.usn, created_at: c.ts, updated_at: c.ts };
  const keys = Object.keys(all);
  c.db.prepare(`insert into ${table} (${keys.join(', ')}) values (${keys.map((k) => '@' + k).join(', ')})`).run(all);
}

function renumberSongs(c, ordered) {
  const set = c.db.prepare('update djmdSongPlaylist set TrackNo = ?, rb_local_usn = ?, updated_at = ? where ID = ?');
  ordered.forEach((s, i) => {
    if (s.TrackNo !== i + 1) set.run(i + 1, c.usn, c.ts, local(s, 'A playlist entry').ID);
  });
}

function placePlaylist(c, id, parentId, beforeId) {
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

const handlers = {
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
    const remove = (pid) => {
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

  setTrackField(c, { contentIds, field, value, genre }) {
    const column = { rating: 'Rating', color: 'ColorID', comment: 'Commnt', genre: 'GenreID' }[field];
    let v = value;
    if (field === 'genre' && value) {
      const find = c.db.prepare('select ID from djmdGenre where Name = ? and rb_local_deleted = 0').pluck();
      if (!find.get(value)) insert(c, 'djmdGenre', { ID: genre.id, Name: value, UUID: genre.uuid });
      v = find.get(value);
    } else if (field === 'genre') v = null;
    const set = c.db.prepare(`
      update djmdContent set ${column} = ?, rb_local_usn = ?, updated_at = ?
      where ID = ? and ${column} is not ?`);
    for (const id of contentIds) set.run(v, c.usn, c.ts, getTrack(c.db, id).ID, v);
  },

  createTag(c, { id, uuid, name, categoryId }) {
    if (row(c.db, 'djmdMyTag', categoryId, 'That tag category').Attribute !== 1) fail('Tags must go inside a category.');
    const seq = c.db.prepare('select coalesce(max(Seq), 0) + 1 from djmdMyTag where ParentID = ?').pluck().get(categoryId);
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
    const get = c.db.prepare('select ID, usn from djmdSongMyTag where MyTagID = ? and ContentID = ? and rb_local_deleted = 0');
    const del = c.db.prepare('delete from djmdSongMyTag where ID = ?');
    for (const cid of contentIds) for (const s of get.all(tagId, cid)) del.run(local(s, 'A tag').ID);
  },

  // moves: the track gets its file's new place. swaps: playlists use another track that has the same file.
  reconnectTracks(c, { moves, swaps }) {
    const used = c.db.prepare('select 1 from djmdContent where FolderPath = ? and rb_local_deleted = 0');
    // Relocate in rekordbox 7.3 changes these same columns and also sets the file ID to 0.
    const move = c.db.prepare(`
      update djmdContent set FolderPath = ?, rb_file_id = '0', rb_local_usn = ?, updated_at = ? where ID = ?`);
    for (const m of moves) {
      const t = getTrack(c.db, m.id);
      if (t.FolderPath !== m.from) fail(`"${t.Title}" has been given another file since.`);
      if (used.get(m.to)) fail(`The file for "${t.Title}" is used by another track now.`);
      if (!fs.existsSync(m.file)) fail(`The file for "${t.Title}" is no longer at ${m.file}.`);
      move.run(m.to, c.usn, c.ts, t.ID);
    }
    const inPlaylists = c.db.prepare(`
      select s.ID, s.PlaylistID, s.usn from djmdSongPlaylist s join djmdPlaylist p on p.ID = s.PlaylistID
      where s.ContentID = ? and s.rb_local_deleted = 0 and p.rb_local_deleted = 0 and p.Attribute = ${PLAYLIST}`);
    const has = c.db.prepare('select 1 from djmdSongPlaylist where PlaylistID = ? and ContentID = ? and rb_local_deleted = 0');
    const swap = c.db.prepare('update djmdSongPlaylist set ContentID = ?, rb_local_usn = ?, updated_at = ? where ID = ?');
    const del = c.db.prepare('delete from djmdSongPlaylist where ID = ?');
    for (const { from, to } of swaps) {
      row(c.db, 'djmdContent', to, 'A replacement track');
      for (const s of inPlaylists.all(from)) {
        if (PROTECTED_PLAYLISTS.has(s.PlaylistID)) continue;
        getTrackPlaylist(c.db, s.PlaylistID);
        local(s, 'A playlist entry');
        if (has.get(s.PlaylistID, to)) {
          del.run(s.ID);
          renumberSongs(c, songs(c.db, s.PlaylistID));
        } else swap.run(to, c.usn, c.ts, s.ID);
        touch(c, s.PlaylistID, true);
      }
    }
  },
};

/** Runs one operation inside the caller's transaction. Adds changed playlists to the `playlists` map. */
function runOp(db, op, playlists) {
  const usn = db.prepare(`
    update agentRegistry set int_1 = int_1 + 1 where registry_id = 'localUpdateCount' returning int_1`).pluck().get();
  if (!Number.isInteger(usn)) fail("rekordbox's change counter was not found, so nothing was saved.");
  handlers[op.type]({ db, usn, ts: op.ts, playlists }, op.args);
}

/* ---- requests from the window -> operations ---- */

const withIds = (ids) => ids.map((contentId) => ({ id: randomUUID(), uuid: randomUUID(), contentId }));

const builders = {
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
  reorderTracks(db, { playlistId, entryIds, beforeId = null }) {
    const ids = idList(entryIds);
    return [{ playlistId: String(playlistId), entryIds: ids, beforeId: beforeId && String(beforeId) },
      `Reorder ${plural(ids.length, 'track')} in "${getTrackPlaylist(db, playlistId).Name}"`];
  },
  setTrackField(db, { contentIds, field, value }) {
    const ids = idList(contentIds);
    const args = { contentIds: ids, field };
    let shown;
    if (field === 'rating') {
      if (!Number.isInteger(value) || value < 0 || value > 5) fail('Ratings go from 0 to 5.');
      args.value = value;
      shown = value ? plural(value, 'star') : 'none';
    } else if (field === 'color') {
      args.value = String(value || '0');
      shown = args.value === '0' ? 'none' : row(db, 'djmdColor', args.value, 'That colour').Commnt;
    } else if (field === 'comment') {
      args.value = String(value ?? '');
      shown = args.value ? `"${args.value.slice(0, 60)}"` : 'empty';
    } else if (field === 'genre') {
      args.value = value ? cleanName(value) : '';
      args.genre = { id: newId(db, 'djmdGenre'), uuid: randomUUID() };
      shown = args.value ? `"${args.value}"` : 'none';
    } else fail(`Unknown field: ${field}`);
    return [args, `Set ${field} to ${shown} on ${plural(ids.length, 'track')}`];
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
    const moves = [];
    const swaps = [];
    const taken = new Map(); // file -> track that gets it in this same edit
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
};

function buildOp(db, type, input) {
  if (!Object.hasOwn(builders, type)) fail(`Unknown edit: ${type}`);
  const [args, label] = builders[type](db, input ?? {});
  return { type, args, label, ts: timestamp() };
}

/** Structural checks run after replaying edits, before anything is committed. */
function checkIntegrity(db) {
  const none = (sql, msg) => { if (db.prepare(sql).get()) fail(`Safety check failed: ${msg}`); };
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

module.exports = { buildOp, runOp, checkIntegrity };
