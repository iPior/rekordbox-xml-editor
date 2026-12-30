// Uses a small made-up library. Never touches a real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import nodeTest, { type TestContext } from 'node:test';
import { openDb } from '../src/main/db.ts';
import { addTrack } from '../scripts/add-track.ts';
import { compareLibraries } from '../scripts/compare-libraries.ts';
import { setup, T0, withMusic, XML } from './made-up-library.ts';

// run.js splits the tests over several processes: SHARD is "index/total".
const [shard = 0, shards = 1] = (process.env.SHARD ?? '0/1').split('/').map(Number);
let count = 0;
const test = (name: string, fn: (t: TestContext) => void | Promise<void>) => { if (count++ % shards === shard) void nodeTest(name, fn); };

test('edits stay on the working copy until applied', async (t) => {
  const { store, file, live, find } = setup(t);
  const before = fs.readFileSync(file);
  store.edit('createPlaylist', { name: 'New' });
  store.edit('setTrackField', { contentIds: ['1', '2'], field: 'rating', value: 4 });
  assert.ok(find('New'));
  assert.deepEqual(fs.readFileSync(file), before);
  await store.apply();
  assert.equal(live(`select count(*) n from djmdPlaylist where Name = 'New'`)[0]?.n, 1);
  assert.equal(live('select count(*) n from djmdContent where Rating = 4')[0]?.n, 2);
  assert.equal(store.pending.length, 0);
});

test('each change takes the next number from the rekordbox change counter', async (t) => {
  const { store, live } = setup(t);
  store.edit('setTrackField', { contentIds: ['1', '2'], field: 'comment', value: 'hi' });
  store.edit('setTrackField', { contentIds: ['3'], field: 'color', value: '2' });
  await store.apply();
  assert.deepEqual(live('select rb_local_usn u from djmdContent where ID in (1, 2, 3) order by ID').map((r) => r.u), [101, 101, 102]);
  assert.equal(live('select int_1 n from agentRegistry')[0]?.n, 102);
  assert.match(String(live('select updated_at u from djmdContent where ID = 1')[0]?.u), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \+00:00$/);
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
  const id = BigInt(find('New')!.id).toString(16).toUpperCase();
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
  store.db!.exec(`
    insert into djmdArtist (ID, Name, created_at, updated_at) values ('70', '$A7:v1:YQ==:Yg==', '${T0}', '${T0}');
    update djmdContent set Title = '$A7:v1:Yw==:ZA==', ArtistID = '70', FolderPath = 'spotify:track:x' where ID = '1'`);
  const tracks = new Map(store.state().tracks.map((x) => [x.id, x]));
  assert.deepEqual([tracks.get('1')?.title, tracks.get('1')?.artist, tracks.get('1')?.spotify], [null, null, 1]);
  assert.equal(tracks.get('2')?.title, 'Track 2');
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
  assert.throws(() => store.edit('movePlaylist', { id: '10', parentId: find('Sub')!.id }), /inside itself/);
  assert.equal(store.pending.length, 1);
});

test('genres are reused or created, and can be cleared', (t) => {
  const { store } = setup(t);
  const genre = (id: string) => store.state().tracks.find((x) => x.id === id)?.genre;
  store.edit('setTrackField', { contentIds: ['1'], field: 'genre', value: 'House' });
  store.edit('setTrackField', { contentIds: ['2', '3'], field: 'genre', value: 'Dub' });
  assert.deepEqual(store.state().genres, ['Dub', 'House']);
  store.edit('setTrackField', { contentIds: ['2'], field: 'genre', value: '' });
  assert.deepEqual(['1', '2', '3'].map(genre), ['House', null, 'Dub']);
});

test('My Tags can be created, added once and removed', (t) => {
  const { store } = setup(t);
  store.edit('createTag', { name: 'Peak', categoryId: '1' });
  const tagId = store.state().myTags.find((x) => x.name === 'Peak')!.id;
  store.edit('addTag', { tagId, contentIds: ['1', '2'] });
  store.edit('addTag', { tagId, contentIds: ['2', '3'] });
  assert.deepEqual(store.state().trackTags.map((x) => x.contentId).sort(), ['1', '2', '3']);
  assert.equal(store.db!.prepare<[], number>('select count(*) from djmdSongMyTag where TrackNo is not null').pluck().get(), 0); // as rekordbox does
  store.edit('removeTag', { tagId, contentIds: ['1', '3'] });
  assert.deepEqual(store.state().trackTags.map((x) => x.contentId), ['2']);
});

