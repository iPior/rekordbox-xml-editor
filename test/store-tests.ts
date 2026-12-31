// Uses a small made-up library. Never touches a real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import nodeTest, { type TestContext } from 'node:test';
import { openDb } from '../src/main/db.ts';
import { readCover } from '../src/main/covers.ts';
import { addTrack } from '../scripts/add-track.ts';
import { compareLibraries } from '../scripts/compare-libraries.ts';
import { serveSong } from '../src/main/songs.ts';
import { moveByCopy } from '../src/main/file-moves.ts';
import { readTags } from '../src/main/tags.ts';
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

test('moving tracks takes them out of one playlist and into another as one change', async (t) => {
  const { store, order, live } = setup(t);
  store.edit('addTracks', { playlistId: '12', contentIds: ['2'] });
  store.edit('moveTracks', { playlistId: '11', entryIds: ['s1', 's2', 's3'], toId: '12' }); // 2 is already there
  assert.equal(order('11'), '4');
  assert.equal(order('12'), '213');
  assert.equal(store.pending.at(-1)?.label, 'Move 3 tracks from "Inside" to "Top"');
  store.undo();
  assert.equal(order('11'), '1234');
  assert.equal(order('12'), '2');
  store.edit('moveTracks', { playlistId: '11', entryIds: ['s4'], toId: '12' });
  await store.apply();
  assert.deepEqual(live(`select ContentID c, TrackNo n from djmdSongPlaylist where PlaylistID = '12' order by TrackNo`).map((r) => [r.c, r.n]), [['2', 1], ['4', 2]]);
  assert.throws(() => store.edit('moveTracks', { playlistId: '11', entryIds: ['s1'], toId: '11' }), /Already in/);
  assert.throws(() => store.edit('moveTracks', { playlistId: '11', entryIds: ['s4'], toId: '12' }), /no longer in the playlist/);
  assert.throws(() => store.edit('moveTracks', { playlistId: '11', entryIds: ['s1'], toId: '10' }), /not a regular playlist/);
  assert.throws(() => store.edit('moveTracks', { playlistId: '11', entryIds: ['s1'], toId: '200000' }), /managed by rekordbox/);
});

test('covers come from the library folder, and nothing else in it can be read', async (t) => {
  const { store, file } = setup(t);
  const library = path.dirname(file);
  const dir = path.join(library, 'share/PIONEER/Artwork/a1/b-2');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'artwork.jpg'), 'big');
  fs.writeFileSync(path.join(dir, 'artwork_s.jpg'), 'small');
  const read = async (url: string) => (await readCover(library, url))?.data.toString();
  assert.equal(await read('cover://l/PIONEER/Artwork/a1/b-2/artwork.jpg'), 'big');
  assert.equal(await read('cover://s/PIONEER/Artwork/a1/b-2/artwork.jpg'), 'small');
  assert.equal(await read('cover://m/PIONEER/Artwork/a1/b-2/artwork.jpg'), 'big'); // there is no medium one
  assert.equal(await read('cover://l/PIONEER/Artwork/a1/gone/artwork.jpg'), undefined);
  assert.equal(await read('cover://l/PIONEER/Artwork/../../../master.db'), undefined);
  assert.equal(await read('cover://l/PIONEER/Artwork/%2e%2e/%2e%2e/master.db'), undefined);
  store.db!.exec(`update djmdContent set ImagePath = '/PIONEER/Artwork/a1/b-2/artwork.jpg', FolderPath = 'F:/Music/Tech House/a.b.flac' where ID = '1'`);
  store.db!.exec(`update djmdContent set FolderPath = 'spotify:track:x' where ID = '2'`);
  const tracks = new Map(store.state().tracks.map((x) => [x.id, [x.cover, x.folder, x.format]]));
  assert.deepEqual(tracks.get('1'), ['/PIONEER/Artwork/a1/b-2/artwork.jpg', 'Tech House', 'FLAC']);
  assert.deepEqual(tracks.get('2'), [null, null, null]);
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

