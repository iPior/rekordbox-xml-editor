// Which tracks a view shows, and in what order.

import type { Entry, Library, Playlist, Track } from './library.ts';
import type { ColumnKey } from './settings.ts';

export const isPlaylist = (p: Playlist) => p.attribute === 0;
export const isFolder = (p: Playlist) => p.attribute === 1;
/** Playlists that rekordbox manages itself. */
export const isProtected = (p: Playlist) => p.id === '100000' || p.id === '200000';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export const titleOf = (t: Track) => t.title || (t.spotify ? 'Spotify track' : '');

/** 75 -> "1:15" */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface ListedTrack extends Track {
  tags: string; // names, for showing
  text: string; // what searching looks through
  match?: string; // in the inbox: whether it is in the library already
}

export interface TrackIndex {
  tracks: ListedTrack[];
  byId: Map<string, ListedTrack>;
  tagsOf: Map<string, Set<string>>; // track -> its tag IDs
}

/** A folder shows every track of the playlists inside it, once. */
export type View = { kind: 'all' | 'loose' } | { kind: 'playlist' | 'folder'; id: string };

export type SortKey = 'no' | 'title' | 'match' | ColumnKey;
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

/** The entries of every playlist inside a folder, however deep. */
export function entriesIn(lib: Library, folderId: string): Entry[] {
  const children = Map.groupBy(lib.playlists, (p) => p.parentId);
  const inside = new Set<string>();
  const walk = (id: string) => children.get(id)?.forEach((p) => {
    inside.add(p.id);
    walk(p.id);
  });
  walk(folderId);
  return lib.entries.filter((e) => inside.has(e.playlistId));
}

/** Where a view is, from the outside in. */
export function pathOf(lib: Library, view: View): { name: string; view: View }[] {
  const out: { name: string; view: View }[] = [];
  if (view.kind === 'loose') out.push({ name: 'Not in any playlist', view });
  else if ('id' in view) {
    const byId = new Map(lib.playlists.map((p) => [p.id, p]));
    for (let p = byId.get(view.id); p; p = byId.get(p.parentId)) out.unshift({ name: p.name, view: { kind: isFolder(p) ? 'folder' : 'playlist', id: p.id } });
  }
  return [{ name: 'All tracks', view: { kind: 'all' } }, ...out];
}

/** Playlists that tracks can be added to and whose name has this in it. Names that start with it come first. */
export function findPlaylists(lib: Library, text: string): { id: string; name: string; parent: string }[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return [];
  const names = new Map(lib.playlists.map((p) => [p.id, p.name]));
  const starts = (p: Playlist) => Number(p.name.toLowerCase().startsWith(wanted));
  return lib.playlists.filter((p) => isPlaylist(p) && !isProtected(p) && p.name.toLowerCase().includes(wanted))
    .sort((a, b) => starts(b) - starts(a) || collator.compare(a.name, b.name))
    .map((p) => ({ id: p.id, name: p.name, parent: names.get(p.parentId) ?? '' }));
}

export const defaultSort = (view: View): Sort =>
  ({ key: view.kind === 'playlist' ? 'no' : 'title', dir: 1 });

export const isFiltering = (f: Filters) => !!(f.search.trim() || f.bpmMin || f.bpmMax || f.key || f.rating);

/** Tracks can only be dragged into a new order while the playlist's own order is showing in full. */
export const canReorder = (view: View, sort: Sort, filters: Filters) =>
  view.kind === 'playlist' && sort.key === 'no' && sort.dir === 1 && !isFiltering(filters);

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

export const sortRows = (rows: Row[], sort: Sort) => rows.sort((a, b) => compare(a, b, sort));

export function listRows(lib: Library, { tracks, byId }: TrackIndex, view: View, filters: Filters, sort: Sort): Row[] {
  let rows: Row[];
  if (view.kind === 'playlist') {
    rows = lib.entries.filter((e) => e.playlistId === view.id).flatMap((e) => {
      const t = byId.get(e.contentId);
      return t ? [{ key: e.id, no: e.trackNo, t }] : [];
    });
  } else {
    let shown = tracks;
    if (view.kind !== 'all') {
      const used = new Set((view.kind === 'folder' ? entriesIn(lib, view.id) : lib.entries).map((e) => e.contentId));
      shown = tracks.filter((t) => used.has(t.id) === (view.kind === 'folder'));
    }
    rows = shown.map((t, i) => ({ key: t.id, no: i + 1, t }));
  }
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const min = +filters.bpmMin || 0;
  const max = +filters.bpmMax || Infinity;
  return sortRows(rows
    .filter(({ t }) => words.every((w) => t.text.includes(w))
      && ((!min && max === Infinity) || ((t.bpm ?? 0) >= min && (t.bpm ?? 0) <= max))
      && (!filters.key || t.key === filters.key) && (t.rating ?? 0) >= filters.rating), sort);
}