test('items managed by rekordbox or cloud sync are refused', (t) => {
  const { store } = setup(t);
  assert.throws(() => store.edit('deletePlaylist', { id: '200000' }), /managed by rekordbox/);
  assert.throws(() => store.edit('setTrackField', { contentIds: ['1', '9'], field: 'rating', value: 3 }), /Cloud Library Sync/);
  assert.equal(store.pending.length, 0);
  assert.equal(store.state().tracks.find((x) => x.id === '1')?.rating, 0); // the whole edit was rolled back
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
  assert.equal(live('select Name n from djmdPlaylist where ID = 12')[0]?.n, 'Top');
  assert.equal(xml(), XML);
  assert.equal(store.pending.length, 1);
  assert.deepEqual(fs.readdirSync(libraryDir).filter((f) => f.includes('tmp')), []);
});

test('restoring a backup returns the library to how it was, and backs up the current one', async (t) => {
  const { store, live, xml } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const { id } = await store.apply();
  await store.restore(id);
  assert.equal(live('select Name n from djmdPlaylist where ID = 12')[0]?.n, 'Top');
  assert.equal(xml(), XML);
  assert.equal(store.backups().length, 2);
});

test('a damaged backup is refused', async (t) => {
  const { store, live } = setup(t);
  store.edit('renamePlaylist', { id: '12', name: 'Renamed' });
  const { id, dir } = await store.apply();
  fs.appendFileSync(path.join(dir, 'master.db'), 'x');
  await assert.rejects(store.restore(id), /damaged/);
  assert.equal(live('select Name n from djmdPlaylist where ID = 12')[0]?.n, 'Renamed');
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
  assert.match(dropped[0]!, /Renamed/);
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
  assert.equal(live('select Rating r from djmdContent where ID = 1')[0]?.r, 0);
  assert.equal(store.backups().length, 0);
});

/* ---- missing files ---- */

test('a track whose file was moved is pointed at the new place', async (t) => {
  const { store, live, inLibrary, order } = withMusic(t, { 'a/keep.mp3': 'keep', 'a/sub/one.mp3': 'one!' },
    [['1', 'a/one.mp3', 4], ['2', 'a/keep.mp3', 4]]);
  const { tracks, offline } = store.missing();
  assert.equal(offline, 0);
  assert.deepEqual(tracks.map((x) => [x.id, x.playlists, x.options.map((o) => [o.path, o.contentId])]),
    [['1', ['Inside'], [[inLibrary('a/sub/one.mp3'), null]]]]);
  store.edit('reconnectTracks', { items: [{ id: '1', path: inLibrary('a/sub/one.mp3') }] });
  assert.equal(store.missing().tracks.length, 0);
  await store.apply();
  assert.deepEqual(live('select FolderPath p, rb_file_id f, rb_local_usn u from djmdContent where ID = 1'),
    [{ p: inLibrary('a/sub/one.mp3'), f: '0', u: 101 }]);
  assert.equal(order('11'), '1234');
});

test('playlists switch to the track that already has the file, without doubling it', async (t) => {
  const { store, live, order, sql, inLibrary, xml } = withMusic(t, { 'a/sub/one.mp3': 'one!', 'a/x.mp3': '' },
    [['1', 'a/one.mp3', 4], ['5', 'a/sub/one.mp3', 4]]);
  sql((d) => {
    const add = d.prepare(`insert into djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, created_at, updated_at) values (?, ?, ?, ?, '${T0}', '${T0}')`);
    add.run('t1', '12', '5', 1);
    add.run('t2', '12', '1', 2);
    add.run('t3', '12', '3', 3);
    add.run('c1', '200000', '1', 1);
    d.prepare(`insert into djmdCue (ID, ContentID, Kind, InMsec, created_at, updated_at) values ('q', '1', 1, 500, '${T0}', '${T0}')`).run();
    d.prepare('update djmdContent set FolderPath = ? where ID = 2').run(inLibrary('a/x.mp3'));
  });
  store.refresh();
  const track = store.missing().tracks[0]!;
  assert.deepEqual([track.id, track.playlists, track.options[0]?.contentId, track.options[0]?.extras],
    ['1', ['Inside', 'Top'], '5', ['cue points']]);
  store.edit('reconnectTracks', { items: [{ id: '1', path: track.options[0]!.path }] });
  await store.apply();
  assert.equal(order('11'), '5234');
  assert.equal(order('12'), '53');
  assert.deepEqual(live('select ContentID c from djmdSongPlaylist where PlaylistID = 200000'), [{ c: '1' }]);
  assert.deepEqual(live('select FolderPath p from djmdContent where ID = 1'), [{ p: inLibrary('a/one.mp3') }]);
  assert.match(xml(), /Id="B"[^>]*Timestamp="\d{13}"/);
  assert.deepEqual(store.missing().tracks[0]?.playlists, []);
});