test('cues that rekordbox adds by itself and sounds from its sampler are left out of duplicates', (t) => {
  const { store, sql } = withDuplicates(t);
  const cues = () => store.duplicates().copies.map((g) => g.copies.map((c) => [c.id, c.cues]));
  sql((d) => d.exec(`
    insert into djmdCue (ID, ContentID, Kind, InMsec, Comment, created_at, updated_at) values
      ('q1', '1', 0, 40, '1.1Bars', '${T0}', '${T0}'), ('q2', '5', 0, 90, '1.1Bars', '${T0}', '${T0}')`));
  store.refresh();
  assert.deepEqual(cues(), [[['5', []], ['1', []]]]); // the FLAC, and nothing to choose
  sql((d) => d.exec(`
    insert into djmdCue (ID, ContentID, Kind, InMsec, Comment, created_at, updated_at) values
      ('q3', '1', 0, 5000, null, '${T0}', '${T0}'), ('q4', '1', 1, 40, '1.1Bars', '${T0}', '${T0}')`));
  store.refresh();
  assert.deepEqual(cues(), [[['1', ['0@5000', '1@40']], ['5', []]]]); // other cues still count
  sql((d) => d.exec("update djmdContent set SamplerTrackInfo = 369 where ID = '5'"));
  store.refresh();
  assert.deepEqual(cues(), []);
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

/** The start of a FLAC file: 44100 Hz, and what it says about the song. */
function flac(seconds: number, title: string, more: string[] = ['ARTIST=Someone']) {
  const block = (kind: number, data: Buffer) => Buffer.concat([Buffer.from([kind, 0, data.length >> 8, data.length & 255]), data]);
  const text = (s: string) => { const size = Buffer.alloc(4); size.writeUInt32LE(Buffer.byteLength(s)); return Buffer.concat([size, Buffer.from(s)]); };
  const info = Buffer.alloc(34);
  info.writeUIntBE(44100 << 4, 10, 3);
  info.writeUInt32BE(44100 * seconds, 14);
  const tags = [...more, `TITLE=${title}`];
  const many = Buffer.from([tags.length, 0, 0, 0]);
  return Buffer.concat([Buffer.from('fLaC'), block(0, info), block(0x84, Buffer.concat([text('maker'), many, ...tags.map(text)]))]);
}

test('a track added by the script looks like one rekordbox has not analyzed yet', (t) => {
  const { store, libraryDir, music, inLibrary, live } = withMusic(t, { 'a/New Song.wav': 'sound', 'a/file.flac': '' }, []);
  store.close();
  const file = path.join(music, 'a/New Song.wav');
  const id = addTrack(libraryDir, file);
  assert.deepEqual(live(`select Title t, BPM b, Commnt c, FolderPath p, FileSize s, FileType f, rb_file_id i, rb_local_usn u from djmdContent where ID = '${id}'`),
    [{ t: 'New Song', b: 0, c: '', p: inLibrary('a/New Song.wav'), s: 5, f: 11, i: String(fs.statSync(file, { bigint: true }).ino), u: 101 }]);
  assert.deepEqual(live(`select Analysed a, ContentLink c, AnalysisDataPath p, KeyID k, ArtistID r, MasterDBID m, DeviceID d, Length l from djmdContent where ID = '${id}'`),
    [{ a: 0, c: 14, p: '', k: '0', r: null, m: '1', d: 'this-computer', l: 0 }]);
  assert.throws(() => addTrack(libraryDir, file), /already in the library/);
  const other = path.join(music, 'a/file.flac');
  fs.writeFileSync(other, flac(158, 'Żółć (Mix)'));
  assert.deepEqual(live(`select Title t, Length l from djmdContent where ID = '${addTrack(libraryDir, other)}'`), [{ t: 'Żółć (Mix)', l: 158 }]);
});

/** "Inside" (11) and "Other" are next to each other, and so is "New", for songs that still have to be sorted. */
function withFolders(t: TestContext) {
  const s = withMusic(t, {
    'Inside/a.mp3': 'a', 'Inside/d.mp3': 'd', 'Inside/e.mp3': 'e', 'Other/b.mp3': 'moved', 'Other/c.mp3': 'c', 'Loose/x.mp3': 'x', 'Inside/song.m4a': 'm',
  }, [['1', 'Inside/a.mp3', 1], ['2', 'Inside/b.mp3', 5], ['3', 'Other/c.mp3', 1], ['4', 'Inside/d.mp3', 1], ['5', 'Inside/e.mp3', 1]]);
  fs.writeFileSync(path.join(s.music, 'Inside/new.flac'), flac(200, 'Fresh', ['ARTIST=Żabson', 'ARTIST=Someone', 'ALBUM=Record', 'GENRE=House', 'DATE=2024-05-01', 'TRACKNUMBER=3', 'ISRC=X1']));
  s.sql((d) => {
    const add = d.prepare(`insert into djmdPlaylist (ID, Seq, Name, Attribute, ParentID, created_at, updated_at) values (?, ?, ?, 0, '10', '${T0}', '${T0}')`);
    add.run('13', 2, 'Other');
    add.run('14', 3, 'New');
    d.prepare(`insert into djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, created_at, updated_at) values ('n1', '14', '5', 1, '${T0}', '${T0}')`).run();
  });
  s.store.refresh();
  const at = (name: string) => `${s.music}/${name}`;
  const folder = (dir: string) => s.store.compareFolders().folders.find((f) => f.dir === dir)!;
  return { ...s, at, folder };
}

test('folders are compared with the playlists that go with them, and nothing is changed', (t) => {
  const { store, folder, at, music } = withFolders(t);
  assert.deepEqual([store.compareFolders().root, store.compareFolders().unsupported], [music, 1]);
  assert.deepEqual([folder('Inside').playlistId, folder('Other').playlistId, folder('Loose').playlistId], ['11', '13', null]);
  assert.deepEqual(folder('Inside').songs.map((s) => [s.file, s.kind]), [[at('Inside/new.flac'), 'new']]);
  assert.deepEqual(folder('Inside').waiting, [{ playlist: 'New', count: 1 }]);
  assert.deepEqual(folder('Other').songs.map((s) => [s.name, s.kind, s.contentId, s.leaves.map((p) => p.name)]),
    [['b.mp3', 'moved', '2', ['Inside']], ['c.mp3', 'place', '3', []]]);
  assert.deepEqual([folder('Loose').added, folder('Loose').songs, folder('Loose').home], [1, [], '10']);
  assert.equal(store.pending.length, 0);
});

test('syncing adds new songs, follows moved files and leaves songs that wait to be sorted', async (t) => {
  const { store, at, order, live, inLibrary, xml } = withFolders(t);
  await store.sync([at('Inside/new.flac'), at('Other/b.mp3'), at('Other/c.mp3')]);
  assert.deepEqual(store.state().pending, ['Sync folders: add 1 new song, follow 1 moved file, put 1 song in the playlist of its folder']);
  await store.apply();
  const [song] = live(`select c.*, a.Name artist, al.Name album from djmdContent c join djmdArtist a on a.ID = c.ArtistID join djmdAlbum al on al.ID = c.AlbumID where c.Title = 'Fresh'`);
  assert.deepEqual([song?.artist, song?.album, song?.GenreID, song?.ReleaseYear, song?.TrackNo, song?.ISRC, song?.Length, song?.ContentLink, song?.FolderPath, song?.MasterSongID],
    ['Żabson Someone', 'Record', '50', 2024, 3, 'X1', 200, 14, inLibrary('Inside/new.flac'), song?.ID]);
  assert.equal(order('11'), `134${song?.ID}`); // 3 is in both, which can be on purpose
  assert.equal(order('13'), '23');
  assert.equal(order('14'), '5');
  assert.equal(live("select FolderPath p from djmdContent where ID = '2'")[0]?.p, inLibrary('Other/b.mp3'));
  assert.notEqual(xml(), XML);
  assert.deepEqual(store.compareFolders().folders.flatMap((f) => f.songs), []);
  await assert.rejects(store.sync([at('Inside/new.flac')]), /folders have changed/);
});

test('songs with the same new artist share it, and undo takes everything back', async (t) => {
  const { store, music, at, folder } = withFolders(t);
  fs.writeFileSync(path.join(music, 'Inside/two.flac'), flac(100, 'Two', ['ARTIST=Żabson Someone']));
  const before = JSON.stringify(store.state().tracks);
  await store.sync([at('Inside/new.flac'), at('Inside/two.flac')]);
  assert.equal(store.db?.prepare("select count(*) from djmdArtist where Name = 'Żabson Someone'").pluck().get(), 1);
  store.undo();
  assert.equal(JSON.stringify(store.state().tracks), before);
  assert.equal(folder('Inside').songs.length, 2);
});

test('a folder goes with the playlist that was picked, or with none', (t) => {
  const { store, folder, music } = withFolders(t);
  store.linkFolder('Loose', '12');
  assert.deepEqual(folder('Loose').songs.map((s) => [s.name, s.playlistId]), [['x.mp3', '12']]);
  store.linkFolder('Other', '');
  assert.deepEqual([folder('Other').playlistId, folder('Other').songs], [null, []]);
  store.linkFolder('Loose', null);
  assert.equal(folder('Loose').playlistId, null);
  store.edit('createPlaylist', { name: 'Loose', parentId: folder('Loose').home });
  assert.equal(folder('Loose').songs.length, 1);
  store.setMusicFolder(path.join(music, 'Inside'));
  assert.deepEqual(store.compareFolders().folders.map((f) => [f.dir, f.name]), [['', 'Inside']]);
  store.setMusicFolder(path.join(music, 'nowhere'));
  assert.equal(store.compareFolders().connected, false);
});

test('nothing is saved if a new file disappears before applying', async (t) => {
  const { store, at, live } = withFolders(t);
  await store.sync([at('Inside/new.flac')]);
  fs.rmSync(at('Inside/new.flac'));
  await assert.rejects(store.apply(), /was not touched.*no longer at/);
  assert.equal(live("select count(*) n from djmdContent where Title = 'Fresh'")[0]?.n, 0);
});

test('tags are read from MP3 and WAV files, and damaged ones fall back to the file name', (t) => {
  const { music } = withFolders(t);
  const size = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
  const frame = (name: string, data: Buffer) => Buffer.concat([Buffer.from(name), Buffer.from([...size(data.length), 0, 0]), data]);
  const frames = Buffer.concat([
    frame('TIT2', Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from('Żółć', 'utf16le')])),
    frame('TPE1', Buffer.from('\x03One\0Two')), frame('TRCK', Buffer.from('\x034/12')),
  ]);
  const id3 = Buffer.concat([Buffer.from('ID3\x04\0\0'), Buffer.from(size(frames.length)), frames]);
  const audio = Buffer.alloc(160_000); // ten seconds at 128 kbps
  audio.set([0xff, 0xfb, 0x90, 0]);
  const read = (name: string, data: Buffer) => {
    fs.writeFileSync(path.join(music, name), data);
    const { title, artist, trackNo, length } = readTags(path.join(music, name));
    return [title, artist, trackNo, length];
  };
  assert.deepEqual(read('t.mp3', Buffer.concat([id3, audio])), ['Żółć', 'One Two', 4, 10]);
  const block = (name: string, data: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32LE(data.length); return Buffer.concat([Buffer.from(name), n, data]); };
  const format = Buffer.alloc(16);
  format.writeUInt32LE(1000, 8);
  assert.deepEqual(read('t.wav', Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), block('fmt ', format), block('data', Buffer.alloc(5000)), block('id3 ', id3)])), ['Żółć', 'One Two', 4, 5]);
  assert.deepEqual(read('cut off.flac', flac(5, 'Lost').subarray(0, 60)), ['cut off', '', 0, 0]);
  assert.deepEqual(read('empty.mp3', Buffer.alloc(0)), ['empty', '', 0, 0]);
});

