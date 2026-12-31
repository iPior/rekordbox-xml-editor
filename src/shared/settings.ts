// How the window looks and plays. Kept on this computer, separate from the library.

export type ListView = 'compact' | 'list' | 'artwork' | 'large';
export const VIEWS: [view: ListView, name: string][] = [['compact', 'Compact'], ['list', 'List'], ['artwork', 'Artwork'], ['large', 'Large']];

/** The columns that can be chosen. The title always shows, and so does the number inside a playlist. */
export const COLUMN_NAMES = {
  artist: 'Artist', bpm: 'BPM', key: 'Key', length: 'Time', rating: 'Rating', genre: 'Genre', folder: 'Folder', tags: 'My Tags',
  comment: 'Comment', color: 'Color', added: 'Added', format: 'Format',
};
export type ColumnKey = keyof typeof COLUMN_NAMES;

export const SKIPS = [5, 10, 15, 30, 60]; // seconds
export const STARTS = [0, 10, 25, 33, 50]; // percent of the song

export interface Settings {
  white: boolean;
  skip: number; // how far the skip buttons jump
  startAt: number; // where a song starts playing
  view: ListView;
  details: boolean; // whether the panel is open
  order: ColumnKey[]; // all of them
  compact: ColumnKey[];
  list: ColumnKey[];
}

export const DEFAULTS: Settings = {
  white: false,
  skip: 15,
  startAt: 0,
  view: 'list',
  details: false,
  order: Object.keys(COLUMN_NAMES) as ColumnKey[],
  compact: ['artist', 'bpm', 'key', 'length', 'rating', 'genre', 'tags', 'added'],
  list: ['artist', 'bpm', 'key', 'length', 'rating', 'folder'],
};

/** Reads saved settings. Whatever is missing or no longer exists gets its default. */
export function parseSettings(saved: string | null): Settings {
  let s: Partial<Record<keyof Settings, unknown>> | null = null;
  try {
    s = JSON.parse(saved ?? 'null');
  } catch { /* use the defaults */ }
  if (!s || typeof s !== 'object') return DEFAULTS;
  const columns = (value: unknown, otherwise: ColumnKey[]) =>
    (Array.isArray(value) ? DEFAULTS.order.filter((c) => value.includes(c)) : otherwise);
  const order = Array.isArray(s.order) ? [...new Set(s.order as ColumnKey[])].filter((c) => DEFAULTS.order.includes(c)) : [];
  return {
    white: s.white === true,
    skip: SKIPS.find((n) => n === s.skip) ?? DEFAULTS.skip,
    startAt: STARTS.find((n) => n === s.startAt) ?? DEFAULTS.startAt,
    view: VIEWS.find(([v]) => v === s.view)?.[0] ?? DEFAULTS.view,
    details: s.details === true,
    order: [...order, ...DEFAULTS.order.filter((c) => !order.includes(c))],
    compact: columns(s.compact, DEFAULTS.compact),
    list: columns(s.list, DEFAULTS.list),
  };
}

export const columnsOf = (s: Settings, view: 'compact' | 'list') => s.order.filter((c) => s[view].includes(c));

export const toggleColumn = (s: Settings, view: 'compact' | 'list', column: ColumnKey): Settings =>
  ({ ...s, [view]: s[view].includes(column) ? s[view].filter((c) => c !== column) : [...s[view], column] });

export function moveColumn(s: Settings, column: ColumnKey, by: 1 | -1): Settings {
  const from = s.order.indexOf(column);
  const to = from + by;
  if (to < 0 || to >= s.order.length) return s;
  const order = s.order.filter((c) => c !== column);
  order.splice(to, 0, column);
  return { ...s, order };
}
