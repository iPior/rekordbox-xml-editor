// Uses a small made-up library. Never touches a real one.
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3-multiple-ciphers');
const KEY = require('../src/lib/key');
const { openDb } = require('../src/lib/db');
const { Store } = require('../src/lib/store');

// run.js splits the tests over several processes: SHARD is "index/total".
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
let count = 0;
const test = (name, fn) => { if (count++ % shards === shard) nodeTest(name, fn); };

const COMMON = `UUID text, rb_data_status integer default 0, rb_local_data_status integer default 0,
  rb_local_deleted integer default 0, rb_local_synced integer default 0, usn integer, rb_local_usn integer,
  created_at text not null, updated_at text not null`;
const T0 = '2026-01-01 00:00:00.000 +00:00';
const XML = `<?xml version="1.0" encoding="UTF-8"?>

<MASTER_PLAYLIST Version="3.0.0" AutomaticSync="0">
  <PRODUCT Name="rekordbox" Version="6.8.1" Company="Pioneer DJ"/>
  <PLAYLISTS>
    <NODE Id="A" ParentId="0" Attribute="1" Timestamp="1" Lib_Type="0" CheckType="0"/>
    <NODE Id="B" ParentId="A" Attribute="0" Timestamp="1" Lib_Type="0" CheckType="0"/>
    <NODE Id="C" ParentId="0" Attribute="0" Timestamp="1" Lib_Type="0" CheckType="0"/>
  </PLAYLISTS>
</MASTER_PLAYLIST>
`;

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbm-test-'));
  const libraryDir = path.join(root, 'library');
  fs.mkdirSync(libraryDir);
  const file = path.join(libraryDir, 'master.db');
  const db = new Database(file);
  db.pragma(`cipher='sqlcipher'`);
  db.pragma('legacy=4');
  db.pragma(`key='${KEY}'`);
  db.pragma('journal_mode=wal');
  db.exec(`
    create table djmdContent (ID text primary key, Title text, ArtistID text, AlbumID text, GenreID text, KeyID text,
      BPM integer, Length integer, Rating integer, ColorID text, Commnt text, StockDate text, DJPlayCount integer, FolderPath text, ${COMMON});
    create table djmdArtist (ID text primary key, Name text, ${COMMON});
    create table djmdAlbum (ID text primary key, Name text, ${COMMON});
    create table djmdKey (ID text primary key, ScaleName text, ${COMMON});
    create table djmdGenre (ID text primary key, Name text, ${COMMON});
    create table djmdColor (ID text primary key, SortKey integer, Commnt text, ${COMMON});
    create table djmdPlaylist (ID text primary key, Seq integer, Name text, ImagePath text, Attribute integer,
      ParentID text, SmartList text, ${COMMON});
    create table djmdSongPlaylist (ID text primary key, PlaylistID text, ContentID text, TrackNo integer, ${COMMON});
    create table djmdMyTag (ID text primary key, Seq integer, Name text, Attribute integer, ParentID text, ${COMMON});
    create table djmdSongMyTag (ID text primary key, MyTagID text, ContentID text, TrackNo integer, ${COMMON});
    create table agentRegistry (registry_id text primary key, int_1 integer, created_at text, updated_at text);
    insert into agentRegistry values ('localUpdateCount', 100, '${T0}', '${T0}');`);
  const add = (table, r) => {
    const v = { created_at: T0, updated_at: T0, ...r };
    const k = Object.keys(v);
    db.prepare(`insert into ${table} (${k}) values (${k.map((x) => '@' + x)})`).run(v);
  };
  for (let i = 1; i <= 5; i++) add('djmdContent', { ID: `${i}`, Title: `Track ${i}`, BPM: 12800, Rating: 0, ColorID: '0', Commnt: '' });
  add('djmdContent', { ID: '9', Title: 'Synced', Rating: 0, ColorID: '0', Commnt: '', usn: 7 });
  add('djmdGenre', { ID: '50', Name: 'House' });
  add('djmdColor', { ID: '2', SortKey: 2, Commnt: 'Red' });
  add('djmdPlaylist', { ID: '10', Seq: 1, Name: 'Folder', Attribute: 1, ParentID: 'root' });
  add('djmdPlaylist', { ID: '11', Seq: 1, Name: 'Inside', Attribute: 0, ParentID: '10' });
  add('djmdPlaylist', { ID: '12', Seq: 2, Name: 'Top', Attribute: 0, ParentID: 'root' });
  add('djmdPlaylist', { ID: '200000', Seq: 3, Name: 'CUE Analysis Playlist', Attribute: 0, ParentID: 'root' });
  for (let i = 1; i <= 4; i++) add('djmdSongPlaylist', { ID: `s${i}`, PlaylistID: '11', ContentID: `${i}`, TrackNo: i });
  add('djmdMyTag', { ID: '1', Seq: 1, Name: 'Mood', Attribute: 1, ParentID: 'root', usn: 1 });
  add('djmdMyTag', { ID: '20', Seq: 1, Name: 'Dark', Attribute: 0, ParentID: '1', usn: 2 });
  db.close();
  fs.writeFileSync(path.join(libraryDir, 'masterPlaylists6.xml'), XML);

  const running = [];
  const make = () => new Store({ libraryDir, dataDir: path.join(root, 'data'), runningPrograms: async () => [...running] });
  const store = make();
  store.open();
  const stores = [store];
  t.after(() => {
    stores.forEach((s) => s.close());
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    store, running, libraryDir, file,
    reopen: () => { const s = make(); stores.push(s); return s; },
    xml: () => fs.readFileSync(path.join(libraryDir, 'masterPlaylists6.xml'), 'utf8'),
    live: (sql) => { const d = openDb(file); try { return d.prepare(sql).all(); } finally { d.close(); } },
    order: (id) => store.state().entries.filter((e) => e.playlistId === id).map((e) => e.contentId).join(''),
    find: (name) => store.state().playlists.find((p) => p.name === name),
  };
}