test('syncing leaves replaced duplicates alone, also after they are removed in rekordbox', async (t) => {
  const { store, folder, at, sql, live } = withFolders(t);
  store.edit('mergeTracks', { groups: [{ keepId: '1', replaceIds: ['4'] }] });
  assert.deepEqual([folder('Inside').duplicates, folder('Inside').songs.map((s) => s.name)], [1, ['new.flac']]);
  await store.sync([at('Inside/new.flac')]);
  await store.apply();
  assert.equal(store.state().entries.some((e) => e.playlistId === '11' && e.contentId === '4'), false);
  assert.equal(live("select count(*) n from djmdContent where ID = '4'")[0]?.n, 1);
  sql((d) => d.exec("delete from djmdContent where ID = '4'; delete from djmdSongMyTag where ContentID = '4'"));
  store.refresh();
  assert.deepEqual([folder('Inside').duplicates, folder('Inside').songs, folder('Inside').added], [1, [], 0]);
  store.setMusicFolder(store.compareFolders().root!);
  assert.equal(folder('Inside').duplicates, 1);
});

test('a replaced duplicate that is back in a playlist shows up again, and can be replaced once more', (t) => {
  const { store, order } = withDuplicates(t);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }] });
  assert.equal(store.duplicates().copies.length, 0);
  store.edit('addTracks', { playlistId: '11', contentIds: ['1'] });
  const [group] = store.duplicates().copies;
  assert.deepEqual(group?.copies.map((c) => c.id), ['5', '1']);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }] });
  assert.equal(order('11').includes('1'), false);
  assert.equal(store.duplicates().copies.length, 0);
});

