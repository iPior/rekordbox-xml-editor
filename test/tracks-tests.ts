import assert from 'node:assert/strict';
import test from 'node:test';
import type { Library, Track } from '../src/shared/library.ts';
import { fitSelection, NOTHING, pickAll, pickRow, selectAfter } from '../src/shared/selection.ts';
import { isOwned, warningOf } from '../src/shared/file-songs.ts';
import { numberKeys } from '../src/shared/inbox.ts';
import { loudness } from '../src/shared/loudness.ts';
import { columnsOf, DEFAULTS, moveColumn, parseSettings, toggleColumn } from '../src/shared/settings.ts';
import { canReorder, findPlaylists, indexTracks, listRows, NO_FILTERS, pathOf, type Filters, type Sort, type View } from '../src/shared/tracks.ts';

const track = (id: string, t: Partial<Track> = {}): Track => ({
  id, title: null, artist: null, album: null, genre: null, key: null, bpm: null, length: null, rating: 0,
  color: '0', comment: null, added: null, plays: 0, spotify: 0, folder: null, format: null, cover: null, ...t,
});

const lib: Library = {
  tracks: [
    track('a', { title: 'Track 10', artist: 'Émile', bpm: 128, key: '8A', rating: 3 }),
    track('b', { title: 'track 2', artist: 'emile', bpm: 120.5, key: '9A', rating: 5 }),
    track('c', { spotify: 1 }),
    track('d', { title: 'Zebra', genre: 'House', comment: 'warm up' }),
  ],
  playlists: [{ id: 'p', name: 'P', parentId: 'root', attribute: 0, seq: 1 }],
  entries: ['d', 'a', 'gone', 'b'].map((contentId, i) => ({ id: `e${i + 1}`, playlistId: 'p', contentId, trackNo: i + 1 })),
  genres: ['House'],
  colors: [],
  myTags: [{ id: '1', name: 'Mood', parentId: 'root', attribute: 1 }, { id: '2', name: 'Dark', parentId: '1', attribute: 0 }],
  trackTags: [{ contentId: 'a', tagId: '2' }],
};
const index = indexTracks(lib);
const all: View = { kind: 'all' };
const byTitle: Sort = { key: 'title', dir: 1 };
const ids = (view: View, filters: Partial<Filters> = {}, sort = byTitle) =>
  listRows(lib, index, view, { ...NO_FILTERS, ...filters }, sort).map((r) => r.t.id).join('');

test('sorting treats numbers in names as numbers and keeps blanks last both ways', () => {
  assert.equal(ids(all), 'badc');
  assert.equal(ids(all, {}, { key: 'title', dir: -1 }), 'dabc');
  assert.equal(ids(all, {}, { key: 'bpm', dir: -1 }), 'abcd');
});

test('names that differ only in capitals or accents keep their order', () => {
  assert.equal(ids(all, {}, { key: 'artist', dir: 1 }), 'abcd');
  assert.equal(ids(all, {}, { key: 'artist', dir: -1 }), 'abcd');
});

test('a playlist shows its own order and skips tracks that are gone', () => {
  const rows = listRows(lib, index, { kind: 'playlist', id: 'p' }, NO_FILTERS, { key: 'no', dir: 1 });
  assert.deepEqual(rows.map((r) => [r.key, r.no, r.t.id]), [['e1', 1, 'd'], ['e2', 2, 'a'], ['e4', 4, 'b']]);
  assert.equal(ids({ kind: 'loose' }), 'c');
});

test('every search word has to match, in any field', () => {
  assert.equal(ids(all, { search: ' TRACK dark ' }), 'a');
  assert.equal(ids(all, { search: 'house warm' }), 'd');
  assert.equal(ids(all, { search: 'spotify' }), 'c');
  assert.equal(ids(all, { search: 'track zebra' }), '');
});

test('BPM, key and rating narrow the list', () => {
  assert.equal(ids(all, { bpmMin: '121' }), 'a');
  assert.equal(ids(all, { bpmMin: '120', bpmMax: '121' }), 'b');
  assert.equal(ids(all, { bpmMax: '121' }), 'bdc'); // tracks without a BPM count as 0
  assert.equal(ids(all, { key: '8A' }), 'a');
  assert.equal(ids(all, { rating: 4 }), 'b');
});

