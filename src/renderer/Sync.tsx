import { useEffect, useState } from 'react';
import type { LibraryState, SyncFolder, SyncReport, SyncSong } from '../shared/library.ts';
import { pathOf, isPlaylist, isProtected } from '../shared/tracks.ts';
import { classes } from './classes.ts';
import { useBusy } from './useBusy.ts';
import { send, type Call, type Edit } from './useLibrary.ts';

const LISTS = [['todo', 'To sync'], ['none', 'No playlist'], ['same', 'Up to date']] as const;
type List = (typeof LISTS)[number][0];

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const names = (list: string[]) => list.map((x) => `"${x}"`).join(', ');

/** What syncing does with a song. */
function describe(s: SyncSong): string {
  if (s.kind === 'moved') {
    return [`Moved here from ${s.was}. Keeps its cues.`, s.leaves.length ? `Taken out of ${names(s.leaves.map((p) => p.name))}.` : '',
      s.stays.length ? `Stays in ${names(s.stays)}.` : ''].filter(Boolean).join(' ');
  }
  if (s.kind === 'place') return 'In rekordbox, but not in this playlist.';
  return s.copy ? `New. A song with this file name is already in rekordbox, from ${s.copy}.` : 'New.';
}

const listOf = (f: SyncFolder): List => (!f.playlistId ? 'none' : f.songs.length ? 'todo' : 'same');

interface Props {
  active: boolean; // stays around while another tab is open, so choices aren't lost
  lib: LibraryState;
  call: Call;
  edit: Edit;
  say: (text: string, bad?: boolean) => void;
}

