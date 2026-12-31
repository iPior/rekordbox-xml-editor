import { useState, type ReactNode } from 'react';
import type { FoundFile, MissingReport, MissingTrack } from '../shared/library.ts';
import { useBusy } from './useBusy.ts';
import type { Edit } from './useLibrary.ts';

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
const nameOf = (t: MissingTrack) => [t.title || 'Untitled', t.artist].filter(Boolean).join(' - ');
const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

interface Props {
  report: MissingReport | null; // null: still looking. Must be given a new key when it changes
  lists: ReactNode; // the buttons that switch between the lists
  edit: Edit;
  say: (text: string) => void;
}

export function MissingFiles({ report, lists, edit, say }: Props) {
  const { tracks, offline } = report ?? { tracks: [], offline: 0 };
  // A track that is in no playlist and whose file already belongs to another track has nothing to gain.
  const worthFixing = (t: MissingTrack) => t.playlists.length > 0 || !t.options[0]?.contentId;
  const fixable = tracks.filter((t) => t.options.length && worthFixing(t));
  const unused = tracks.filter((t) => t.options.length && !worthFixing(t));
  const lost = tracks.filter((t) => !t.options.length);
  const others = [
    ...unused.map((t) => ({ t, why: 'Not in any playlist, and its file is already in your library as another track' })),
    ...lost.map((t) => ({ t, why: 'No file with the same name and size was found' })),
  ];

  // Tracks that would lose something start unticked.
  const [ticked, setTicked] = useState(() => new Set(fixable.filter((t) => !t.options[0]?.extras.length).map((t) => t.id)));
  const [paths, setPaths] = useState(new Map<string, string>()); // track -> chosen file, if not the first
  const [busy, run] = useBusy();

  const chosen = (t: MissingTrack) => t.options.find((o) => o.path === paths.get(t.id)) ?? t.options[0];
  const tick = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    setTicked(next);
  };
  const reconnect = async () => {
    const items = fixable.flatMap((t) => {
      const file = ticked.has(t.id) && chosen(t);
      return file ? [{ id: t.id, path: file.path }] : [];
    });
    if (await run(() => edit('reconnectTracks', { items }))) say('Added to your changes. Review them to save to the library.');
  };

  return (
    <>
      <div className="bar">
        {lists}
        <span className="grow" />
        {fixable.length > 0 && (
          <>
            <button id="missing-none" disabled={busy || !ticked.size} onClick={() => setTicked(new Set())}>Untick all</button>
            <button id="reconnect" className="line" disabled={busy || !ticked.size} onClick={() => void reconnect()}>
              {`Reconnect ${count(ticked.size, 'track')}`}
            </button>
          </>
        )}
      </div>
      <p id="missing-summary" className="hint">
        {!report ? 'Looking for the files…' : [
          !tracks.length ? 'Every track has its file.' : `${count(tracks.length, 'track')} can't find the music file.`,
          fixable.length ? `The same file is in another folder for the ${fixable.length === 1 ? 'one' : fixable.length.toLocaleString()} below.` : '',
          offline ? `${count(offline, 'track')} not checked, because the drive isn't connected.` : '',
        ].filter(Boolean).join(' ')}
      </p>
      <div id="missing" className="scroll">
        {fixable.length > 0 && (
          <ul id="missing-list">
            {fixable.map((t) => (
              <Fix key={t.id} track={t} file={chosen(t)} ticked={ticked.has(t.id)} onTick={(on) => tick(t.id, on)}
                onChoose={(path) => setPaths(new Map(paths).set(t.id, path))} />
            ))}
          </ul>
        )}
        {others.length > 0 && (
          <>
            {fixable.length > 0 && <h2>{`${count(others.length, 'other track')} with nothing to fix here`}</h2>}
            <ul id="missing-rest">{others.map(({ t, why }) => <li key={t.id}>{nameOf(t)}<small>{`${t.file}. ${why}.`}</small></li>)}</ul>
          </>
        )}
      </div>
    </>
  );
}

interface FixProps {
  track: MissingTrack;
  file: FoundFile | undefined;
  ticked: boolean;
  onTick: (on: boolean) => void;
  onChoose: (path: string) => void;
}

function Fix({ track: t, file, ticked, onTick, onChoose }: FixProps) {
  if (!file) return null;
  const choice = t.options.length > 1;
  const note = (choice ? '' : `Now in ${folderOf(file.file)}. `)
    + (file.contentId ? `Already in your library, so ${t.playlists.join(', ')} will use that track.` : 'This track will use that file.')
    + (file.extras.length ? ` The broken track has ${file.extras.join(' and ')} that the other one doesn't.` : '');
  return (
    <li>
      <label>
        <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
        <span>
          {nameOf(t)}
          <small>{`Was in ${folderOf(t.file)}`}</small>
          {choice && (
            <select aria-label={`File for ${t.title}`} value={file.path} onChange={(e) => onChoose(e.target.value)}>
              {t.options.map((o) => <option key={o.path} value={o.path}>{folderOf(o.file)}</option>)}
            </select>
          )}
          <small className={file.extras.length ? 'warning' : ''}>{note}</small>
        </span>
      </label>
    </li>
  );
}