test('tracks can only be reordered in the full playlist order', () => {
  const view: View = { kind: 'playlist', id: 'p' };
  assert.equal(canReorder(view, { key: 'no', dir: 1 }, NO_FILTERS), true);
  assert.equal(canReorder(view, { key: 'no', dir: -1 }, NO_FILTERS), false);
  assert.equal(canReorder(view, byTitle, NO_FILTERS), false);
  assert.equal(canReorder(view, { key: 'no', dir: 1 }, { ...NO_FILTERS, search: 'x' }), false);
  assert.equal(canReorder(all, { key: 'no', dir: 1 }, NO_FILTERS), false);
});

test('clicks, Ctrl and Shift select like a normal list', () => {
  const rows = [...'abcde'].map((key) => ({ key }));
  const keys = (s: typeof NOTHING) => [...s.keys].join('');
  const one = pickRow(NOTHING, rows, 1, {});
  assert.equal(keys(one), 'b');
  const range = pickRow(one, rows, 3, { shiftKey: true });
  assert.equal(keys(range), 'bcd');
  assert.equal(keys(pickRow(range, rows, 0, { shiftKey: true })), 'ab'); // still from b
  const without = pickRow(range, rows, 2, { ctrlKey: true });
  assert.equal(keys(without), 'bd');
  assert.equal(keys(pickAll(without, rows)), 'abcde');
});

test('a selection keeps only what is still in the list', () => {
  const rows = [...'abc'].map((key) => ({ key }));
  const s = { keys: new Set(['a', 'x']), anchor: 9, cursor: 9 };
  assert.deepEqual(fitSelection(s, rows), { keys: new Set(['a']), anchor: 2, cursor: 2 });
  const fits = pickRow(NOTHING, rows, 2, {});
  assert.equal(fitSelection(fits, rows), fits);
  assert.deepEqual(fitSelection(s, []), { keys: new Set(), anchor: 0, cursor: 0 });
});

const nested: Library = {
  ...lib,
  playlists: [
    { id: 'f', name: 'House', parentId: 'root', attribute: 1, seq: 1 },
    { id: 'g', name: 'More', parentId: 'f', attribute: 1, seq: 2 },
    { id: 'p', name: 'Tech House', parentId: 'f', attribute: 0, seq: 1 },
    { id: 'q', name: 'Hard Techno', parentId: 'g', attribute: 0, seq: 1 },
    { id: 'r', name: 'Techno', parentId: 'root', attribute: 0, seq: 2 },
    { id: 's', name: 'Smart Tech', parentId: 'root', attribute: 4, seq: 3 },
  ],
  entries: [['p', 'a'], ['q', 'a'], ['q', 'b'], ['r', 'd']].map(([playlistId, contentId], i) => ({ id: `n${i}`, playlistId: playlistId!, contentId: contentId!, trackNo: 1 })),
};

test('a folder shows the tracks of everything inside it, each once', () => {
  const show = (view: View) => listRows(nested, indexTracks(nested), view, NO_FILTERS, byTitle).map((r) => r.t.id).join('');
  assert.equal(show({ kind: 'folder', id: 'f' }), 'ba');
  assert.equal(show({ kind: 'folder', id: 'g' }), 'ba');
  assert.equal(show({ kind: 'loose' }), 'c');
  assert.deepEqual(pathOf(nested, { kind: 'playlist', id: 'q' }).map((p) => p.name), ['All tracks', 'House', 'More', 'Hard Techno']);
  assert.deepEqual(pathOf(nested, { kind: 'loose' }).map((p) => p.name), ['All tracks', 'Not in any playlist']);
});

test('finding a playlist to move to', () => {
  assert.deepEqual(findPlaylists(nested, ' tech').map((p) => [p.name, p.parent]), [['Tech House', 'House'], ['Techno', ''], ['Hard Techno', 'More']]);
  assert.deepEqual(findPlaylists(nested, 'house').map((p) => p.id), ['p']); // not the folder
  assert.deepEqual(findPlaylists(nested, ' '), []);
});

