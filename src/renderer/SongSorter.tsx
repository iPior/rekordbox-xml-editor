import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { LibraryState } from '../shared/library.ts';
import type { FileTarget } from '../shared/messages.ts';
import type { ListView } from '../shared/settings.ts';
import { Matches } from './Matches.tsx';
import { MoveTo } from './MoveTo.tsx';
import { TrackList, type ListColumn } from './TrackList.tsx';
import type { Songs } from './useSongs.ts';

/** What the inbox and the leftover files both need. */
export interface SorterProps {
  active: boolean;
  lib: LibraryState;
  view: ListView;
  open: string | null; // the song that is open in the player
  playing: string | null; // the song that is playing right now
  onFile: (ids: string[], to: FileTarget | null) => void; // null: remove them
  /** `same`: at the same place as the song that is open, to compare the two. */
  onPlay: (id: string, same: boolean) => void;
  onPlayOrPause: (id: string, same: boolean) => void;
}

interface Props extends SorterProps {
  id: string; // of the box to type in
  songs: Songs;
  columns: ListColumn[];
  widths?: Partial<Record<ListColumn, string>>;
  emptyText: string;
  children: ReactNode; // what is above the list
}

/** Songs to listen to and file one after another, with the mouse or only with the keys. */
export function SongSorter({ id, active, lib, songs, view, open, playing, onFile, onPlay, onPlayOrPause, columns, widths, emptyText, children }: Props) {
  const { report, rows, selected, keys, list, songOf } = songs;
  const typeHere = useRef<HTMLInputElement>(null);
  const ready = rows.length > 0;
  useEffect(() => { if (active && ready) list.current?.focus(); }, [active, ready, list]); // so the keys work right away

  const names = useMemo(() => new Map(lib.playlists.map((p) => [p.id, p.name])), [lib]);
  const places = useMemo(() => new Map(report?.places.map((p) => [p.playlistId, p])), [report]);
  /** Where most of the music is comes first. */
  const parents = useMemo(() => {
    const files = (dir: string) => report?.places.filter((p) => p.dir.slice(0, p.dir.lastIndexOf('/') + 1) === (dir ? `${dir}/` : '')).reduce((n, p) => n + p.files, 0) ?? 0;
    return report?.parents.map((p) => p.dir).sort((a, b) => files(b) - files(a)) ?? [];
  }, [report]);

  const file = (to: FileTarget | null) => { if (selected.length) onFile(selected, to); };
  const isCopy = (a: string, b: string | null) => !!b && !!songOf(a)?.copies.some((c) => c.id === b);

  return (
    <>
      <div className="bar">
        <MoveTo id={id} lib={lib} from={null} only={places} parents={parents} disabled={!selected.length} input={typeHere}
          onPick={(playlistId) => file({ playlistId })} onNew={(parent, name) => file({ parent, name })} onLeave={() => list.current?.focus()} />
        {keys.map((key, i) => places.has(key) && (
          <button key={key} className="line" disabled={!selected.length} title={places.get(key)?.dir} onMouseDown={(e) => e.preventDefault()}
            onClick={() => file({ playlistId: key })}><span className="dim">{i + 1}</span> {names.get(key)}</button>
        ))}
        <span className="grow" />
        <button className="remove" disabled={!selected.length} title="Delete. Moves the file to a _Removed folder next to your music" onMouseDown={(e) => e.preventDefault()}
          onClick={() => file(null)}>Remove</button>
      </div>
      {children}
      <TrackList rows={rows} view={view === 'compact' ? 'compact' : 'list'} columns={columns} widths={widths} sort={songs.sort} onSort={songs.setSort}
        selection={songs.selection} onSelect={songs.setSelection} list={list} playing={open} onPlay={(id) => onPlay(id, isCopy(id, open))}
        emptyText={emptyText} scrollKey={0} numbered={false} playlistId={null} reorderable={false} onRemove={() => file(null)}
        onDigit={(n) => { const key = keys[n - 1]; if (key && places.has(key)) file({ playlistId: key }); }} onLetter={() => typeHere.current?.focus()} />
      <Matches song={selected.length === 1 ? songOf(selected[0]!) : undefined} open={open} playing={playing} onPlayOrPause={onPlayOrPause} />
    </>
  );
}