test('edits stay on the working copy until applied', async (t) => {
  const { store, file, live, find } = setup(t);
  const before = fs.readFileSync(file);
  store.edit('createPlaylist', { name: 'New' });
  store.edit('setTrackField', { contentIds: ['1', '2'], field: 'rating', value: 4 });
  assert.ok(find('New'));
  assert.deepEqual(fs.readFileSync(file), before);
  await store.apply();
  assert.equal(live(`select count(*) n from djmdPlaylist where Name = 'New'`)[0].n, 1);
  assert.equal(live('select count(*) n from djmdContent where Rating = 4')[0].n, 2);
  assert.equal(store.pending.length, 0);
});

test('each change takes the next number from the rekordbox change counter', async (t) => {
  const { store, live } = setup(t);
  store.edit('setTrackField', { contentIds: ['1', '2'], field: 'comment', value: 'hi' });
  store.edit('setTrackField', { contentIds: ['3'], field: 'color', value: '2' });
  await store.apply();
  assert.deepEqual(live('select rb_local_usn u from djmdContent where ID in (1, 2, 3) order by ID').map((r) => r.u), [101, 101, 102]);
  assert.equal(live('select int_1 n from agentRegistry')[0].n, 102);
  assert.match(live('select updated_at u from djmdContent where ID = 1')[0].u, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \+00:00$/);
});

test('adding, removing and reordering keeps track numbers in sequence', (t) => {
  const { store, order } = setup(t);
  store.edit('addTracks', { playlistId: '11', contentIds: ['5', '1'] }); // 1 is already there
  assert.equal(order('11'), '12345');
  store.edit('reorderTracks', { playlistId: '11', entryIds: ['s4', 's3'], beforeId: 's1' });
  assert.equal(order('11'), '34125');
  store.edit('reorderTracks', { playlistId: '11', entryIds: ['s3'], beforeId: null });
  assert.equal(order('11'), '41253');
  store.edit('removeTracks', { playlistId: '11', entryIds: ['s1', 's2'] });
  assert.equal(order('11'), '453');
  assert.deepEqual(store.state().entries.filter((e) => e.playlistId === '11').map((e) => e.trackNo), [1, 2, 3]);
  assert.throws(() => store.edit('addTracks', { playlistId: '11', contentIds: ['5'] }), /Already in/);
});

