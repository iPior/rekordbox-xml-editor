import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { pickAll, pickRow, type Selection } from '../shared/selection.ts';
import { titleOf, type Row, type Sort, type SortKey } from '../shared/tracks.ts';
import { classes } from './classes.ts';
import { Dot } from './Dot.tsx';
import { dragSource, useDropTarget, type Drag } from './drag.ts';

const ROW = 28;
const EXTRA = 8; // rows drawn above and below what is visible
const COLUMNS: [key: SortKey, name: string, className?: string][] = [
  ['no', '#', 'num'], ['title', 'Title'], ['artist', 'Artist'], ['bpm', 'BPM', 'num'], ['key', 'Key'], ['genre', 'Genre'],
  ['rating', 'Rating'], ['color', ''], ['comment', 'Comment'], ['tags', 'My Tags'], ['length', 'Time', 'num'],
];

const time = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');

export function TrackHead({ sort, onSort }: { sort: Sort; onSort: (sort: Sort) => void }) {
  return (
    <div id="head" className="row head">
      {COLUMNS.map(([key, name, className]) => {
        const on = sort.key === key;
        return (
          <button key={key} className={classes(className, on && 'on')} aria-label={`Sort by ${name || 'colour'}`}
            onClick={() => onSort({ key, dir: on && sort.dir === 1 ? -1 : 1 })}>
            {name + (on ? (sort.dir === 1 ? ' ↑' : ' ↓') : '')}
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  rows: Row[];
  selection: Selection;
  onSelect: (selection: Selection) => void;
  emptyText: string;
  /** Changing this scrolls back to the top. */
  scrollKey: number;
  inPlaylist: boolean;
  reorderable: boolean;
  onReorder: (entryIds: string[], beforeId: string) => void;
  onRate: (rating: number) => void;
  onRemove: () => void;
}

export function TrackList({ rows, selection, onSelect, emptyText, scrollKey, inPlaylist, reorderable, onReorder, onRate, onRemove }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(0);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    setHeight(el.clientHeight);
    const watch = new ResizeObserver(() => setHeight(el.clientHeight));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setScrolled(0);
  }, [scrollKey]);

  // Only the rows near the visible part exist, so a big library stays fast.
  const top = Math.min(scrolled, Math.max(0, rows.length * ROW - height));
  const first = Math.max(0, Math.floor(top / ROW) - EXTRA);
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW) + EXTRA);

  const pick = (i: number, e: MouseEvent | KeyboardEvent) => onSelect(pickRow(selection, rows, i, e));

  const onKeyDown = (e: KeyboardEvent) => {
    const el = list.current;
    if (!rows.length || !el) return;
    const page = Math.floor(el.clientHeight / ROW) - 1;
    const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity };
    const step = steps[e.key];
    if (step) {
      e.preventDefault();
      const i = Math.max(0, Math.min(rows.length - 1, selection.keys.size ? selection.cursor + step : 0));
      const y = i * ROW;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
      onSelect(pickRow(selection, rows, i, { shiftKey: e.shiftKey }));
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
      e.preventDefault();
      onSelect(pickAll(selection, rows));
    } else if (/^[0-5]$/.test(e.key) && selection.keys.size && !e.ctrlKey && !e.altKey) onRate(+e.key);
    else if (e.key === 'Delete' && inPlaylist && selection.keys.size) onRemove();
  };

  const dragged = (row: Row): Drag => {
    const chosen = selection.keys.has(row.key) ? rows.filter((r) => selection.keys.has(r.key)) : [row];
    return { kind: 'tracks', ids: chosen.map((r) => r.t.id), entries: inPlaylist ? chosen.map((r) => r.key) : null };
  };

  return (
    <div id="list" ref={list} tabIndex={0} role="listbox" aria-multiselectable="true" aria-label="Tracks"
      onKeyDown={onKeyDown} onScroll={(e) => setScrolled(e.currentTarget.scrollTop)}>
      <div id="spacer" style={{ height: rows.length * ROW }}>
        {!rows.length && <div className="empty">{emptyText}</div>}
        {rows.slice(first, last).map((row, n) => (
          <TrackRow key={row.key} row={row} y={(first + n) * ROW} on={selection.keys.has(row.key)}
            onPick={(e) => pick(first + n, e)} drag={() => dragged(row)}
            accepts={(drag) => reorderable && drag.kind === 'tracks' && !!drag.entries && !drag.entries.includes(row.key)}
            onDrop={(drag) => { if (drag.kind === 'tracks' && drag.entries) onReorder(drag.entries, row.key); }} />
        ))}
      </div>
    </div>
  );
}

interface RowProps {
  row: Row;
  y: number;
  on: boolean;
  onPick: (e: MouseEvent) => void;
  drag: () => Drag;
  accepts: (drag: Drag) => boolean;
  onDrop: (drag: Drag) => void;
}

function TrackRow({ row: { no, t }, y, on, onPick, drag, accepts, onDrop }: RowProps) {
  const pickOnClick = useRef(false);
  const drop = useDropTarget(accepts, onDrop);
  const label = () => { const d = drag(); return `${d.kind === 'tracks' ? d.ids.length : 0} tracks`; };
  return (
    <div className={classes('row', on && 'on', drop.over && 'drop')} style={{ top: y }} role="option" aria-selected={on}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        // Keep the selection when pressing on a selected row, in case this starts a drag.
        pickOnClick.current = on && !e.shiftKey && !e.ctrlKey && !e.metaKey;
        if (!pickOnClick.current) onPick(e);
      }}
      onClick={(e) => { if (pickOnClick.current) onPick(e); }}
      {...dragSource(drag, label, 'copyMove')} {...drop.handlers}>
      <span className="num dim">{no}</span>
      <span title={titleOf(t)}>{titleOf(t)}</span>
      <span title={t.artist ?? ''}>{t.artist}</span>
      <span className="num">{t.bpm ? t.bpm.toFixed(1) : ''}</span>
      <span>{t.key}</span>
      <span className="dim" title={t.genre ?? ''}>{t.genre}</span>
      <span className="stars">{'★'.repeat(t.rating ?? 0)}</span>
      <span><Dot color={t.color} /></span>
      <span className="dim" title={t.comment ?? ''}>{t.comment}</span>
      <span className="dim" title={t.tags}>{t.tags}</span>
      <span className="num dim">{time(t.length)}</span>
    </div>
  );
}
