import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { pickAll, pickRow, type Selection } from '../shared/selection.ts';
import { COLUMN_NAMES, type ColumnKey, type ListView } from '../shared/settings.ts';
import { clock, titleOf, type ListedTrack, type Row, type Sort, type SortKey } from '../shared/tracks.ts';
import { classes } from './classes.ts';
import { Cover } from './Cover.tsx';
import { Dot } from './Dot.tsx';
import { dragSource, useDropTarget, type Drag, type TrackDrag } from './drag.ts';

const EXTRA = 8; // rows drawn above and below what is visible
const time = (s: number | null) => (s ? clock(s) : '');

/** `match`: whether a song in the inbox is in the library already. */
export type ListColumn = ColumnKey | 'match';
type Column = 'no' | 'title' | ListColumn;
const LOOKS: Record<Column, { width: string; className?: string; show: (t: ListedTrack) => ReactNode }> = {
  no: { width: '34px', className: 'num dim', show: () => null },
  title: { width: 'minmax(120px, 34fr)', show: titleOf },
  artist: { width: 'minmax(0, 24fr)', className: 'dim', show: (t) => t.artist },
  bpm: { width: '46px', className: 'num', show: (t) => (t.bpm ? t.bpm.toFixed(1) : '') },
  key: { width: '40px', show: (t) => t.key },
  length: { width: '44px', className: 'num', show: (t) => time(t.length) },
  rating: { width: '64px', show: (t) => '★'.repeat(t.rating ?? 0) },
  genre: { width: 'minmax(0, 13fr)', className: 'dim', show: (t) => t.genre },
  folder: { width: 'minmax(0, 13fr)', className: 'dim', show: (t) => t.folder },
  tags: { width: 'minmax(0, 13fr)', className: 'dim', show: (t) => t.tags },
  comment: { width: 'minmax(0, 15fr)', className: 'dim', show: (t) => t.comment },
  color: { width: '38px', show: (t) => <Dot color={t.color} /> },
  added: { width: '74px', className: 'dim', show: (t) => t.added?.slice(0, 10) },
  format: { width: '48px', className: 'dim', show: (t) => t.format },
  match: { width: 'minmax(0, 24fr)', show: (t) => t.match },
};
const nameOf = (column: SortKey) => (column === 'no' ? '#' : column === 'title' ? 'Title' : column === 'match' ? 'In your library' : COLUMN_NAMES[column]);

/** How many fit next to each other in each view, and how high a row is. */
function layoutOf(view: ListView, width: number): { perRow: number; height: number } {
  if (view === 'compact') return { perRow: 1, height: 21 };
  if (view === 'list') return { perRow: 1, height: 30 };
  const perRow = Math.max(1, Math.floor(width / (view === 'large' ? 170 : 240)));
  return { perRow, height: view === 'large' ? Math.round(width / perRow) + 32 : 52 }; // a square cover and two lines
}

interface Props {
  rows: Row[];
  view: ListView;
  columns: ListColumn[]; // for Compact and List
  widths?: Partial<Record<ListColumn, string>>; // where they differ from the usual ones
  list: RefObject<HTMLDivElement | null>;
  sort: Sort;
  onSort: (sort: Sort) => void;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  playing: string | null; // the track that is open in the player
  onPlay: (id: string) => void;
  emptyText: string;
  /** Changing this scrolls back to the top. */
  scrollKey: number;
  numbered: boolean; // shows each track's place in the playlist
  playlistId: string | null; // the open playlist, if tracks can be taken out of it
  reorderable: boolean;
  onReorder?: (entryIds: string[], beforeId: string) => void;
  onDigit: (n: number) => void; // a number key was pressed
  onLetter?: () => void; // before the letter is typed
  onRemove?: () => void;
}

