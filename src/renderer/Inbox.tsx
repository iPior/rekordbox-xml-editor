import { useEffect, useMemo, useRef } from 'react';
import { inboxId, type InboxMatch, type InboxReport, type LibraryState } from '../shared/library.ts';
import type { FileTarget } from '../shared/messages.ts';
import type { ListView } from '../shared/settings.ts';
import { clock } from '../shared/tracks.ts';
import { MoveTo } from './MoveTo.tsx';
import { TrackList, type ListColumn } from './TrackList.tsx';
import type { InboxState } from './useInbox.ts';

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function summary(report: InboxReport | null): string {
  if (!report) return 'Looking in your inbox…';
  if (!report.root) return 'Choose your music folder under Sync first. Songs are moved from the inbox to the folders in it.';
  if (!report.folder) return 'Choose the folder your downloads go in. Sort them here, and they move to the folder and playlist you pick.';
  if (!report.connected) return 'Your inbox or music folder was not found. Connect the drive it is on, or choose another folder.';
  return [
    !report.places.length ? 'None of your folders go with a playlist yet. Link them under Sync first.'
      : report.songs.length ? 'Press a number, or type where a song goes. Delete removes it. Files move when you apply your changes.' : 'Everything is sorted.',
    report.unsupported ? `${count(report.unsupported, 'file')} left out, because only MP3, FLAC, WAV and AIFF can be added.` : '',
  ].filter(Boolean).join(' ');
}

interface Props {
  active: boolean;
  lib: LibraryState;
  inbox: InboxState;
  view: ListView;
  open: string | null; // the track that is open in the player
  playing: string | null; // the track that is playing right now
  onFile: (ids: string[], to: FileTarget | null) => void; // null: remove them
  /** `same`: at the same place as the song that is open, to compare the two. */
  onPlay: (id: string, same: boolean) => void;
  onPlayOrPause: (id: string, same: boolean) => void;
}

export function Inbox({ active, lib, inbox, view, open, playing, onFile, onPlay, onPlayOrPause }: Props) {
  const { report, rows, selected, keys, list, songOf } = inbox;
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
  const one = selected.length === 1 ? songOf(selected[0]!) : undefined;
  const columns: ListColumn[] = ['artist', 'bpm', 'key', 'length', 'genre', ...(report?.songs.some((s) => s.dir) ? ['folder' as const] : []), 'format', 'match'];

  return (
    <section className="screen" aria-label="Inbox" hidden={!active}>
      <div className="bar">
        <MoveTo id="file-into" lib={lib} from={null} only={places} parents={parents} disabled={!selected.length} input={typeHere}
          onPick={(playlistId) => file({ playlistId })} onNew={(parent, name) => file({ parent, name })} onLeave={() => list.current?.focus()} />
        {keys.map((id, i) => (
          <button key={id} className="line" disabled={!selected.length} title={places.get(id)?.dir} onMouseDown={(e) => e.preventDefault()}
            onClick={() => file({ playlistId: id })}><span className="dim">{i + 1}</span> {names.get(id)}</button>
        ))}
        <span className="grow" />
        <button id="remove-songs" disabled={!selected.length} title="Delete. Moves the file to a _Removed folder next to your music" onMouseDown={(e) => e.preventDefault()}
          onClick={() => file(null)}>Remove</button>
      </div>
      <p id="inbox-summary" className="hint leaving">
        {summary(report)}
        <span className="group">
          <span>{report?.folder}</span>
          <button id="inbox-folder" className="line" disabled={!report?.root} onClick={() => void inbox.chooseFolder()}>Choose folder</button>
        </span>
      </p>
      <TrackList rows={rows} view={view === 'compact' ? 'compact' : 'list'} columns={columns} sort={inbox.sort} onSort={inbox.setSort}
        selection={inbox.selection} onSelect={inbox.setSelection} list={list} playing={open} onPlay={(id) => onPlay(id, isCopy(id, open))}
        emptyText={report?.folder && report.connected ? 'No songs in the inbox.' : ''} scrollKey={0} numbered={false} playlistId={null} reorderable={false} onRemove={() => file(null)}
        onDigit={(n) => { const id = keys[n - 1]; if (id) file({ playlistId: id }); }} onLetter={() => typeHere.current?.focus()} />
      {one && one.copies.length + one.versions.length > 0 && (
        <ul id="matches" aria-label="Songs like this one">
          {[...one.copies.map((c) => ({ c, copy: true })), ...one.versions.map((c) => ({ c, copy: false }))].map(({ c, copy }) => (
            <Match key={c.id} match={c} copy={copy} playing={playing === c.id} onPlay={() => onPlayOrPause(c.id, copy && open === inboxId(one.file))} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Match({ match: m, copy, playing, onPlay }: { match: InboxMatch; copy: boolean; playing: boolean; onPlay: () => void }) {
  return (
    <li>
      <button aria-label={`${playing ? 'Pause' : 'Play'} ${m.name}`} onMouseDown={(e) => e.preventDefault()} onClick={onPlay}>{playing ? 'Pause' : 'Play'}</button>
      <span className="kind">{copy ? 'Same song' : 'Another version'}</span>
      <span className="name" title={m.name}>{m.name}</span>
      <span className="dim">{[m.length ? clock(m.length) : '', m.inbox ? 'in the inbox too' : m.playlists.length ? `in ${m.playlists.join(', ')}` : 'in no playlist'].filter(Boolean).join(', ')}</span>
    </li>
  );
}
