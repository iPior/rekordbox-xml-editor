// Which tracks a view shows, and in what order.

import type { Library, Playlist, Track } from './library.ts';

export const isPlaylist = (p: Playlist) => p.attribute === 0;
export const isFolder = (p: Playlist) => p.attribute === 1;
/** Playlists that rekordbox manages itself. */
export const isProtected = (p: Playlist) => p.id === '100000' || p.id === '200000';

export const titleOf = (t: Track) => t.title || (t.spotify ? 'Spotify track' : '');

export interface ListedTrack extends Track {
  tags: string; // names, for showing
  text: string; // what searching looks through
}

export interface TrackIndex {
  tracks: ListedTrack[];
  byId: Map<string, ListedTrack>;
  tagsOf: Map<string, Set<string>>; // track -> its tag IDs
}

export type View = { kind: 'all' | 'loose' | 'dupes' } | { kind: 'playlist'; id: string };

export type SortKey = 'no' | 'title' | 'artist' | 'bpm' | 'key' | 'genre' | 'rating' | 'color' | 'comment' | 'tags' | 'length';
export interface Sort {
  key: SortKey;
  dir: 1 | -1;
}

/** As typed, so an empty box means no limit. */
export interface Filters {
  search: string;
  bpmMin: string;
  bpmMax: string;
  key: string;
  rating: number;
}
export const NO_FILTERS: Filters = { search: '', bpmMin: '', bpmMax: '', key: '', rating: 0 };

export interface Row {
  key: string; // entry ID inside a playlist, track ID elsewhere
  no: number;
  t: ListedTrack;
}

export function indexTracks(lib: Library): TrackIndex {
  const tagsOf = new Map<string, Set<string>>();
  for (const { contentId, tagId } of lib.trackTags) {
    const tags = tagsOf.get(contentId);
    if (tags) tags.add(tagId);
    else tagsOf.set(contentId, new Set([tagId]));
  }
  const names = new Map(lib.myTags.map((t) => [t.id, t.name]));
  const tracks = lib.tracks.map((t) => {
    const tags = [...(tagsOf.get(t.id) ?? [])].map((id) => names.get(id)).filter(Boolean).join(', ');
    const text = [titleOf(t), t.artist, t.album, t.genre, t.comment, tags].filter(Boolean).join(' ').toLowerCase();
    return { ...t, tags, text };
  });
  return { tracks, byId: new Map(tracks.map((t) => [t.id, t])), tagsOf };
}

export const defaultSort = (view: View): Sort =>
  (view.kind === 'playlist' || view.kind === 'dupes' ? { key: 'no', dir: 1 } : { key: 'title', dir: 1 });

export const isFiltering = (f: Filters) => !!(f.search.trim() || f.bpmMin || f.bpmMax || f.key || f.rating);

/** Tracks can only be dragged into a new order while the playlist's own order is showing in full. */
export const canReorder = (view: View, sort: Sort, filters: Filters) =>
  view.kind === 'playlist' && sort.key === 'no' && sort.dir === 1 && !isFiltering(filters);

/** Tracks with the same title and artist and nearly the same length, next to each other. */
export function findDuplicates<T extends Track>(tracks: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const t of tracks) {
    const key = `${t.title ?? ''}|${t.artist ?? ''}`.toLowerCase().replace(/[^\p{L}\p{N}|]+/gu, '');
    if (key.startsWith('|')) continue; // no title to compare
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  const length = (t: T) => t.length ?? 0;
  const out: T[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => length(a) - length(b));
    let run: T[] = [];
    const flush = () => { if (run.length > 1) out.push(...run); };
    for (const t of group) { // same name but a clearly different length is another version
      const last = run.at(-1);
      if (last && length(t) - length(last) > 3) { flush(); run = []; }
      run.push(t);
    }
    flush();
  }
  return out;
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function compare(a: Row, b: Row, { key, dir }: Sort): number {
  const value = (r: Row) => (key === 'no' ? r.no : r.t[key]);
  const x = value(a);
  const y = value(b);
  const blankX = x == null || x === '';
  const blankY = y == null || y === '';
  if (blankX || blankY) return Number(blankX) - Number(blankY); // blanks always go last
  const n = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
  return n * dir || a.no - b.no;
}

export function listRows(lib: Library, { tracks, byId }: TrackIndex, view: View, filters: Filters, sort: Sort): Row[] {
  let rows: Row[];
  if (view.kind === 'playlist') {
    rows = lib.entries.filter((e) => e.playlistId === view.id).flatMap((e) => {
      const t = byId.get(e.contentId);
      return t ? [{ key: e.id, no: e.trackNo, t }] : [];
    });
  } else {
    let shown = tracks;
    if (view.kind === 'loose') {
      const used = new Set(lib.entries.map((e) => e.contentId));
      shown = tracks.filter((t) => !used.has(t.id));
    } else if (view.kind === 'dupes') shown = findDuplicates(tracks);
    rows = shown.map((t, i) => ({ key: t.id, no: i + 1, t }));
  }
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const min = +filters.bpmMin || 0;
  const max = +filters.bpmMax || Infinity;
  return rows
    .filter(({ t }) => words.every((w) => t.text.includes(w))
      && ((!min && max === Infinity) || ((t.bpm ?? 0) >= min && (t.bpm ?? 0) <= max))
      && (!filters.key || t.key === filters.key) && (t.rating ?? 0) >= filters.rating)
    .sort((a, b) => compare(a, b, sort));
}
