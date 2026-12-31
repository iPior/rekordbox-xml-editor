import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listFiles } from '../shared/file-songs.ts';
import { numberKeys } from '../shared/inbox.ts';
import { fileId, fileOfId, type InboxReport, type LeftoverReport, type LibraryState } from '../shared/library.ts';
import type { FileTarget } from '../shared/messages.ts';
import { fitSelection, NOTHING, selectAfter } from '../shared/selection.ts';
import { sortRows, type Row, type SortKey } from '../shared/tracks.ts';
import { send, type Call } from './useLibrary.ts';

const readUse = () => JSON.parse(localStorage.getItem('filedInto') || '{}') as Record<string, number>; // playlist -> songs filed into it

interface Reports { inbox: InboxReport; leftovers: LeftoverReport }

interface Options {
  active: boolean; // the list is open
  lib: LibraryState | null;
  dir: string | undefined; // of the library
  keys: string[]; // the playlists that have a number key, the same in both lists
  onKeys: (change: (old: string[]) => string[]) => void;
  call: Call;
  say: (text: string, bad?: boolean) => void;
}

/** Songs that aren't tracks yet: the inbox or the leftover files, and filing them. */
export function useSongs<K extends keyof Reports>(name: K, sortBy: SortKey, { active, lib, dir, keys, onKeys, call, say }: Options) {
  const [report, setReport] = useState<Reports[K] | null>(null); // null: still looking
  const [looks, setLooks] = useState(0);
  const [sort, setSort] = useState({ key: sortBy, dir: 1 as 1 | -1 });
  const [wantedSelection, setSelection] = useState(NOTHING);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => setReport(null), [dir]);
  useEffect(() => { // again after every edit and undo, and after coming back from the browser or Explorer
    if (!active || !lib) return;
    let current = true;
    const load = async () => {
      const { result, error } = await send(name, undefined);
      if (!current) return;
      if (!result) return say(error ?? '', true);
      setReport(result as Reports[K]);
      onKeys((old) => numberKeys(result.places, old, readUse()));
    };
    const again = () => void load();
    again();
    window.addEventListener('focus', again);
    return () => {
      current = false;
      window.removeEventListener('focus', again);
    };
  }, [name, active, lib, looks, onKeys, say]);
  const reload = useCallback(() => setLooks((n) => n + 1), []);

  const songs = report?.songs;
  const tracks = useMemo(() => new Map(listFiles(songs ?? []).map((t) => [t.id, t])), [songs]);
  const rows = useMemo(() => sortRows([...tracks.values()].map((t, i): Row => ({ key: t.id, no: i + 1, t })), sort), [tracks, sort]);
  const selection = useMemo(() => fitSelection(wantedSelection, rows), [wantedSelection, rows]);
  if (selection !== wantedSelection) setSelection(selection);
  const selected = useMemo(() => rows.filter((r) => selection.keys.has(r.key)).map((r) => r.key), [rows, selection]);
  const songOf = (id: string | null) => songs?.find((s) => fileId(s.file) === id);

  /** Files songs, or removes them when there is no target. Returns the song to go on with, or false when it didn't work. */
  const file = async (ids: string[], to: FileTarget | null): Promise<string | null | false> => {
    const files = ids.flatMap((id) => fileOfId(id) ?? []);
    const { selection: next, row } = selectAfter(rows, new Set(ids));
    if (!await (to ? call('fileSongs', { files, to }) : call('removeSongs', { files }))) return false;
    if (to && 'playlistId' in to) {
      const used = readUse();
      localStorage.setItem('filedInto', JSON.stringify({ ...used, [to.playlistId]: (used[to.playlistId] ?? 0) + files.length }));
    }
    const gone = new Set(files);
    setReport((r) => r && { ...r, songs: r.songs.filter((s) => !gone.has(s.file)) });
    setSelection(next);
    list.current?.focus();
    return row?.key ?? null;
  };

  return { report, tracks, rows, sort, setSort, selection, setSelection, selected, songOf, keys, list, file, reload };
}

export type Songs<K extends keyof Reports = keyof Reports> = ReturnType<typeof useSongs<K>>;