test('replacing and removing takes the track out of the library and its file out of the music folder', async (t) => {
  const { store, live, order, music, sql, inLibrary } = withDuplicates(t);
  sql((d) => d.exec(`
    insert into djmdCue (ID, ContentID, Kind, InMsec, Comment, created_at, updated_at) values ('q1', '1', 0, 40, '1.1Bars', '${T0}', '${T0}');
    insert into djmdSongHistory (ID, HistoryID, ContentID, TrackNo, created_at, updated_at) values ('h1', 'h', '1', 1, '${T0}', '${T0}');
    insert into djmdMixerParam (ID, ContentID, created_at, updated_at) values ('p1', '1', '${T0}', '${T0}'), ('p2', '5', '${T0}', '${T0}');
    insert into contentFile (ID, ContentID, created_at, updated_at) values ('f1', '1', '${T0}', '${T0}')`));
  store.refresh();
  store.setMusicFolder(music);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }], remove: true });
  assert.deepEqual(store.state().pending, ['Replace and remove a duplicate of "Song"']);
  assert.equal(store.state().tracks.some((x) => x.id === '1'), false);
  assert.equal(store.state().myTags.some((x) => x.name === 'Duplicate'), false);
  assert.equal(store.compareFolders().folders.find((f) => f.dir === 'a')?.added, 0); // its file isn't a new song
  assert.equal(fs.existsSync(path.join(music, 'a/one.mp3')), true); // nothing happens before applying
  const { id } = await store.apply();
  assert.equal(order('11'), '5234');
  assert.equal(order('12'), '53');
  assert.deepEqual(live('select ID i, Rating r from djmdContent where ID in (1, 5)'), [{ i: '5', r: 4 }]);
  assert.deepEqual(live('select ContentID c from djmdSongHistory'), [{ c: '5' }]);
  for (const table of ['djmdCue', 'contentFile', 'djmdSongPlaylist', 'djmdSongMyTag']) {
    assert.deepEqual(live(`select 1 from ${table} where ContentID = '1'`), [], table);
  }
  assert.deepEqual(live('select ID i from djmdMixerParam'), [{ i: 'p2' }]);
  const removed = path.join(path.dirname(music), '_Removed/a/one.mp3');
  assert.deepEqual([fs.existsSync(path.join(music, 'a/one.mp3')), fs.readFileSync(removed, 'utf8')], [false, '1']);
  assert.equal(fs.existsSync(path.join(music, 'b/one.flac')), true);
  assert.equal(store.state().filesLeft, 0);

  fs.writeFileSync(path.join(music, 'a/one.mp3'), 'another'); // a later download with that name is a new song
  assert.equal(store.compareFolders().folders.find((f) => f.dir === 'a')?.added, 1);
  fs.rmSync(path.join(music, 'a/one.mp3'));
  await store.restore(id); // the track is back, and so is its file
  assert.deepEqual(live("select FolderPath f from djmdContent where ID = '1'"), [{ f: inLibrary('a/one.mp3') }]);
  assert.deepEqual([fs.readFileSync(path.join(music, 'a/one.mp3'), 'utf8'), fs.existsSync(removed)], ['1', false]);
});

test('songs replaced earlier have their own list, to remove them', async (t) => {
  const { store, music } = withDuplicates(t);
  store.setMusicFolder(music);
  assert.deepEqual(store.duplicates().replaced, []);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }] });
  await store.apply();
  assert.deepEqual([store.duplicates().copies.length, store.duplicates().replaced.map((g) => g.copies.map((c) => c.id))], [0, [['5', '1']]]);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }], remove: true });
  assert.deepEqual(store.duplicates().replaced, []);
  await store.apply();
  assert.equal(fs.existsSync(path.join(music, 'a/one.mp3')), false);
});

test('a file stays when another track uses it, and nothing is removed when the kept file is gone', async (t) => {
  const { store, music, sql, inLibrary, live } = withDuplicates(t);
  store.setMusicFolder(music);
  fs.writeFileSync(path.join(music, 'a/three.mp3'), '3');
  sql((d) => {
    const set = d.prepare('update djmdContent set FolderPath = ? where ID = ?');
    set.run(inLibrary('a/one.mp3'), '4');
    set.run(inLibrary('a/three.mp3'), '3');
  });
  store.refresh();
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }], remove: true });
  await store.apply();
  assert.equal(fs.existsSync(path.join(music, 'a/one.mp3')), true);
  store.setMusicFolder(`${music}/b`);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['3'] }], remove: true });
  await store.apply();
  assert.equal(fs.existsSync(path.join(music, 'a/three.mp3')), true); // outside the music folder
  store.setMusicFolder(music);
  assert.equal(store.compareFolders().folders.find((f) => f.dir === 'a')?.duplicates, 1);
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['2'] }], remove: true });
  fs.rmSync(path.join(music, 'b/one.flac'));
  await assert.rejects(store.apply(), /was not touched.*can't be found, so its duplicate stays/);
  assert.equal(live("select 1 from djmdContent where ID = '2'").length, 1);
  assert.equal(fs.existsSync(path.join(music, 'a/two.mp3')), true);
});

test('a file that can\'t be moved is tried again later, and never taken for a new song', async (t) => {
  const { store, music } = withDuplicates(t);
  store.setMusicFolder(music);
  const blocked = path.join(path.dirname(music), '_Removed');
  fs.writeFileSync(blocked, ''); // a file where the folder should come
  store.edit('mergeTracks', { groups: [{ keepId: '5', replaceIds: ['1'] }], remove: true });
  await store.apply();
  const added = () => store.compareFolders().folders.find((f) => f.dir === 'a')?.added;
  assert.deepEqual([store.state().filesLeft, fs.existsSync(path.join(music, 'a/one.mp3')), added()], [1, true, 0]);
  fs.rmSync(blocked);
  store.refresh();
  assert.deepEqual([store.state().filesLeft, fs.existsSync(path.join(blocked, 'a/one.mp3')), added()], [0, true, 0]);
});

test('a moved song leaves only the playlist of the folder it was in', async (t) => {
  const { store, folder, at, order } = withFolders(t);
  const song = () => folder('Other').songs.find((s) => s.name === 'b.mp3')!;
  store.linkFolder('Loose', '12'); // "Top" goes with a folder too
  store.edit('addTracks', { playlistId: '12', contentIds: ['2'] });
  store.edit('addTracks', { playlistId: '14', contentIds: ['2'] }); // and it is in "New"
  assert.deepEqual([song().place, song().leaves.map((p) => p.name), song().stays], [true, ['Inside'], ['Top', 'New']]);
  assert.deepEqual(store.compareFolders().leaving, [{ id: '11', name: 'Inside', count: 1, kept: false }]);
  await store.sync([at('Other/b.mp3')]);
  assert.deepEqual([order('11'), order('12'), order('13'), order('14')], ['134', '2', '2', '52']);
  assert.deepEqual(store.compareFolders().leaving, []);
});

