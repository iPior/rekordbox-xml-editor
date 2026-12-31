import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listInbox, numberKeys } from '../shared/inbox.ts';
import { inboxFile, inboxId, type InboxReport, type LibraryState } from '../shared/library.ts';
import type { FileTarget } from '../shared/messages.ts';
import { fitSelection, NOTHING, selectAfter } from '../shared/selection.ts';
import { sortRows, type Row, type Sort } from '../shared/tracks.ts';
import { send, type Call } from './useLibrary.ts';

const readUse = () => JSON.parse(localStorage.getItem('filedInto') || '{}') as Record<string, number>; // playlist -> songs filed into it

interface Options {
  active: boolean; // the inbox is open
  lib: LibraryState | null;
  dir: string | undefined; // of the library
  call: Call;
  say: (text: string, bad?: boolean) => void;
}

/** The songs in the inbox, and filing them. */
export function useInbox({ active, lib, dir, call, say }: Options) {
  const [report, setReport] = useState<InboxReport | null>(null); // null: still looking
  const [looks, setLooks] = useState(0);
  const [sort, setSort] = useState<Sort>({ key: 'title', dir: 1 });
  const [wantedSelection, setSelection] = useState(NOTHING);
  const [keys, setKeys] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => setReport(null), [dir]);
  useEffect(() => { // again after every edit and undo, and after coming back from the browser or Explorer
    if (!active || !lib) return;
    let current = true;
    const load = async () => {
      const { result, error } = await send('inbox', undefined);
      if (!current) return;
      if (!result) return say(error ?? '', true);
      setReport(result);
      setKeys((old) => numberKeys(result.places, old, readUse()));
    };
    const again = () => void load();
    again();
    window.addEventListener('focus', again);
    return () => {
      current = false;
      window.removeEventListener('focus', again);
    };
  }, [active, lib, looks, say]);

  const tracks = useMemo(() => new Map(report ? listInbox(report).map((t) => [t.id, t]) : []), [report]);
  const rows = useMemo(() => sortRows([...tracks.values()].map((t, i): Row => ({ key: t.id, no: i + 1, t })), sort), [tracks, sort]);
  const selection = useMemo(() => fitSelection(wantedSelection, rows), [wantedSelection, rows]);
  if (selection !== wantedSelection) setSelection(selection);
  const selected = useMemo(() => rows.filter((r) => selection.keys.has(r.key)).map((r) => r.key), [rows, selection]);
  const songOf = (id: string | null) => report?.songs.find((s) => inboxId(s.file) === id);

  /** Files songs, or removes them when there is no target. Returns the song to go on with, or false when it didn't work. */
  const file = async (ids: string[], to: FileTarget | null): Promise<string | null | false> => {
    const files = ids.flatMap((id) => inboxFile(id) ?? []);
    const { selection: next, row } = selectAfter(rows, new Set(ids));
    if (!await (to ? call('fileSongs', { files, to }) : call('removeFromInbox', { files }))) return false;
    if (to && 'playlistId' in to) {
      const used = readUse();
      localStorage.setItem('filedInto', JSON.stringify({ ...used, [to.playlistId]: (used[to.playlistId] ?? 0) + files.length }));
    }
    setReport((r) => r && { ...r, songs: r.songs.filter((s) => !files.includes(s.file)) });
    setSelection(next);
    list.current?.focus();
    return row?.key ?? null;
  };
  const chooseFolder = useCallback(async () => {
    await call('chooseInbox', undefined);
    setLooks((n) => n + 1);
  }, [call]);

  return { report, tracks, rows, sort, setSort, selection, setSelection, selected, keys, list, songOf, file, chooseFolder };
}

export type InboxState = ReturnType<typeof useInbox>;