test('two broken tracks with the same file end up as one track', async (t) => {
  const { store, order, inLibrary } = withMusic(t, { 'a/sub/one.mp3': 'one!', 'a/x.mp3': '' },
    [['1', 'a/one.mp3', 4], ['2', 'a/x.mp3', 0], ['3', 'b/one.mp3', 4]]);
  store.edit('reconnectTracks', { items: ['1', '3'].map((id) => ({ id, path: inLibrary('a/sub/one.mp3') })) });
  assert.equal(order('11'), '124');
});

test('files that only look alike, or were thrown away, are not offered', async (t) => {
  const { store, inLibrary, sql } = withMusic(t,
    { 'a/x.mp3': '', 'a/size/one.mp3': 'longer', 'a/case/ONE.mp3': 'one!', 'a/$RECYCLE.BIN/one.mp3': 'one!' },
    [['1', 'a/one.mp3', 4], ['2', 'a/x.mp3', 0]]);
  sql((d) => d.prepare("update djmdContent set FolderPath = 'spotify:track:1' where ID = 4").run());
  store.refresh();
  assert.deepEqual(store.missing().tracks.map((x) => [x.id, x.options.length]), [['1', 0]]);
  assert.throws(() => store.edit('reconnectTracks', { items: [{ id: '1', path: inLibrary('a/size/one.mp3') }] }), /no longer there/);
});

test('nothing is saved if a found file disappears before applying', async (t) => {
  const { store, file, music, inLibrary } = withMusic(t, { 'a/x.mp3': '', 'a/sub/one.mp3': 'one!' },
    [['1', 'a/one.mp3', 4], ['2', 'a/x.mp3', 0]]);
  store.edit('reconnectTracks', { items: [{ id: '1', path: inLibrary('a/sub/one.mp3') }] });
  fs.rmSync(path.join(music, 'a/sub/one.mp3'));
  const before = fs.readFileSync(file);
  await assert.rejects(store.apply(), /was not touched.*no longer at/);
  assert.deepEqual(fs.readFileSync(file), before);
});

/* ---- duplicates ---- */

const DUPES: [id: string, name: string, size: number][] = [['1', 'a/one.mp3', 1], ['5', 'b/one.flac', 1], ['2', 'a/two.mp3', 1]];
function withDuplicates(t: TestContext) {
  const s = withMusic(t, { 'a/one.mp3': '1', 'b/one.flac': '1', 'a/two.mp3': '1' }, DUPES);
  s.sql((d) => d.exec(`
    update djmdContent set Title = 'Song', Length = 300, BitRate = 320, Rating = 4 where ID = '1';
    update djmdContent set Title = 'Song', Length = 301, BitRate = 900 where ID = '5';
    insert into djmdSongMyTag (ID, MyTagID, ContentID, created_at, updated_at) values ('m1', '20', '1', '${T0}', '${T0}');
    insert into djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, created_at, updated_at) values
      ('t1', '12', '1', 1, '${T0}', '${T0}'), ('t2', '12', '5', 2, '${T0}', '${T0}'), ('t3', '12', '3', 3, '${T0}', '${T0}'),
      ('c1', '200000', '1', 1, '${T0}', '${T0}')`));
  s.store.refresh();
  return s;
}

test('replacing a duplicate moves its playlists, tags and rating to the kept track, and marks it', async (t) => {
  const { store, live, order, xml } = withDuplicates(t);
  const { copies, versions } = store.duplicates();
  assert.deepEqual(copies.map((g) => g.copies.map((c) => [c.id, c.format, c.lossless, c.bitrate, c.playlists, c.tags])),
    [[['5', 'FLAC', true, 900, ['Top'], []], ['1', 'MP3', false, 320, ['Inside', 'Top'], ['Dark']]]]);
  assert.equal(versions.length, 0);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }] });
  assert.deepEqual(store.state().pending, ['Replace a duplicate of "Song"']);
  assert.equal(store.duplicates().copies.length, 0); // done, though the track is still there
  store.undo();
  assert.equal(store.duplicates().copies.length, 1);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }] });
  await store.apply();
  assert.equal(order('11'), '5234');
  assert.equal(order('12'), '53');
  assert.deepEqual(live('select ContentID c from djmdSongPlaylist where PlaylistID = 200000'), [{ c: '1' }]);
  assert.deepEqual(live('select ID i, Rating r from djmdContent where ID in (1, 5) order by ID'), [{ i: '1', r: 4 }, { i: '5', r: 4 }]);
  assert.deepEqual(live(`select s.ContentID c, t.Name n, t.ParentID p from djmdSongMyTag s join djmdMyTag t on t.ID = s.MyTagID order by 1, 2`),
    [{ c: '1', n: 'Dark', p: '1' }, { c: '1', n: 'Duplicate', p: '1' }, { c: '5', n: 'Dark', p: '1' }]);
  assert.match(xml(), /Id="B"[^>]*Timestamp="\d{13}"/);
  assert.equal(store.duplicates().copies.length, 0);
});

