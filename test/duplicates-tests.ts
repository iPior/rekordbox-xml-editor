import assert from 'node:assert/strict';
import test from 'node:test';
import { choose, compareCopies, findCopies, findVersions, losesCues, mergeOf, suggest, type Song } from '../src/shared/duplicates.ts';
import type { Copy, DuplicateGroup } from '../src/shared/library.ts';

let n = 0;
const song = (artist: string | null, title: string | null, length: number | null = 300, file = `${++n}.mp3`): Song =>
  ({ id: `${title ?? file}`, artist, title, length, path: `F:/Music/${file}` });
const grouped = (find: (songs: Song[]) => Song[][], songs: Song[]) => {
  const named = songs.map((s, i) => ({ ...s, id: String(i + 1) }));
  return find(named).map((g) => g.map((s) => s.id).sort().join('')).sort();
};
const copies = (...songs: Song[]) => grouped(findCopies, songs);
const versions = (...songs: Song[]) => grouped(findVersions, songs);

test('copies have the same name, however it is written, and nearly the same length', () => {
  assert.deepEqual(copies(
    song('X', 'Song (Extended)', 300), song('x', 'song extended', 303), song('X', 'Song Extended!', 306), // each within 3 seconds of the last
    song('X', 'Song Extended', 200), song('X', 'Other'), song(null, null), song('Y', 'Song (Extended)'),
  ), ['123']);
  assert.deepEqual(copies(song('Beyoncé', 'Halo'), song('Beyonce', 'Halo (Original Mix)'), song('Beyoncé', 'Halo - Original Mix')), ['123']);
  assert.deepEqual(copies(song('A feat. B', 'Song'), song('A', 'Song (feat. B)'), song('A', 'Song ft. B')), ['123']);
  assert.deepEqual(copies(song('A', 'Song'), song('A', 'Song (1)'), song('A', 'Song - Copy'), song('A', 'Song [Free Download]')), ['1234']);
});

test('numbers that belong to the name are not taken off', () => {
  assert.deepEqual(copies(song('A', 'Part 1'), song('A', 'Part 2'), song('A', 'Song (2020)'), song('A', 'Song (2021)')), []);
  assert.deepEqual(copies(song(null, null, 300, '99 Problems.wav'), song(null, null, 300, 'Problems.wav')), []);
});

test('songs without tags are matched by file name', () => {
  assert.deepEqual(copies(
    song('A', 'Song (Extended Mix)', 300, 'x.mp3'),
    song(null, 'A - Song (Extended Mix)', 301, 'A - Song (Extended Mix).wav'),
    song(null, null, 300, '03 - A - Song (Extended Mix) (1).wav'),
  ), ['123']);
  assert.deepEqual(copies(song('A', 'Song', 300, 'one/Song.mp3'), song('B', 'Song', 300, 'two/Song.mp3')), []);
});

test('a title without an artist matches only when it is clear whose song it is', () => {
  assert.deepEqual(copies(song('A', 'Song'), song(null, 'Song')), ['12']);
  assert.deepEqual(copies(song('A', 'Song'), song('B', 'Song'), song(null, 'Song')), []);
});

test('a file name does not make copies of songs with different titles', () => {
  const remix = [song('David Guetta Bebe Rexha', "I'm Good (Blue)", 175, "David Guetta - I'm Good (Blue).flac"),
    song('David Guetta', "I'm Good (Blue) (Reaper Remix)", 173, "David Guetta - I-'m Good (Blue).flac")];
  const vip = [song('Selecta J-Man', 'Couple Guinness', 270, 'Selecta J-Man - Couple Guinness.flac'),
    song('Selecta J-Man', 'Couple Guinness VIP', 270, 'Selecta J-Man - Couple Guinness(1).flac')];
  assert.deepEqual([copies(...remix), copies(...vip)], [[], []]);
  assert.deepEqual([versions(...remix), versions(...vip)], [['12'], ['12']]);
  assert.deepEqual(copies(song('Sota', 'Sota - G6 Dub', 149, 'Sota - G6 Dub.mp3'), song(null, 'Sota - G6 Dub', 148, 'Sota - G6 Dub.wav'),
    song('Sota', 'G6 Dub', 148, 'one/Sota - G6 Dub.mp3')), ['123']);
  assert.deepEqual(copies(song(null, '03 - A - Song', 300, '03 - A - Song.wav'), song(null, '07 - A - Song', 300, '07 - A - Song.wav')), ['12']);
});

