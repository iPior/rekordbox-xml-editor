import assert from 'node:assert/strict';
import test from 'node:test';
import type { Library, Track } from '../src/shared/library.ts';
import { fitSelection, NOTHING, pickAll, pickRow } from '../src/shared/selection.ts';
import { canReorder, findDuplicates, indexTracks, listRows, NO_FILTERS, type Filters, type Sort, type View } from '../src/shared/tracks.ts';

const track = (id: string, t: Partial<Track> = {}): Track => ({
  id, title: null, artist: null, album: null, genre: null, key: null, bpm: null, length: null, rating: 0,
  color: '0', comment: null, added: null, plays: 0, spotify: 0, ...t,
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

test('duplicates need the same title and artist and nearly the same length', () => {
  const t = (id: string, title: string | null, length: number) => track(id, { title, artist: 'X', length });
  const found = findDuplicates([
    t('1', 'Song (Extended)', 300), t('2', 'song extended', 303), t('3', 'Song Extended!', 306), // each within 3 seconds of the last
    t('4', 'Song Extended', 200), t('5', 'Other', 300), t('6', null, 300), t('7', null, 300),
  ]);
  assert.deepEqual(found.map((x) => x.id), ['1', '2', '3']);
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
