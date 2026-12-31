// Which rows of the track list are selected, and how clicks and keys change that.

export interface Selection {
  keys: ReadonlySet<string>;
  anchor: number; // where a Shift selection starts
  cursor: number; // where the arrow keys continue from
}

export interface Modifiers {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

type Rows = readonly { key: string }[];

export const NOTHING: Selection = { keys: new Set(), anchor: 0, cursor: 0 };

export function pickRow(s: Selection, rows: Rows, i: number, { shiftKey, ctrlKey, metaKey }: Modifiers): Selection {
  const key = rows[i]?.key;
  if (key == null) return s;
  if (shiftKey) {
    const range = rows.slice(Math.min(s.anchor, i), Math.max(s.anchor, i) + 1);
    return { keys: new Set(range.map((r) => r.key)), anchor: s.anchor, cursor: i };
  }
  if (ctrlKey || metaKey) {
    const keys = new Set(s.keys);
    if (!keys.delete(key)) keys.add(key);
    return { keys, anchor: i, cursor: i };
  }
  return { keys: new Set([key]), anchor: i, cursor: i };
}

export const pickAll = (s: Selection, rows: Rows): Selection => ({ ...s, keys: new Set(rows.map((r) => r.key)) });

/** What to select once some rows are taken out: the one after them, or else the last one. */
export function selectAfter<R extends { key: string }>(rows: readonly R[], gone: ReadonlySet<string>): { selection: Selection; row?: R } {
  const start = rows.findIndex((r) => gone.has(r.key));
  const row = rows.slice(start).find((r) => !gone.has(r.key)) ?? rows.findLast((r) => !gone.has(r.key));
  if (!row) return { selection: NOTHING };
  const at = rows.filter((r) => !gone.has(r.key)).indexOf(row);
  return { selection: { keys: new Set([row.key]), anchor: at, cursor: at }, row };
}

/** Drops what is no longer in the list. Returns the same object if everything still fits. */
export function fitSelection(s: Selection, rows: Rows): Selection {
  const present = new Set(rows.map((r) => r.key));
  const keys = [...s.keys].filter((k) => present.has(k));
  const clamp = (i: number) => Math.max(0, Math.min(i, rows.length - 1));
  const anchor = clamp(s.anchor);
  const cursor = clamp(s.cursor);
  if (keys.length === s.keys.size && anchor === s.anchor && cursor === s.cursor) return s;
  return { keys: new Set(keys), anchor, cursor };
}
