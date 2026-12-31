// Which tracks are copies of the same song, which are other versions of it, and what to do with them.

import type { Copy, DuplicateGroup } from './library.ts';

/** What finding duplicates needs to know about a track. */
export interface Song {
  id: string;
  title: string | null;
  artist: string | null;
  path: string;
  length: number | null;
}

/* ---- comparing names ---- */

const letters = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** "Song (1)", "Song - Copy" and "Song_1" are what browsers and Explorer make of a second "Song". */
const withoutCopyMark = (s: string) => s.replace(/(\s*\(\d{1,2}\)|\s+-\s+copy(\s*\(\d+\))?|_\d)$/i, '');
const withoutTrackNumber = (s: string) => s.replace(/^(\d{1,3}\s*[-._)]\s*|0\d\s+)(?=\D)/, '');
const withoutGuests = (s: string) => s.replace(/\b(feat|ft|featuring)\b\.?[^()[\]]*?(?=\s-\s|[()[\]]|$)/gi, '');

/** A plain "Song" is the original mix, so that isn't part of the name. A free download isn't another version. */
const tidy = (s: string) => withoutGuests(withoutCopyMark(s.trim()))
  .replace(/[([]\s*(original(\s+(mix|version))?|free\s+(download|dl))\s*[)\]]/gi, '')
  .replace(/\s+(-\s+)?original\s+(mix|version)\s*$/i, '')
  .trim();

/** The name without anything that says which version it is. `artistFirst`: it starts with "Artist - ". */
function withoutVersion(s: string, artistFirst: boolean): string {
  let out = s.replace(/\([^()]*\)|\[[^[\]]*\]/g, '').trim();
  const parts = out.split(/\s+-\s+/);
  if (parts.length > (artistFirst ? 2 : 1) && /\b(mix|remix|edit|version|dub|rework|bootleg|vip)$/i.test(parts.at(-1)!)) {
    out = parts.slice(0, -1).join(' - ');
  }
  out = out.replace(/\s+(extended|(extended|radio|club)\s+(mix|edit|version))$/i, '');
  return letters(out) ? out : s; // the whole name was in brackets
}

const stemOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');

/** A track goes by its artist and title, and by its file name. WAV files often have only the last one. */
function names(song: Song, clean: (s: string, artistFirst: boolean) => string): string[] {
  const title = letters(clean(tidy(song.title ?? ''), !song.artist));
  const artist = letters(withoutGuests(song.artist ?? ''));
  const stem = letters(clean(tidy(withoutTrackNumber(stemOf(song.path))), true));
  const out = new Set<string>();
  if (title) out.add(artist + title);
  if (stem && !(artist && stem === title)) out.add(stem); // without the artist it could be anyone's song
  return [...out];
}

const titleOf = (s: Song) => letters(tidy(s.title ?? ''));

/** File names can match when the titles don't: "Song.mp3" and "Song(1).mp3" may be the original and a remix. */
function titlesFit(a: Song, b: Song): boolean {
  const [x, y] = [a, b].map((s) => letters(tidy(s.artist ? s.title ?? '' : withoutTrackNumber(s.title ?? '')))) as [string, string];
  return !x || !y || x.endsWith(y) || y.endsWith(x); // one of them can start with the artist
}