export function TrackList(props: Props) {
  const { rows, view, sort, selection, onSelect, list, scrollKey, playlistId, reorderable } = props;
  const [scrolled, setScrolled] = useState(0);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [list]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setScrolled(0);
  }, [list, scrollKey, view]);

  const inTable = view === 'compact' || view === 'list';
  const columns: Column[] = [...(props.numbered ? ['no' as const] : []), 'title', ...props.columns];
  const layout = layoutOf(view, width);
  const { perRow } = layout;
  const lines = Math.ceil(rows.length / perRow);

  // Only the rows near the visible part exist, so a big library stays fast.
  const top = Math.min(scrolled, Math.max(0, lines * layout.height - height));
  const first = Math.max(0, Math.floor(top / layout.height) - EXTRA) * perRow;
  const last = Math.min(rows.length, (Math.ceil((top + height) / layout.height) + EXTRA) * perRow);

  const pick = (i: number, e: MouseEvent | KeyboardEvent) => onSelect(pickRow(selection, rows, i, e));

  const onKeyDown = (e: KeyboardEvent) => {
    const el = list.current;
    if (!rows.length || !el) return;
    const page = Math.max(1, Math.floor(el.clientHeight / layout.height) - 1) * perRow;
    const steps: Record<string, number> = {
      ArrowDown: perRow, ArrowUp: -perRow, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity,
      ...(!inTable && !e.ctrlKey && { ArrowRight: 1, ArrowLeft: -1 }), // with Ctrl they skip through the song
    };
    const step = steps[e.key];
    if (step) {
      e.preventDefault();
      const i = Math.max(0, Math.min(rows.length - 1, selection.keys.size ? selection.cursor + step : 0));
      const y = Math.floor(i / perRow) * layout.height;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + layout.height > el.scrollTop + el.clientHeight) el.scrollTop = y + layout.height - el.clientHeight;
      onSelect(pickRow(selection, rows, i, { shiftKey: e.shiftKey }));
    } else if (e.key === 'Enter') {
      const row = selection.keys.size ? rows[selection.cursor] : undefined;
      if (row) props.onPlay(row.t.id);
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
      e.preventDefault();
      onSelect(pickAll(selection, rows));
    } else if (/^\d$/.test(e.key) && selection.keys.size && !e.ctrlKey && !e.altKey) props.onDigit(+e.key);
    else if (/^\p{L}$/u.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) props.onLetter?.();
    else if (e.key === 'Delete' && selection.keys.size) props.onRemove?.();
  };

  const dragged = (row: Row): TrackDrag => {
    const chosen = selection.keys.has(row.key) ? rows.filter((r) => selection.keys.has(r.key)) : [row];
    return { kind: 'tracks', ids: chosen.map((r) => r.t.id), from: playlistId ? { playlistId, entryIds: chosen.map((r) => r.key) } : null };
  };
  const place = (i: number): CSSProperties => ({
    top: Math.floor(i / perRow) * layout.height, height: layout.height,
    ...(!inTable && { left: `${((i % perRow) / perRow) * 100}%`, width: `${100 / perRow}%` }),
  });

  return (
    <div className={classes('songs', view)} style={{ '--cols': columns.map((c) => props.widths?.[c as ListColumn] ?? LOOKS[c].width).join(' ') } as CSSProperties}>
      {inTable && (
        <div className="head row">
          {columns.map((key) => {
            const on = sort.key === key;
            return (
              <button key={key} className={classes(LOOKS[key].className?.includes('num') && 'num', on && 'sorted')} aria-label={`Sort by ${nameOf(key)}`}
                onClick={() => props.onSort({ key, dir: on && sort.dir === 1 ? -1 : 1 })}>
                {nameOf(key) + (on ? (sort.dir === 1 ? ' ↑' : ' ↓') : '')}
              </button>
            );
          })}
        </div>
      )}
      <div className="list" ref={list} tabIndex={0} role="listbox" aria-multiselectable="true" aria-label="Tracks"
        onKeyDown={onKeyDown} onScroll={(e) => setScrolled(e.currentTarget.scrollTop)}>
        <div style={{ height: lines * layout.height }}>
          {!rows.length && <div className="empty">{props.emptyText}</div>}
          {rows.slice(first, last).map((row, n) => (
            <Item key={row.key} name={titleOf(row.t)} className={classes(inTable ? 'row' : 'tile', row.t.id === props.playing && 'current')} style={place(first + n)} on={selection.keys.has(row.key)}
              onPick={(e) => pick(first + n, e)} onPlay={() => props.onPlay(row.t.id)} drag={() => dragged(row)}
              accepts={(drag) => reorderable && drag.kind === 'tracks' && !!drag.from && !drag.from.entryIds.includes(row.key)}
              onDrop={(drag) => { if (drag.kind === 'tracks' && drag.from) props.onReorder?.(drag.from.entryIds, row.key); }}>
              {inTable ? columns.map((c) => {
                const shown = c === 'no' ? row.no : LOOKS[c].show(row.t);
                return <span key={c} className={LOOKS[c].className} title={typeof shown === 'string' ? shown : undefined}>{shown}</span>;
              }) : (
                <>
                  <Cover path={row.t.cover} size={view === 'large' ? 'm' : 's'} />
                  <span className="lines">
                    <span title={titleOf(row.t)}>{titleOf(row.t)}</span>
                    <span className="dim" title={row.t.artist ?? ''}>{row.t.artist}</span>
                  </span>
                </>
              )}
            </Item>
          ))}
        </div>
      </div>
    </div>
  );
}

interface ItemProps {
  name: string;
  className: string;
  style: CSSProperties;
  on: boolean;
  onPick: (e: MouseEvent) => void;
  onPlay: () => void;
  drag: () => TrackDrag;
  accepts: (drag: Drag) => boolean;
  onDrop: (drag: Drag) => void;
  children: ReactNode;
}

function Item({ name, className, style, on, onPick, onPlay, drag, accepts, onDrop, children }: ItemProps) {
  const pickOnClick = useRef(false);
  const drop = useDropTarget(accepts, onDrop);
  const label = () => { const { ids } = drag(); return ids.length === 1 ? name : `${ids.length} tracks`; };
  return (
    <div className={classes(className, on && 'on', drop.over && 'drop')} style={style} role="option" aria-selected={on} aria-label={name}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        // Keep the selection when pressing on a selected row, in case this starts a drag.
        pickOnClick.current = on && !e.shiftKey && !e.ctrlKey && !e.metaKey;
        if (!pickOnClick.current) onPick(e);
      }}
      onClick={(e) => { if (pickOnClick.current) onPick(e); }}
      onDoubleClick={onPlay}
      {...dragSource(drag, label, 'copyMove')} {...drop.handlers}>
      {children}
    </div>
  );
}