test('the kept track keeps its own rating, and the Duplicate tag is made once', (t) => {
  const { store } = withDuplicates(t);
  store.edit('setTrackField', { contentIds: ['5'], field: 'rating', value: 2 });
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }] });
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['2'] }] });
  assert.equal(store.state().tracks.find((x) => x.id === '5')?.rating, 2);
  assert.equal(store.state().myTags.filter((x) => x.name === 'Duplicate').length, 1);
});

test('merges that make no sense are refused', (t) => {
  const { store, music } = withDuplicates(t);
  const merge = (keepId: string, ...replaceIds: string[]) => () => store.edit('mergeTracks', { groups: [{ keepId, replaceIds }] });
  assert.throws(merge('5'), /Nothing is selected/);
  assert.throws(merge('5', '5'), /only be kept or replaced once/);
  assert.throws(merge('5', '9'), /Cloud Library Sync/);
  assert.throws(merge('5', 'gone'), /no longer exists/);
  fs.rmSync(path.join(music, 'b/one.flac'));
  assert.deepEqual(store.duplicates().copies[0]?.copies.map((c) => [c.id, c.fileMissing]), [['1', false], ['5', true]]);
  assert.throws(merge('5', '1'), /is missing, so keep another copy/);
  assert.equal(store.pending.length, 0);
});

test('tracks marked as not duplicates stay hidden until something new turns up', (t) => {
  const { store, reopen, sql, inLibrary } = withDuplicates(t);
  store.markNotDuplicates(['1', '5'], true);
  assert.deepEqual([store.duplicates().copies.length, store.duplicates().versions.length, store.duplicates().dismissed.length], [0, 0, 1]);
  assert.equal(store.pending.length, 0);
  store.close();
  const next = reopen();
  next.open();
  assert.equal(next.duplicates().copies.length, 0);
  sql((d) => d.prepare(`update djmdContent set Title = 'Song', Length = 300, FolderPath = ? where ID = '4'`).run(inLibrary('a/three.mp3')));
  next.refresh();
  assert.equal(next.duplicates().copies[0]?.copies.length, 3);
  next.markNotDuplicates(['1', '5'], false);
  assert.equal(next.duplicates().dismissed.length, 0);
});

/* ---- scripts for trying things out in rekordbox ---- */

test('comparing two libraries lists what was added, changed and removed, and touches neither', async (t) => {
  const { store, libraryDir, file } = setup(t);
  store.edit('setTrackField', { contentIds: ['1'], field: 'rating', value: 5 });
  store.edit('removeTracks', { playlistId: '11', entryIds: ['s4'] });
  store.edit('createTag', { name: 'Peak', categoryId: '1' });
  const { dir } = await store.apply();
  const before = [fs.readFileSync(file), fs.readdirSync(libraryDir), fs.readdirSync(dir)];
  const lines = compareLibraries(dir, libraryDir).join('\n');
  assert.match(lines, /djmdContent \["1"\]: changed\n {4}Rating: 0 -> 5/);
  assert.match(lines, /djmdSongPlaylist \["s4"\]: removed/);
  assert.match(lines, /djmdMyTag \["\d+"\]: added\n(.*\n)*? {4}Name = "Peak"/);
  assert.match(lines, /agentRegistry \["localUpdateCount"\]: changed\n {4}int_1: 100 -> 103/);
  assert.deepEqual([fs.readFileSync(file), fs.readdirSync(libraryDir), fs.readdirSync(dir)], before);
  assert.deepEqual(compareLibraries(libraryDir, libraryDir), []);
});

test('a track added by the script is like the example, without what belongs to that song', (t) => {
  const { store, libraryDir, music, inLibrary, live } = withMusic(t, { 'a/New Song.wav': 'sound' }, []);
  store.close();
  const file = path.join(music, 'a/New Song.wav');
  const id = addTrack(libraryDir, file, 'Track 1');
  assert.deepEqual(live(`select Title t, BPM b, Commnt c, FolderPath p, FileSize s, FileType f, rb_local_usn u from djmdContent where ID = '${id}'`),
    [{ t: 'New Song', b: 0, c: '', p: inLibrary('a/New Song.wav'), s: 5, f: 11, u: 101 }]);
  assert.throws(() => addTrack(libraryDir, file, 'Track 1'), /already in the library/);
  assert.throws(() => addTrack(libraryDir, file, 'Nope'), /No tracks have/);
});