test('artists can be in any order, or partly left out', () => {
  assert.deepEqual(copies(song('CNCO/Little Mix', 'Reggaetón Lento (Remix)', 188), song('Little Mix CNCO', 'Reggaetón Lento (Remix)', 188)), ['12']);
  assert.deepEqual(copies(song('Daddy Yankee Nicky Jam', 'Muévelo', 194), song('Nicky Jam/Daddy Yankee', 'Muévelo', 194)), ['12']);
  assert.deepEqual(copies(song('Matrix & Futurebound Glacier Baby', 'Weightless', 217),
    song('Matrix & Futurebound/Matrix/Futurebound/Glacier Baby', 'Weightless', 217)), ['12']);
  const guests = '(feat. Liam Bailey, BackRoad Gee, Scrufizzer & Shakes)';
  assert.deepEqual(copies(song('Disrupta Rudimental Liam Bailey BackRoad Gee Scrufizzer Shakes', `Gone For The Night ${guests} (Herbz Remix)`, 222),
    song('Disrupta/Rudimental/BackRoad Gee/Scrufizzer/Shakes/Herbz/Liam Bailey', `Gone For The Night ${guests} - Herbz Remix`, 222)), ['12']);
  // The same title and length, but nobody in common, or only some of the names.
  assert.deepEqual(copies(song('Bensley Voicians', 'Letting Go', 171), song('Lexurus Itro Eviya', 'Letting Go', 171)), []);
  assert.deepEqual(copies(song('A B', 'Song'), song('A C', 'Song'), song('The', 'Song')), []);
});

test('the same file twice is a copy, whatever it is called', () => {
  assert.deepEqual(copies(song('A', 'Song', 300, 'same.mp3'), song('B', 'Renamed', 0, 'same.mp3')), ['12']);
});

test('versions share a name without the part that says which version', () => {
  assert.deepEqual(versions(
    song('A', 'Song', 200), song('A', 'Song (Extended Mix)', 360), song('A', 'Song - Radio Edit', 180), song('A', 'Song [B Remix]', 340),
    song('A', 'Song Extended Mix', 361), song('B', 'Song'), song('A', 'Songs'),
  ), ['12345']);
  assert.deepEqual(versions(song('A', 'Song', 200), song('A', 'Song', 360)), ['12']);
  assert.deepEqual(versions(song('A', '(Intro)'), song('A', '(Outro)')), []);
  // The dash before the title is not the one before a version.
  assert.deepEqual(versions(song(null, null, 300, 'A - One Remix.wav'), song(null, null, 300, 'A - Two Remix.wav')), []);
});

const copy = (id: string, c: Partial<Copy> = {}): Copy => ({
  id, title: 'Song', artist: 'A', file: `F:/${id}.mp3`, fileMissing: false, format: 'MP3', lossless: false, bitrate: 320, length: 300,
  cues: [], rating: 0, tags: [], added: '2026-01-01', playlists: [], synced: false, ...c,
});
const group = (...copies: Copy[]): DuplicateGroup => ({ key: copies.map((c) => c.id).join(' '), copies: copies.sort(compareCopies) });

test('the one to keep has its file, then cues, then the better sound', () => {
  const best = (...c: Copy[]) => group(...c).copies.map((x) => x.id).join('');
  assert.equal(best(copy('a', { bitrate: 192 }), copy('b'), copy('c', { lossless: true, bitrate: 900 }), copy('d', { cues: ['0@1'], bitrate: 128 }),
    copy('e', { cues: ['0@1'], lossless: true, fileMissing: true })), 'dcbae');
  assert.equal(best(copy('a', { lossless: true, bitrate: 1411 }), copy('b', { lossless: true, bitrate: 900, playlists: ['P'] })), 'ba');
});

test('copies start with the suggestion, unless cue points would be lost', () => {
  const simple = group(copy('a'), copy('b', { cues: ['1@5'] }));
  assert.deepEqual(suggest(simple, 'copies'), { a: 'replace', b: 'keep' });
  assert.deepEqual(suggest(simple, 'versions'), { a: 'leave', b: 'leave' });
  assert.deepEqual(suggest(group(copy('a', { cues: ['1@5'] }), copy('b', { cues: ['1@5'] })), 'copies'), { a: 'keep', b: 'replace' });
  assert.deepEqual(suggest(group(copy('a', { synced: true }), copy('b')), 'copies'), { a: 'leave', b: 'leave' });
  const both = group(copy('a', { cues: ['1@5'] }), copy('b', { cues: ['1@9'] }));
  assert.deepEqual(suggest(both, 'copies'), { a: 'leave', b: 'leave' });
  assert.deepEqual(losesCues(both, { a: 'keep', b: 'replace' }).map((c) => c.id), ['b']);
});

test('there is always exactly one to keep when something is replaced', () => {
  const three = group(copy('a'), copy('b'), copy('c'));
  const none = suggest(three, 'versions');
  const b = choose(three, none, 'b', 'replace');
  assert.deepEqual(b, { a: 'keep', b: 'replace', c: 'leave' });
  assert.deepEqual(choose(three, b, 'c', 'keep'), { a: 'replace', b: 'replace', c: 'keep' });
  assert.deepEqual(mergeOf(three, b), { keepId: 'a', replaceIds: ['b'] });
  assert.equal(mergeOf(three, choose(three, none, 'a', 'keep')), null);
  assert.equal(mergeOf(three, choose(three, b, 'a', 'leave')), null);

  const two = group(copy('a'), copy('b'));
  assert.deepEqual(choose(two, suggest(two, 'versions'), 'b', 'keep'), { a: 'replace', b: 'keep' });
  const lost = group(copy('a', { fileMissing: true }), copy('b'));
  assert.deepEqual(choose(lost, { a: 'leave', b: 'leave' }, 'b', 'replace'), { a: 'leave', b: 'leave' }); // the other file is gone
});