test('moved songs stay in a playlist that is kept, or that has no folder with music anymore', async (t) => {
  const { store, folder, at, order } = withFolders(t);
  const song = () => folder('Other').songs.find((s) => s.name === 'b.mp3')!;
  store.keepInPlaylist('11', true);
  assert.deepEqual([song().leaves, song().stays, store.compareFolders().leaving[0]?.kept], [[], ['Inside'], true]);
  store.keepInPlaylist('11', false);
  assert.deepEqual(song().leaves.map((p) => p.id), ['11']);
  for (const name of ['a.mp3', 'd.mp3', 'e.mp3', 'new.flac']) fs.renameSync(at(`Inside/${name}`), at(`Other/${name}`));
  store.linkFolder('Other', '13');
  assert.deepEqual([song().leaves, song().stays, song().was], [[], ['Inside'], 'Inside']);
  await store.sync(folder('Other').songs.filter((s) => s.kind === 'moved').map((s) => s.file));
  assert.equal(order('11'), '1234');
  assert.equal([...order('13')].sort().join(''), '1245');
});

test('songs are read in the parts that are asked for, and only when their track is in the library', async (t) => {
  const { store, music } = withMusic(t, { 'a.mp3': '0123456789', 'b.aiff': 'x' }, [['1', 'a.mp3', 10], ['2', 'gone.mp3', 1], ['3', 'b.aiff', 1]]);
  const ask = (id: string, range?: string, method = 'GET') => serveSong(store.fileOf(id), new Request('http://song', { method, headers: range ? { range } : {} }));
  assert.equal(store.fileOf('1'), `${music}/a.mp3`);

  const whole = await ask('1');
  assert.deepEqual([whole.status, whole.headers.get('content-type'), await whole.text()], [200, 'audio/mpeg', '0123456789']);
  const rest = await ask('1', 'bytes=4-');
  assert.deepEqual([rest.status, rest.headers.get('content-range'), await rest.text()], [206, 'bytes 4-9/10', '456789']);
  const part = await ask('1', 'bytes=2-4');
  assert.deepEqual([part.headers.get('content-length'), await part.text()], ['3', '234']);
  assert.equal(await (await ask('1', 'bytes=8-99')).text(), '89');
  assert.equal((await ask('1', 'bytes=10-')).status, 416);
  assert.equal(await (await ask('1', undefined, 'HEAD')).text(), '');

  assert.equal((await ask('2')).status, 404); // its file is gone
  assert.equal((await ask('3')).status, 415); // can't be played
  assert.equal((await ask('4')).status, 404); // no file
  assert.equal((await ask('nope')).status, 404);
});

/** The folders of withFolders(), and an inbox next to them. "Inside" and "Other" go with playlists. */
function withInbox(t: TestContext) {
  const s = withFolders(t);
  const inbox = `${s.music}/_Inbox`;
  fs.mkdirSync(`${inbox}/Album`, { recursive: true });
  fs.writeFileSync(`${inbox}/one.flac`, flac(180, 'One', ['ARTIST=Someone', 'BPM=126', 'INITIALKEY=8A']));
  fs.writeFileSync(`${inbox}/Album/two.flac`, flac(240, 'Two'));
  fs.writeFileSync(`${inbox}/Album/cover.jpg`, 'no song');
  s.store.setInbox(inbox.replaceAll('/', '\\'));
  const names = async () => (await s.store.inbox()).songs.map((x) => x.name).sort();
  return { ...s, inbox, names };
}

test('the inbox lists new songs, what they say about themselves and where they can go, and sync leaves them out', async (t) => {
  const { store, inbox, folder } = withInbox(t);
  const { songs, places, parents, connected } = await store.inbox();
  assert.equal(connected, true);
  const one = songs.find((s) => s.name === 'one.flac')!;
  assert.deepEqual([one.file, one.dir, one.title, one.bpm, one.key, one.length, one.contentId], [`${inbox}/one.flac`, '', 'One', 126, '8A', 180, null]);
  assert.deepEqual(songs.map((s) => s.dir).sort(), ['', 'Album']);
  assert.deepEqual(places.map((p) => [p.dir, p.playlistId]), [['Inside', '11'], ['Other', '13']]);
  assert.deepEqual(parents, [{ dir: '', home: '10' }]);
  assert.equal(store.compareFolders().folders.some((f) => f.dir.startsWith('_Inbox')), false);
  assert.ok(folder('Inside'));
  assert.equal(store.looseSong(`${inbox}/one.flac`), `${inbox}/one.flac`);
  assert.equal(store.looseSong(`${inbox}/../../a.mp3`), null);
});

test('the inbox can\'t be the music folder, or a folder that goes with a playlist', (t) => {
  const { store, music } = withFolders(t);
  assert.throws(() => store.setInbox(music), /Your music folder is in there/);
  assert.throws(() => store.setInbox(path.dirname(music)), /Your music folder is in there/);
  assert.throws(() => store.setInbox(`${music}/Inside`), /already goes with a playlist/);
  assert.throws(() => store.setInbox('C:\\'), /whole drive/);
});

test('the inbox warns about songs that are in the library or in the inbox already', async (t) => {
  const { store, inbox, sql } = withInbox(t);
  sql((d) => {
    d.prepare("insert into djmdArtist (ID, Name, created_at, updated_at) values ('a1', 'Someone', '', '')").run();
    d.prepare("update djmdContent set Title = 'One', ArtistID = 'a1', Length = 181 where ID = '1'").run();
    d.prepare("update djmdContent set Title = 'Two (Extended Mix)', ArtistID = 'a1', Length = 400 where ID = '4'").run();
  });
  fs.writeFileSync(`${inbox}/two again.flac`, flac(240, 'Two'));
  store.refresh();
  const { songs } = await store.inbox();
  const about = (name: string) => { const s = songs.find((x) => x.name === name)!; return [s.copies.map((c) => [c.name, c.playlists, c.listed]), s.versions.map((c) => c.name)]; };
  assert.deepEqual(about('one.flac'), [[['a.mp3', ['Inside'], false]], []]);
  assert.deepEqual(about('two.flac'), [[['two again.flac', [], true]], ['d.mp3']]);
});