export function Sync({ active, lib, call, edit, say }: Props) {
  const [list, setList] = useState<List>('todo');
  const [report, setReport] = useState<SyncReport | null>(null);
  const [ticks, setTicks] = useState(new Map<string, boolean>()); // file -> ticked, where it was changed by hand
  const [looks, setLooks] = useState(0);
  const [busy, run] = useBusy();

  useEffect(() => { // again after every edit and undo, and after coming back from Explorer
    if (!active) return;
    let current = true;
    const load = async () => {
      const { result, error } = await send('compareFolders', undefined);
      if (!current) return;
      if (result) setReport(result);
      else say(error ?? '', true);
    };
    const again = () => void load();
    again();
    window.addEventListener('focus', again);
    return () => {
      current = false;
      window.removeEventListener('focus', again);
    };
  }, [active, lib, looks, say]);

  const folders = report?.folders ?? [];
  const todo = folders.filter((f) => listOf(f) === 'todo');
  // A copy, or a song for a playlist that is only a guess, starts unticked.
  const isTicked = (f: SyncFolder, s: SyncSong) => ticks.get(s.file) ?? (f.sure && !s.copy);
  const files = todo.flatMap((f) => f.songs.filter((s) => isTicked(f, s)).map((s) => s.file));
  const tick = (songs: SyncSong[], on: boolean) => setTicks(new Map([...ticks, ...songs.map((s) => [s.file, on] as const)]));

  const shown = folders.filter((f) => listOf(f) === list);
  const waiting = Map.groupBy(folders.flatMap((f) => f.waiting), (w) => w.playlist);
  const playlists = lib.playlists.filter((p) => isPlaylist(p) && !isProtected(p))
    .map((p) => ({ id: p.id, name: pathOf(lib, { kind: 'playlist', id: p.id }).slice(1).map((x) => x.name).join(' / ') }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const link = async (f: SyncFolder, playlistId: string) => {
    if (playlistId !== '?') await call('linkFolder', { dir: f.dir, playlistId });
    else if (await call('linkFolder', { dir: f.dir, playlistId: null })) { // the new one is found by its name
      await edit('createPlaylist', { name: f.dir.split('/').at(-1) ?? '', parentId: f.home });
    }
    setLooks((n) => n + 1);
  };
  const keep = async (playlistId: string, on: boolean) => {
    await call('keepInPlaylist', { playlistId, on });
    setLooks((n) => n + 1);
  };
  const sync = async () => {
    if (await run(() => call('sync', { files }))) say('Added to your changes. Review them to save to the library.');
  };
  const chooseFolder = async () => {
    await call('chooseMusicFolder', undefined);
    setLooks((n) => n + 1);
  };

  return (
    <section className="screen" aria-label="Sync" hidden={!active}>
      <div className="bar">
        <span className="group">
          {LISTS.map(([key, name]) => (
            <button key={key} className={classes(list === key && 'current')} aria-pressed={list === key} onClick={() => setList(key)}>
              {name} <span className="dim">{report && folders.filter((f) => listOf(f) === key).length}</span>
            </button>
          ))}
        </span>
        <span className="grow" />
        <span className="dim">{report?.root}</span>
        <button id="music-folder" className="line" disabled={busy} onClick={() => void chooseFolder()}>Choose folder</button>
        <button id="sync" className="line" disabled={busy || !files.length} onClick={() => void sync()}>
          {files.length ? `Sync ${count(files.length, 'song')}` : 'Sync'}
        </button>
      </div>
      <p id="sync-summary" className="hint">
        {!report ? 'Comparing your folders with your playlists…'
          : !report.root ? 'Choose the folder your music is in. Each folder inside it goes with a playlist.'
            : !report.connected ? `${report.root} was not found. Connect the drive it is on, or choose another folder.`
              : [
                list === 'none' ? 'Nothing happens to these until you pick a playlist for them.'
                  : list === 'same' ? 'Every song in these folders is in its playlist, or left alone.'
                    : todo.length ? 'New songs get their BPM, key and cover when you open rekordbox and let it analyze them.' : 'Your playlists match your folders.',
                ...[...waiting].map(([playlist, w]) => `${count(w.reduce((n, x) => n + x.count, 0), 'song')} left alone, because you still have to sort them out of ${playlist}.`),
                report.unsupported ? `${count(report.unsupported, 'file')} left out, because only MP3, FLAC, WAV and AIFF can be added.` : '',
              ].filter(Boolean).join(' ')}
      </p>
      {list === 'todo' && report?.leaving.map((p) => (
        <p key={p.id} className="hint leaving">
          {`${count(p.count, 'song')} moved out of the folder for ${p.name}${p.kept ? `, but ${p.count === 1 ? 'stays' : 'stay'} in the playlist.` : `, and will be taken out of the playlist.`}`}
          <button className="line" disabled={busy} onClick={() => void keep(p.id, !p.kept)}>{p.kept ? 'Take out' : 'Keep in playlist'}</button>
        </p>
      ))}
      <div className="scroll" id="folders">
        <ul>
          {shown.map((f) => {
            const on = f.songs.filter((s) => isTicked(f, s)).length;
            return (
              <li key={f.dir}>
                <div className="folder">
                  {f.songs.length > 0 && (
                    <input type="checkbox" aria-label={`All songs in ${f.name}`} checked={on === f.songs.length} disabled={busy}
                      ref={(box) => { if (box) box.indeterminate = on > 0 && on < f.songs.length; }} onChange={() => tick(f.songs, on < f.songs.length)} />
                  )}
                  <span className="name" title={f.name}>{f.name}</span>
                  <span className="dim">
                    {[count(f.files, 'file'), f.added && !f.playlistId ? `${f.added === f.files ? 'none' : `${f.added.toLocaleString()} not`} in rekordbox` : '',
                      f.duplicates ? count(f.duplicates, 'replaced duplicate') : '', ...f.waiting.map((w) => `${w.count} in ${w.playlist}`), f.sure ? '' : 'probably this playlist'].filter(Boolean).join(', ')}
                  </span>
                  <select aria-label={`Playlist for ${f.name}`} value={f.playlistId ?? ''} disabled={busy} onChange={(e) => void link(f, e.target.value)}>
                    <option value="">No playlist</option>
                    {!f.playlistId && f.dir && <option value="?">New playlist with this name</option>}
                    {playlists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                {f.songs.map((s) => (
                  <label key={s.file} className="song">
                    <input type="checkbox" checked={isTicked(f, s)} disabled={busy} onChange={(e) => tick([s], e.target.checked)} />
                    <span className="name" title={s.name}>{s.name}</span>
                    <span className="dim" title={describe(s)}>{describe(s)}</span>
                  </label>
                ))}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