test('saved settings survive columns and views that no longer exist', () => {
  assert.deepEqual(parseSettings(null), DEFAULTS);
  assert.deepEqual(parseSettings('{oops'), DEFAULTS);
  assert.deepEqual(parseSettings('[]'), DEFAULTS);
  const s = parseSettings(JSON.stringify({ white: true, view: 'gone', order: ['key', 'gone', 'key', 'bpm'], list: ['gone', 'bpm', 'key'], compact: [], skip: 30, startAt: -5 }));
  assert.equal(s.skip, 30);
  assert.equal(s.startAt, DEFAULTS.startAt);
  assert.equal(s.white, true);
  assert.equal(s.view, DEFAULTS.view);
  assert.equal(new Set(s.order).size, DEFAULTS.order.length);
  assert.deepEqual(columnsOf(s, 'list'), ['key', 'bpm']);
  assert.deepEqual(columnsOf(s, 'compact'), []);
  assert.deepEqual(parseSettings(JSON.stringify(s)), s);
});

test('a waveform is as high as each part of the song is loud', () => {
  assert.deepEqual(loudness(Float32Array.of(0, 0, 0.5, -0.5, 0.25, 0.25), 3), [0, 1, 0.5]);
  assert.deepEqual(loudness(new Float32Array(4), 2), [0, 0]); // silence
  assert.equal(loudness(Float32Array.of(1, 1), 8).length, 8); // shorter than the waveform
});

test('after taking rows out, the next one is selected', () => {
  const rows = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
  const after = (...gone: string[]) => { const { selection, row } = selectAfter(rows, new Set(gone)); return [row?.key, selection.cursor]; };
  assert.deepEqual(after('b'), ['c', 1]);
  assert.deepEqual(after('a', 'c'), ['b', 0]);
  assert.deepEqual(after('c', 'd'), ['b', 1]); // nothing after it
  assert.deepEqual(after('a', 'b', 'c', 'd'), [undefined, 0]);
});

test('number keys go to the most used folders, and stay the same while sorting', () => {
  const places = [['x', 5], ['y', 90], ['z', 20]].map(([playlistId, files]) => ({ dir: String(playlistId), playlistId: String(playlistId), files: Number(files) }));
  assert.deepEqual(numberKeys(places, [], {}), ['y', 'z', 'x']);
  assert.deepEqual(numberKeys(places, [], { x: 3 }), ['x', 'y', 'z']);
  assert.deepEqual(numberKeys(places, ['z', 'gone', 'y'], { x: 3 }), ['z', 'y', 'x']);
  assert.equal(numberKeys(Array.from({ length: 20 }, (_, i) => ({ dir: '', playlistId: `${i}`, files: 0 })), [], {}).length, 9);
});

test('the inbox says whether a song is there already', () => {
  const match = (listed: boolean, playlists: string[] = [], fileMissing = false) => ({ id: '1', name: 'a.mp3', format: 'MP3', length: 1, listed, fileMissing, playlists });
  const song = { file: 'x', name: 'x', dir: '', contentId: null, format: 'MP3', title: '', artist: '', album: '', genre: '', comment: '', bpm: 0, key: '', length: 0, copies: [], versions: [] };
  assert.equal(warningOf(song), '');
  assert.equal(warningOf({ ...song, copies: [match(true), match(false, ['House', 'Groovy', 'Gig'])] }), 'Yes, in House, Groovy and 1 more');
  assert.equal(warningOf({ ...song, copies: [match(false)] }), 'Yes, in no playlist');
  assert.equal(warningOf({ ...song, copies: [match(false, ['House'], true)] }), 'Yes, in House, but its file is missing');
  assert.deepEqual([[match(false)], [match(true)], [match(false, [], true)]].map((copies) => isOwned({ ...song, copies })), [true, false, false]);
  assert.equal(warningOf({ ...song, copies: [match(true)], versions: [match(false)] }), 'No, but more than once here');
  assert.equal(warningOf({ ...song, versions: [match(false)] }), 'Another version');
});

test('choosing columns and their order', () => {
  const s = toggleColumn(toggleColumn(DEFAULTS, 'list', 'artist'), 'list', 'format');
  assert.deepEqual(columnsOf(s, 'list'), ['bpm', 'key', 'length', 'rating', 'folder', 'format']);
  assert.deepEqual(columnsOf(moveColumn(s, 'key', -1), 'list').slice(0, 2), ['key', 'bpm']);
  assert.equal(moveColumn(s, 'artist', -1), s); // already first
});