test('a filed song waits in the inbox until changes are applied, and can be undone', async (t) => {
  const { store, inbox, names, at, order, live, inLibrary, music } = withInbox(t);
  store.fileSongs([`${inbox}/one.flac`], { playlistId: '13' });
  assert.deepEqual(store.state().pending, ['Move "One" to Other']);
  assert.deepEqual(await names(), ['two.flac']);
  const id = store.state().tracks.find((x) => x.title === 'One')!.id;
  assert.equal(store.fileOf(id), `${inbox}/one.flac`); // where it can be played
  assert.equal(store.missing().tracks.some((x) => x.id === id), false);
  assert.ok(fs.existsSync(`${inbox}/one.flac`) && !fs.existsSync(at('Other/one.flac')));

  store.undo();
  assert.deepEqual(await names(), ['one.flac', 'two.flac']);
  assert.equal(store.state().tracks.some((x) => x.title === 'One'), false);

  const before = fs.readFileSync(`${inbox}/one.flac`);
  store.fileSongs([`${inbox}/one.flac`, `${inbox}/Album/two.flac`], { playlistId: '13' });
  assert.deepEqual(store.state().pending, ['Move 2 songs to Other']);
  await store.apply();
  assert.deepEqual(fs.readFileSync(at('Other/one.flac')), before);
  assert.deepEqual([fs.existsSync(`${inbox}/one.flac`), fs.existsSync(at('Other/two.flac'))], [false, true]);
  const [song] = live(`select c.*, a.Name artist from djmdContent c join djmdArtist a on a.ID = c.ArtistID where c.Title = 'One'`);
  assert.deepEqual([song?.FolderPath, song?.FileNameL, song?.artist, song?.Length, song?.ContentLink], [inLibrary('Other/one.flac'), 'one.flac', 'Someone', 180, 14]);
  assert.equal(song?.rb_file_id, String(fs.statSync(path.join(music, 'Other/one.flac'), { bigint: true }).ino));
  assert.equal(store.fileOf(String(song?.ID)), at('Other/one.flac'));
  assert.ok(order('13').includes(String(song?.ID)));
  assert.deepEqual(store.compareFolders().folders.find((f) => f.dir === 'Other')!.songs.map((x) => x.name), ['b.mp3', 'c.mp3']); // as before
});