test('playlist changes also update masterPlaylists6.xml and leave the rest of it alone', async (t) => {
  const { store, xml, find } = setup(t);
  store.edit('createPlaylist', { name: 'New', parentId: '10' });
  const id = BigInt(find('New').id).toString(16).toUpperCase();
  store.edit('movePlaylist', { id: '12', parentId: '10', beforeId: '11' });
  await store.apply();
  assert.match(xml(), new RegExp(`<NODE Id="${id}" ParentId="A" Attribute="0" Timestamp="\\d{13}" Lib_Type="0" CheckType="0"/>`));
  assert.match(xml(), /<NODE Id="C" ParentId="A" Attribute="0"/);
  assert.match(xml(), /<NODE Id="A" ParentId="0" Attribute="1" Timestamp="\d{13}" /); // its folder, as rekordbox does
  store.edit('deletePlaylist', { id: '10' });
  await store.apply();
  assert.doesNotMatch(xml(), /<NODE/);
  assert.match(xml(), /<PLAYLISTS>\s*<\/PLAYLISTS>/);
});

test('changing the tracks in a playlist updates only its timestamp in masterPlaylists6.xml', async (t) => {
  const { store, xml } = setup(t);
  store.edit('removeTracks', { playlistId: '11', entryIds: ['s1'] });
  await store.apply();
  assert.equal(xml().replace(/(Id="B".*Timestamp=")\d{13}"/, '$11"'), XML);
  assert.notEqual(xml(), XML);
});

test('the encrypted names rekordbox 7.3 gives Spotify tracks are not shown', (t) => {
  const { store } = setup(t);
  store.db.exec(`
    insert into djmdArtist (ID, Name, created_at, updated_at) values ('70', '$A7:v1:YQ==:Yg==', '${T0}', '${T0}');
    update djmdContent set Title = '$A7:v1:Yw==:ZA==', ArtistID = '70', FolderPath = 'spotify:track:x' where ID = '1'`);
  const tracks = new Map(store.state().tracks.map((x) => [x.id, x]));
  assert.deepEqual([tracks.get('1').title, tracks.get('1').artist, tracks.get('1').spotify], [null, null, 1]);
  assert.equal(tracks.get('2').title, 'Track 2');
});

test('deleting a folder removes everything inside it, and undo brings it back', (t) => {
  const { store, order } = setup(t);
  store.edit('deletePlaylist', { id: '10' });
  assert.equal(store.state().playlists.some((p) => ['10', '11'].includes(p.id)), false);
  assert.equal(store.state().entries.length, 0);
  store.undo();
  assert.equal(order('11'), '1234');
});

test('a folder cannot be moved inside itself', (t) => {
  const { store, find } = setup(t);
  store.edit('createPlaylist', { name: 'Sub', parentId: '10', folder: true });
  assert.throws(() => store.edit('movePlaylist', { id: '10', parentId: find('Sub').id }), /inside itself/);
  assert.equal(store.pending.length, 1);
});

test('genres are reused or created, and can be cleared', (t) => {
  const { store } = setup(t);
  const genre = (id) => store.state().tracks.find((x) => x.id === id).genre;
  store.edit('setTrackField', { contentIds: ['1'], field: 'genre', value: 'House' });
  store.edit('setTrackField', { contentIds: ['2', '3'], field: 'genre', value: 'Dub' });
  assert.deepEqual(store.state().genres, ['Dub', 'House']);
  store.edit('setTrackField', { contentIds: ['2'], field: 'genre', value: '' });
  assert.deepEqual(['1', '2', '3'].map(genre), ['House', null, 'Dub']);
});

test('My Tags can be created, added once and removed', (t) => {
  const { store } = setup(t);
  store.edit('createTag', { name: 'Peak', categoryId: '1' });
  const tagId = store.state().myTags.find((x) => x.name === 'Peak').id;
  store.edit('addTag', { tagId, contentIds: ['1', '2'] });
  store.edit('addTag', { tagId, contentIds: ['2', '3'] });
  assert.deepEqual(store.state().trackTags.map((x) => x.contentId).sort(), ['1', '2', '3']);
  assert.equal(store.db.prepare('select count(*) n from djmdSongMyTag where TrackNo is not null').get().n, 0); // as rekordbox does
  store.edit('removeTag', { tagId, contentIds: ['1', '3'] });
  assert.deepEqual(store.state().trackTags.map((x) => x.contentId), ['2']);
});

test('items managed by rekordbox or cloud sync are refused', (t) => {
  const { store } = setup(t);
  assert.throws(() => store.edit('deletePlaylist', { id: '200000' }), /managed by rekordbox/);
  assert.throws(() => store.edit('setTrackField', { contentIds: ['1', '9'], field: 'rating', value: 3 }), /Cloud Library Sync/);
  assert.equal(store.pending.length, 0);
  assert.equal(store.state().tracks.find((x) => x.id === '1').rating, 0); // the whole edit was rolled back
});

test('nothing is written while rekordbox is open', async (t) => {
  const { store, running, file } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const before = fs.readFileSync(file);
  running.push('rekordbox.exe');
  await assert.rejects(store.apply(), /Close rekordbox first/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(store.backups().length, 0);
  assert.equal(store.pending.length, 1);
});

test('a failure after saving puts the library back from the backup', async (t) => {
  const { store, live, xml, libraryDir } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const real = store.digest;
  let calls = 0;
  store.digest = (db) => (++calls === 2 ? 'mismatch' : real.call(store, db));
  await assert.rejects(store.apply(), /put back from the backup/);
  assert.equal(live('select Name n from djmdPlaylist where ID = 12')[0].n, 'Top');
  assert.equal(xml(), XML);
  assert.equal(store.pending.length, 1);
  assert.deepEqual(fs.readdirSync(libraryDir).filter((f) => f.includes('tmp')), []);
});

test('restoring a backup returns the library to how it was, and backs up the current one', async (t) => {
  const { store, live, xml } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const { id } = await store.apply();
  await store.restore(id);
  assert.equal(live('select Name n from djmdPlaylist where ID = 12')[0].n, 'Top');
  assert.equal(xml(), XML);
  assert.equal(store.backups().length, 2);
});

test('a damaged backup is refused', async (t) => {
  const { store, live } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const { id, dir } = await store.apply();
  fs.appendFileSync(path.join(dir, 'master.db'), 'x');
  await assert.rejects(store.restore(id), /damaged/);
  assert.equal(live('select Name n from djmdPlaylist where ID = 12')[0].n, 'Renamed');
});

test('pending changes survive a restart and are re-done when rekordbox changed the library', async (t) => {
  const { store, reopen, file, live } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  store.edit('setTrackField', { contentIds: ['1'], field: 'rating', value: 5 });
  store.close();
  const db = openDb(file); // stands in for rekordbox
  db.exec(`delete from djmdPlaylist where ID = '12'; update djmdContent set Commnt = 'from rekordbox' where ID = '1'`);
  db.close();
  const next = reopen();
  const dropped = next.open();
  assert.equal(dropped.length, 1);
  assert.match(dropped[0], /Renamed/);
  await next.apply();
  assert.deepEqual(live('select Rating r, Commnt c from djmdContent where ID = 1'), [{ r: 5, c: 'from rekordbox' }]);
});

test('applying stops if rekordbox removed something a change needs', async (t) => {
  const { store, file, live } = setup(t);
  store.edit('setTrackField', { contentIds: ['1'], field: 'rating', value: 5 });
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const db = openDb(file);
  db.exec(`delete from djmdPlaylist where ID = '12'`);
  db.close();
  assert.equal(store.libraryChanged(), true);
  await assert.rejects(store.apply(), /not touched/);
  assert.equal(live('select Rating r from djmdContent where ID = 1')[0].r, 0);
  assert.equal(store.backups().length, 0);
});