const artistWords = (s: Song) => new Set((s.artist ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .split(/[^\p{L}\p{N}]+/u).filter((w) => w && !['feat', 'ft', 'featuring', 'and', 'the'].includes(w)));

/** The same artists in any order, or with some of them left out. */
function artistsFit(a: Song, b: Song): boolean {
  const [few, many] = [artistWords(a), artistWords(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  return few.size > 0 && [...few].every((w) => many.has(w));
}

/* ---- grouping ---- */

class Groups {
  private readonly parent = new Map<string, string>();

  find(id: string): string {
    const up = this.parent.get(id);
    if (up == null) return id;
    const top = this.find(up);
    this.parent.set(id, top);
    return top;
  }

  join(a: string, b: string) {
    const [x, y] = [this.find(a), this.find(b)];
    if (x !== y) this.parent.set(x, y);
  }

  of<T extends Song>(songs: T[]): T[][] {
    return [...Map.groupBy(songs, (s) => this.find(s.id)).values()];
  }
}

const lengthOf = (s: Song) => s.length ?? 0;
const CLOSE = 3; // seconds

function groupByName<T>(songs: T[], namesOf: (song: T) => string[]): T[][] {
  const out = new Map<string, T[]>();
  for (const s of songs) {
    for (const name of namesOf(s)) {
      const same = out.get(name);
      if (same) same.push(s);
      else out.set(name, [s]);
    }
  }
  return [...out.values()].filter((g) => g.length > 1);
}

/** Joins the ones that fit and are nearly the same length. A clearly different length is another version. */
function joinClose(groups: Groups, songs: Song[], fit: (a: Song, b: Song) => boolean) {
  const sorted = songs.toSorted((a, b) => lengthOf(a) - lengthOf(b));
  sorted.forEach((s, i) => {
    for (let j = i - 1; j >= 0 && lengthOf(s) - lengthOf(sorted[j]!) <= CLOSE; j--) {
      if (fit(s, sorted[j]!)) groups.join(s.id, sorted[j]!.id);
    }
  });
}

/** Tracks with the same name and nearly the same length, or with the very same file. */
export function findCopies<T extends Song>(songs: T[]): T[][] {
  const groups = new Groups();
  for (const same of Map.groupBy(songs, (s) => s.path).values()) {
    for (const s of same) groups.join(s.id, same[0]!.id);
  }
  for (const same of groupByName(songs, (s) => names(s, (n) => n))) joinClose(groups, same, titlesFit);
  const byTitle = Map.groupBy(songs.filter((s) => s.artist && titleOf(s)), titleOf);
  for (const same of byTitle.values()) joinClose(groups, same, artistsFit);
  // Without an artist, the title alone is enough if only one artist has a song like that.
  for (const s of songs) {
    if (s.artist || !lengthOf(s)) continue;
    const title = letters(tidy(s.title || withoutTrackNumber(stemOf(s.path))));
    const like = title ? (byTitle.get(title) ?? []).filter((o) => Math.abs(lengthOf(o) - lengthOf(s)) <= CLOSE) : [];
    if (new Set(like.map((o) => letters(withoutGuests(o.artist!)))).size === 1) groups.join(s.id, like[0]!.id);
  }
  return groups.of(songs).filter((g) => g.length > 1);
}

/** Tracks that share a name once "(Extended Mix)" and the like are taken off. Includes copies. */
export function findVersions<T extends Song>(songs: T[]): T[][] {
  const groups = new Groups();
  for (const same of groupByName(songs, (s) => names(s, withoutVersion))) for (const s of same) groups.join(s.id, same[0]!.id);
  return groups.of(songs).filter((g) => g.length > 1);
}

/* ---- which one to keep ---- */

/** The My Tag that replaced tracks get, so they can be found and removed in rekordbox. */
export const DUPLICATE_TAG = 'Duplicate';
export const wasReplaced = (c: Copy) => c.tags.some((t) => t.toLowerCase() === DUPLICATE_TAG.toLowerCase());

/** Best first: has its file, was not replaced before, has cues, sounds better, is used more. */
export function compareCopies(a: Copy, b: Copy): number {
  return Number(a.fileMissing) - Number(b.fileMissing)
    || Number(wasReplaced(a)) - Number(wasReplaced(b))
    || Number(b.cues.length > 0) - Number(a.cues.length > 0)
    || Number(b.lossless) - Number(a.lossless)
    || (a.lossless ? 0 : (b.bitrate ?? 0) - (a.bitrate ?? 0))
    || b.playlists.length - a.playlists.length
    || (b.rating ?? 0) - (a.rating ?? 0)
    || (a.added ?? '').localeCompare(b.added ?? '')
    || a.id.localeCompare(b.id, undefined, { numeric: true });
}

/* ---- choices made in the window ---- */

export type Choice = 'keep' | 'replace' | 'leave';
export type Choices = Record<string, Choice>; // track -> what happens to it

/** The ones that would lose cue points, because the kept track doesn't have the same ones. */
export function losesCues({ copies }: DuplicateGroup, choices: Choices): Copy[] {
  const kept = new Set(copies.find((c) => choices[c.id] === 'keep')?.cues);
  return copies.filter((c) => choices[c.id] === 'replace' && c.cues.some((cue) => !kept.has(cue)));
}

/**
 * Copies start with the suggestion filled in, unless cue points would be lost. Versions are decided by hand.
 * Of the ones that were replaced before, only those go.
 */
export function suggest(group: DuplicateGroup, kind: 'copies' | 'versions' | 'replaced'): Choices {
  const [best, ...others] = group.copies;
  const rest = kind === 'replaced' ? others.filter(wasReplaced) : others;
  const leave: Choices = Object.fromEntries(group.copies.map((c) => [c.id, 'leave']));
  if (kind === 'versions' || !best || group.copies.some((c) => c.synced)) return leave;
  const choices: Choices = { ...leave, [best.id]: 'keep', ...Object.fromEntries(rest.map((c) => [c.id, 'replace'])) };
  return losesCues(group, choices).length ? leave : choices;
}

/** Changes one track's choice. There is only ever one to keep, and replacing one needs one to keep. */
export function choose({ copies }: DuplicateGroup, choices: Choices, id: string, choice: Choice): Choices {
  const next = { ...choices, [id]: choice };
  const others = copies.filter((c) => c.id !== id);
  if (choice === 'keep') {
    for (const c of others) if (choices[c.id] === 'keep') next[c.id] = 'replace';
    if (copies.length === 2) next[others[0]!.id] = 'replace';
  } else if (choice === 'replace' && !others.some((c) => next[c.id] === 'keep')) {
    const best = others.find((c) => !c.fileMissing && next[c.id] === 'leave') ?? others.find((c) => !c.fileMissing);
    if (!best) return choices; // nothing left to replace it with
    next[best.id] = 'keep';
  }
  return next;
}

/** The edit for one group, or null if nothing is replaced. */
export function mergeOf({ copies }: DuplicateGroup, choices: Choices): { keepId: string; replaceIds: string[] } | null {
  const keep = copies.find((c) => choices[c.id] === 'keep');
  const replaceIds = copies.filter((c) => choices[c.id] === 'replace').map((c) => c.id);
  return keep && replaceIds.length ? { keepId: keep.id, replaceIds } : null;
}