test('a new subgenre gets a folder and a playlist, and more songs can follow before it is made', async (t) => {
  const { store, inbox, at, find, order } = withInbox(t);
  store.fileSongs([`${inbox}/one.flac`], { parent: '', name: 'Fresh' });
  const { id, parentId } = find('Fresh')!;
  assert.equal(parentId, '10');
  assert.equal(fs.existsSync(at('Fresh')), false);
  store.fileSongs([`${inbox}/Album/two.flac`], { playlistId: id });
  assert.deepEqual(store.pending.map((p) => p.label), ['Make a new folder and move "One" to Fresh', 'Move "Two" to Fresh']);
  store.undo();
  store.undo();
  assert.equal(find('Fresh'), undefined);
  assert.equal((await store.inbox()).places.some((p) => p.dir === 'Fresh'), false);
  store.fileSongs([`${inbox}/one.flac`], { parent: '', name: 'Fresh' });
  await store.apply();
  assert.ok(fs.existsSync(at('Fresh/one.flac')));
  assert.equal(order(find('Fresh')!.id).length > 0, true);
  assert.deepEqual(store.compareFolders().folders.find((f) => f.dir === 'Fresh')!.songs, []);
  for (const name of ['', 'a/b', 'what?', 'dot.', 'CON', '_Removed']) {
    assert.throws(() => store.fileSongs([`${inbox}/Album/two.flac`], { parent: '', name }), /can't be the name/);
  }
  const taken = process.platform === 'linux' ? 'Inside' : 'inside'; // only Linux tells capitals apart in folder names
  assert.throws(() => store.fileSongs([`${inbox}/Album/two.flac`], { parent: '', name: taken }), /already is a folder/);
  assert.throws(() => store.fileSongs([`${inbox}/Album/two.flac`], { playlistId: '12' }), /No folder goes with/);
  assert.throws(() => store.fileSongs([at('Inside/a.mp3')], { playlistId: '13' }), /no longer in the list/);
});

test('filing never overwrites a file: it gets a number, or nothing is moved at all', async (t) => {
  const { store, inbox, at, live, names } = withInbox(t);
  fs.writeFileSync(at('Other/one.flac'), 'another song');
  fs.writeFileSync(`${inbox}/Album/one.flac`, flac(99, 'Third'));
  store.fileSongs([`${inbox}/one.flac`, `${inbox}/Album/one.flac`], { playlistId: '13' });
  await store.apply();
  assert.equal(fs.readFileSync(at('Other/one.flac'), 'utf8'), 'another song');
  assert.deepEqual(live("select FileNameL n from djmdContent where FileNameL like 'one%' order by 1").map((r) => r.n), ['one (2).flac', 'one (3).flac']);
  assert.ok(fs.existsSync(at('Other/one (2).flac')) && fs.existsSync(at('Other/one (3).flac')));

  // Another file takes the place after filing.
  store.fileSongs([`${inbox}/Album/two.flac`], { playlistId: '13' });
  fs.writeFileSync(at('Other/two.flac'), 'in the way');
  const before = live('select count(*) n from djmdContent');
  await assert.rejects(store.apply(), /was not touched.*There is another "two.flac"/);
  assert.equal(fs.readFileSync(at('Other/two.flac'), 'utf8'), 'in the way');
  assert.deepEqual(live('select count(*) n from djmdContent'), before);
  assert.match(store.refresh().join(), /There is another "two.flac"/); // so it can be filed again
  assert.deepEqual(await names(), ['two.flac']);
});

test('when the library can\'t be written, the files go back to the inbox', async (t) => {
  const { store, inbox, at, running, names } = withInbox(t);
  store.fileSongs([`${inbox}/one.flac`, `${inbox}/Album/two.flac`], { playlistId: '13' });
  const real = store.digest;
  let calls = 0;
  let moved = false;
  store.digest = (db) => {
    if (++calls !== 2) return real.call(store, db);
    moved = fs.existsSync(at('Other/one.flac')) && !fs.existsSync(`${inbox}/one.flac`);
    return 'mismatch';
  };
  await assert.rejects(store.apply(), /put back from the backup/);
  assert.equal(moved, true);
  store.digest = real;
  assert.ok(fs.existsSync(`${inbox}/one.flac`) && fs.existsSync(`${inbox}/Album/two.flac`));
  assert.ok(!fs.existsSync(at('Other/one.flac')) && !fs.existsSync(at('Other/two.flac')));

  running.push('rekordbox.exe');
  await assert.rejects(store.apply(), /Close rekordbox/);
  assert.ok(fs.existsSync(`${inbox}/one.flac`));
  running.pop();
  // The app stopped between moving a file and writing the library.
  fs.renameSync(`${inbox}/one.flac`, at('Other/one.flac'));
  assert.deepEqual(store.refresh(), []);
  await store.apply();
  assert.ok(fs.existsSync(at('Other/one.flac')) && fs.existsSync(at('Other/two.flac')));
  assert.deepEqual(await names(), []);
});

test('a song in the inbox that rekordbox has already keeps its track', async (t) => {
  const { store, inbox, at, live, inLibrary, sql, order } = withInbox(t);
  sql((d) => d.prepare("update djmdContent set FolderPath = ? where ID = '1'").run(inLibrary('_Inbox/one.flac')));
  store.refresh();
  assert.equal((await store.inbox()).songs.find((s) => s.name === 'one.flac')!.contentId, '1');
  store.fileSongs([`${inbox}/one.flac`], { playlistId: '13' });
  assert.equal(store.fileOf('1'), `${inbox}/one.flac`);
  await store.apply();
  assert.equal(live("select FolderPath p from djmdContent where ID = '1'")[0]?.p, inLibrary('Other/one.flac'));
  assert.ok(fs.existsSync(at('Other/one.flac')));
  assert.ok(order('13').includes('1') && order('11').includes('1'));
});

test('a filed song that is removed as a duplicate ends up in _Removed', async (t) => {
  const { store, inbox, music, at } = withInbox(t);
  store.fileSongs([`${inbox}/one.flac`], { playlistId: '13' });
  const id = store.state().tracks.find((x) => x.title === 'One')!.id;
  store.edit('mergeTracks', { groups: [{ keepId: '1', replaceIds: [id] }], remove: true });
  assert.equal((await store.inbox()).songs.some((s) => s.name === 'one.flac'), false);
  await store.apply();
  assert.equal(fs.existsSync(`${inbox}/one.flac`) || fs.existsSync(at('Other/one.flac')), false);
  assert.ok(fs.existsSync(path.join(path.dirname(music), '_Removed/Other/one.flac')));
});

test('a file goes to another drive by copying it, and stays when that fails', async (t) => {
  const { inbox, at } = withInbox(t);
  const before = fs.readFileSync(`${inbox}/one.flac`);
  await moveByCopy(`${inbox}/one.flac`, at('Other/one.flac'));
  assert.deepEqual([fs.readFileSync(at('Other/one.flac')), fs.existsSync(`${inbox}/one.flac`)], [before, false]);
  fs.writeFileSync(`${inbox}/one.flac`, 'other');
  await assert.rejects(moveByCopy(`${inbox}/one.flac`, at('Other/one.flac')), /another file/);
  assert.deepEqual([fs.readFileSync(at('Other/one.flac')), fs.readFileSync(`${inbox}/one.flac`, 'utf8')], [before, 'other']);
  assert.deepEqual(fs.readdirSync(at('Other')).filter((n) => n.endsWith('.rbm-tmp')), []);
});

test('a song removed from the inbox goes to _Removed when changes are applied, and the library stays as it is', async (t) => {
  const { store, inbox, music, names, live, inLibrary, sql } = withInbox(t);
  const removed = path.join(path.dirname(music), '_Removed/_Inbox');
  store.removeSongs([`${inbox}/Album/two.flac`]);
  assert.deepEqual(store.state().pending, ['Remove "two.flac" from the inbox']);
  assert.deepEqual(await names(), ['one.flac']);
  assert.ok(fs.existsSync(`${inbox}/Album/two.flac`));
  store.undo();
  assert.deepEqual(await names(), ['one.flac', 'two.flac']);

  fs.mkdirSync(path.join(removed, 'Album'), { recursive: true });
  fs.writeFileSync(path.join(removed, 'Album/two.flac'), 'removed before');
  const before = live("select int_1 n from agentRegistry union all select count(*) from djmdContent");
  store.removeSongs([`${inbox}/Album/two.flac`]);
  await store.apply();
  assert.equal(fs.existsSync(`${inbox}/Album/two.flac`), false);
  assert.equal(fs.readFileSync(path.join(removed, 'Album/two.flac'), 'utf8'), 'removed before');
  assert.ok(fs.existsSync(path.join(removed, 'Album/two (2).flac')));
  assert.deepEqual(live("select int_1 n from agentRegistry union all select count(*) from djmdContent"), before);

  sql((d) => d.prepare("update djmdContent set FolderPath = ? where ID = '1'").run(inLibrary('_Inbox/one.flac')));
  store.refresh();
  assert.throws(() => store.removeSongs([`${inbox}/one.flac`]), /is a track in rekordbox/);
  assert.throws(() => store.removeSongs([`${music}/Inside/d.mp3`]), /no longer in the list/);
});

test('leftover files are the music files no track uses, and they say if the song is in the library as another file', async (t) => {
  const { store, music, sql, at, inbox } = withInbox(t);
  const list = async () => (await store.leftovers()).songs.map((s) => [s.dir, s.name]).sort();
  const before = await list();
  const known = new Set(store.compareFolders().folders.filter((f) => f.added).map((f) => f.dir));
  assert.ok(before.every(([dir]) => known.has(dir!)));

  sql((d) => {
    d.prepare("insert into djmdArtist (ID, Name, created_at, updated_at) values ('a1', 'Someone', '', '')").run();
    d.prepare("update djmdContent set Title = 'One', ArtistID = 'a1', Length = 181 where ID = '1'").run();
  });
  store.refresh();
  fs.mkdirSync(at('Old/Deep'), { recursive: true });
  fs.writeFileSync(at('Old/Deep/mine.flac'), flac(180, 'One', ['ARTIST=Someone']));
  fs.writeFileSync(at('Old/cover.jpg'), 'no song');
  assert.deepEqual(await list(), [...before, ['Old/Deep', 'mine.flac']].sort());
  const song = async () => (await store.leftovers()).songs.find((s) => s.name === 'mine.flac')!;
  assert.deepEqual((await song()).copies.map((c) => [c.name, c.playlists, c.listed, c.fileMissing]), [['a.mp3', ['Inside'], false, false]]);
  fs.renameSync(at('Inside/a.mp3'), path.join(path.dirname(music), 'elsewhere.mp3'));
  assert.equal((await song()).copies[0]!.fileMissing, true);

  assert.equal(store.looseSong(at('Old/Deep/mine.flac')), at('Old/Deep/mine.flac')); // can be played
  assert.equal(store.looseSong(`${music}/../elsewhere.mp3`), null);
  assert.equal(store.looseSong(`${inbox}/one.flac`), `${inbox}/one.flac`);
  assert.equal(store.state().pending.length, 0);
});

test('a file is no longer left over once it is added, or is about to move to _Removed', async (t) => {
  const { store, at, find } = withInbox(t);
  const isLeft = async (name: string) => (await store.leftovers()).songs.some((s) => s.name === name);
  fs.writeFileSync(at('Inside/fresh.flac'), flac(100, 'Fresh'));
  assert.ok(find('Inside'));
  assert.equal(await isLeft('fresh.flac'), true);
  await store.sync([at('Inside/fresh.flac')]);
  assert.equal(await isLeft('fresh.flac'), false);
  store.undo();
  assert.equal(await isLeft('fresh.flac'), true);

  assert.equal(await isLeft('d.mp3'), false);
  store.edit('mergeTracks', { groups: [{ keepId: '1', replaceIds: ['4'] }], remove: true });
  assert.equal(await isLeft('d.mp3'), false);
});

function withLeftovers(t: TestContext) {
  const s = withInbox(t);
  fs.mkdirSync(s.at('Old/Deep'), { recursive: true });
  fs.writeFileSync(s.at('Old/Deep/mine.flac'), flac(180, 'Mine', ['ARTIST=Someone']));
  fs.writeFileSync(s.at('Old/spare.flac'), flac(181, 'Spare'));
  const left = async () => (await s.store.leftovers()).songs.map((x) => x.name).filter((n) => ['mine.flac', 'spare.flac'].includes(n)).sort();
  /** What sync would do with these files. */
  const synced = () => s.store.compareFolders().folders.filter((f) => f.dir.startsWith('Old')).reduce((n, f) => n + f.added + f.songs.length, 0);
  return { ...s, left, synced };
}

test('leftover files can be filed like the inbox, and only move when changes are applied', async (t) => {
  const { store, at, left, synced, order, live, inLibrary } = withLeftovers(t);
  assert.deepEqual((await store.leftovers()).places.map((p) => p.dir), ['Inside', 'Other']);
  assert.equal(synced(), 2);
  store.fileSongs([at('Old/Deep/mine.flac')], { playlistId: '13' });
  assert.deepEqual(store.state().pending, ['Move "Mine" to Other']);
  assert.deepEqual(await left(), ['spare.flac']);
  assert.equal(synced(), 1); // the one that was filed is on its way out of there
  assert.ok(fs.existsSync(at('Old/Deep/mine.flac')) && !fs.existsSync(at('Other/mine.flac')));
  store.undo();
  assert.deepEqual(await left(), ['mine.flac', 'spare.flac']);

  store.fileSongs([at('Old/Deep/mine.flac')], { playlistId: '13' });
  await store.apply();
  assert.ok(!fs.existsSync(at('Old/Deep/mine.flac')) && fs.existsSync(at('Other/mine.flac')));
  const [song] = live("select ID, FolderPath from djmdContent where Title = 'Mine'");
  assert.equal(song?.FolderPath, inLibrary('Other/mine.flac'));
  assert.ok(order('13').includes(String(song?.ID)));
  assert.deepEqual(await left(), ['spare.flac']);
});

test('a leftover file that is in the right folder already stays there when it is filed', async (t) => {
  const { store, at, live, inLibrary, order } = withLeftovers(t);
  const before = fs.readFileSync(at('Inside/new.flac'));
  store.fileSongs([at('Inside/new.flac'), at('Old/spare.flac')], { playlistId: '11' });
  assert.equal((await store.leftovers()).songs.some((s) => s.name === 'new.flac'), false);
  await store.apply();
  assert.deepEqual(fs.readFileSync(at('Inside/new.flac')), before);
  assert.deepEqual(fs.readdirSync(at('Inside')).filter((n) => /new|spare/.test(n)).sort(), ['new.flac', 'spare.flac']);
  const [song] = live("select ID, FolderPath from djmdContent where Title = 'Fresh'");
  assert.equal(song?.FolderPath, inLibrary('Inside/new.flac'));
  assert.ok(order('11').includes(String(song?.ID)));

  fs.writeFileSync(at('Inside/late.flac'), flac(90, 'Late'));
  store.fileSongs([at('Inside/late.flac')], { playlistId: '11' });
  fs.rmSync(at('Inside/late.flac'));
  await assert.rejects(store.apply(), /no longer in/);
  assert.deepEqual(live("select ID from djmdContent where Title = 'Late'"), []);
});

test('leftover files that are removed go to the same place in _Removed, and sync does not see them as new', async (t) => {
  const { store, music, at, left, synced, live } = withLeftovers(t);
  const before = live('select count(*) n from djmdContent');
  store.removeSongs([at('Old/Deep/mine.flac'), at('Old/spare.flac')]);
  assert.deepEqual(store.state().pending, ['Remove 2 songs from your music folder']);
  assert.deepEqual(await left(), []);
  assert.equal(synced(), 0);
  store.undo();
  assert.equal(synced(), 2);

  store.removeSongs([at('Old/Deep/mine.flac')]);
  await store.apply();
  assert.ok(!fs.existsSync(at('Old/Deep/mine.flac')) && fs.existsSync(path.join(path.dirname(music), '_Removed/Old/Deep/mine.flac')));
  assert.deepEqual(live('select count(*) n from djmdContent'), before);
  assert.throws(() => store.removeSongs([at('Inside/a.mp3')]), /no longer in the list/);
  assert.throws(() => store.removeSongs([`${music}/../a.mp3`]), /no longer in the list/);
});
