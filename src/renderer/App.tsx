import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { fileOfId, type Playlist } from '../shared/library.ts';
import type { FileTarget } from '../shared/messages.ts';
import { fitSelection, NOTHING, selectAfter } from '../shared/selection.ts';
import { columnsOf } from '../shared/settings.ts';
import {
  canReorder, defaultSort, entriesIn, indexTracks, isFiltering, isFolder, isPlaylist, isProtected, listRows, NO_FILTERS, pathOf,
  type Filters, type Row, type Sort, type View,
} from '../shared/tracks.ts';
import { AskDialog, type Question } from './AskDialog.tsx';
import { BackupsDialog } from './BackupsDialog.tsx';
import { classes } from './classes.ts';
import { Cleanup, type CleanupList } from './Cleanup.tsx';
import type { TrackDrag } from './drag.ts';
import { Inbox } from './Inbox.tsx';
import { Inspector } from './Inspector.tsx';
import { MoveTo } from './MoveTo.tsx';
import { Notices } from './Notices.tsx';
import { PendingDialog } from './PendingDialog.tsx';
import { Player } from './Player.tsx';
import { PlaylistMenu, type MenuState } from './PlaylistMenu.tsx';
import { PlaylistTree } from './PlaylistTree.tsx';
import { SettingsDialog } from './SettingsDialog.tsx';
import { Sync } from './Sync.tsx';
import { Toolbar } from './Toolbar.tsx';
import { TrackList } from './TrackList.tsx';
import { useLibrary } from './useLibrary.ts';
import { usePlayer } from './usePlayer.ts';
import { useSettings } from './useSettings.ts';
import { useSongs } from './useSongs.ts';

const ALL: View = { kind: 'all' };
const NO_ROWS: Row[] = [];
const SCREENS = [['library', 'Library'], ['inbox', 'Inbox'], ['sync', 'Sync'], ['cleanup', 'Cleanup']] as const;
type Screen = (typeof SCREENS)[number][0];

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

export function App() {
  const { lib, libraries, backups, toast, say, call, edit } = useLibrary();
  const [settings, changeSettings] = useSettings();
  const player = usePlayer(say);
  const [screen, setScreen] = useState<Screen>('library');
  const [cleanupList, setCleanupList] = useState<CleanupList>('copies');
  const [wantedView, setWantedView] = useState(ALL);
  const [sort, setSort] = useState<Sort>(defaultSort(ALL));
  const [wantedFilters, setFilters] = useState(NO_FILTERS);
  const [wantedSelection, setSelection] = useState(NOTHING);
  const [scrollKey, setScrollKey] = useState(0);
  const [dialog, setDialog] = useState<'pending' | 'backups' | 'settings' | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // An edit or another library can take away what was open, filtered on or selected.
  const view = lib && 'id' in wantedView && !lib.playlists.some((p) => p.id === wantedView.id) ? ALL : wantedView;
  if (view !== wantedView) setWantedView(view);
  const keys = useMemo(() => [...new Set(lib?.tracks.map((t) => t.key).filter((k) => !!k) as string[])]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [lib]);
  const filters = lib && wantedFilters.key && !keys.includes(wantedFilters.key) ? { ...wantedFilters, key: '' } : wantedFilters;
  if (filters !== wantedFilters) setFilters(filters);

  const index = useMemo(() => lib && indexTracks(lib), [lib]);
  const rows = useMemo(() => (lib && index ? listRows(lib, index, view, filters, sort) : NO_ROWS), [lib, index, view, filters, sort]);
  const selection = useMemo(() => fitSelection(wantedSelection, rows), [wantedSelection, rows]);
  if (selection !== wantedSelection) setSelection(selection);

  const selectedRows = useMemo(() => rows.filter((r) => selection.keys.has(r.key)), [rows, selection]);
  // A playlist can hold the same track twice.
  const tracks = useMemo(() => [...new Map(selectedRows.map((r) => [r.t.id, r.t])).values()], [selectedRows]);

  const openPlaylist = view.kind === 'playlist' ? lib?.playlists.find((p) => p.id === view.id) : undefined;
  const editable = openPlaylist && isPlaylist(openPlaylist) && !isProtected(openPlaylist) ? openPlaylist.id : null;
  // The folder is left out where it would say the same on every row.
  const manyFolders = useMemo(() => {
    if (!lib || !index || !('id' in view)) return true;
    const entries = view.kind === 'folder' ? entriesIn(lib, view.id) : lib.entries.filter((e) => e.playlistId === view.id);
    return new Set(entries.map((e) => index.byId.get(e.contentId)?.folder)).size > 1;
  }, [lib, index, view]);
  const columns = columnsOf(settings, settings.view === 'compact' ? 'compact' : 'list').filter((c) => c !== 'folder' || manyFolders);

  const path = lib ? pathOf(lib, view) : [];
  const place = path.at(-1)?.name ?? '';
  const current = libraries.find((l) => l.current);
  const changes = lib?.pending.length ?? 0;

  const [numbered, setNumbered] = useState<string[]>([]);
  const sorting = { lib, dir: current?.dir, keys: numbered, onKeys: setNumbered, call, say };
  const inbox = useSongs('inbox', 'title', { ...sorting, active: screen === 'inbox' });
  const inLeftovers = screen === 'cleanup' && cleanupList === 'leftover';
  const leftovers = useSongs('leftovers', 'folder', { ...sorting, active: inLeftovers });
  const songList = screen === 'inbox' ? inbox : inLeftovers ? leftovers : null;

  // The song that is open stops with its library, or when an edit takes it out.
  const { stop } = player;
  const song = (player.id && (index?.byId.get(player.id) ?? inbox.tracks.get(player.id) ?? leftovers.tracks.get(player.id))) || null;
  const gone = !!player.id && !!index && !song;
  useEffect(() => { if (gone) stop(); }, [gone, stop]);
  useEffect(() => stop, [current?.dir, stop]);
  const play = (id: string, same = false) => {
    const { currentTime } = player.audio;
    if (index?.byId.get(id)?.spotify) say('Spotify tracks can only be played in rekordbox.', true);
    else player.play(id, (length) => (same ? currentTime : (length * settings.startAt) / 100));
  };
  const firstSelected = screen === 'library' ? tracks[0]?.id : songList?.selected[0];
  const playOrPause = () => {
    if (song) player.toggle();
    else if (firstSelected) play(firstSelected);
  };

  const playOrPauseTrack = (id: string, same: boolean) => (id === song?.id ? player.toggle() : play(id, same));

  const openView = (next: View) => {
    setScreen('library');
    setWantedView(next);
    setSort(defaultSort(next));
    setSelection(NOTHING);
    setScrollKey((n) => n + 1);
  };
  const changeFilters = (next: Filters) => {
    setFilters(next);
    setScrollKey((n) => n + 1);
  };
  const chooseLibrary = (dir: string | null) => {
    setDialog(null);
    setWantedView(ALL);
    setSelection(NOTHING);
    void (dir == null ? call('chooseLibrary', undefined) : call('switchLibrary', { dir }));
  };
  const removeSelected = () => {
    if (editable) void edit('removeTracks', { playlistId: editable, entryIds: selectedRows.map((r) => r.key) });
  };

  /** Files songs from the inbox or leftover files, or removes them. When one of them was open in the player, the next one starts. */
  const fileSongs = async (ids: string[], to: FileTarget | null) => {
    if (!songList) return;
    const listening = !!song && ids.some((id) => {
      const { copies = [], versions = [] } = songList.songOf(id) ?? {};
      return id === song.id || [...copies, ...versions].some((m) => m.id === song.id);
    });
    const next = await songList.file(ids, to);
    if (next && listening) play(next);
  };

  /** Puts tracks in a playlist, and takes them out of the open one unless they are only being added. */
  const file = async ({ ids, from }: TrackDrag, playlistId: string, copy: boolean) => {
    if (ids.some(fileOfId)) return fileSongs(ids, { playlistId });
    const name = lib?.playlists.find((p) => p.id === playlistId)?.name ?? '';
    if (!from || copy) {
      if (await edit('addTracks', { playlistId, contentIds: ids })) say(`Added to "${name}".`);
      return;
    }
    // The next track gets selected, so a whole list can be filed one after another.
    const moving = new Set(from.entryIds);
    const next = selectAfter(rows, moving).selection;
    if (!await edit('moveTracks', { ...from, toId: playlistId })) return;
    say(`Moved ${plural(ids.length, 'track')} to "${name}".`);
    setSelection(next);
  };

  const closeDialogs = () => setDialog(null);
  const done = (message: string) => {
    closeDialogs();
    say(message);
  };

  const askForNew = (folder: boolean, parentId?: string) => setQuestion({
    title: folder ? 'New folder' : 'New playlist',
    onAnswer: (name) => void edit('createPlaylist', { name, folder, parentId }),
  });
  const closeMenu = useCallback(() => setMenu(null), []);
  const showMenu = (p: Playlist, x: number, y: number) => {
    const parentId = isFolder(p) ? p.id : p.parentId;
    const rename = () => setQuestion({
      title: 'Rename',
      value: p.name,
      onAnswer: (name) => { if (name !== p.name) void edit('renamePlaylist', { id: p.id, name }); },
    });
    const items: MenuState['items'] = [];
    if (!isProtected(p)) items.push(['Rename', rename]);
    if (!isProtected(p) && p.parentId !== 'root') items.push(['Move to top level', () => void edit('movePlaylist', { id: p.id, parentId: 'root' })]);
    items.push(['New playlist here', () => askForNew(false, parentId)], ['New folder here', () => askForNew(true, parentId)]);
    if (!isProtected(p)) items.push(['Delete', () => void edit('deletePlaylist', { id: p.id })]);
    setMenu({ x, y, items });
  };

  const onShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (!lib || document.querySelector('dialog[open]')) return;
    const command = e.ctrlKey || e.metaKey;
    const inside = (selector: string) => e.target instanceof Element && !!e.target.closest(selector);
    const typing = inside('input, textarea, select');
    if (command && e.key === 'f' && screen === 'library') {
      e.preventDefault();
      searchBox.current?.select();
    }
    if (command && e.key === 'z' && !typing && lib.pending.length) void call('undo', undefined);
    if (typing || e.defaultPrevented || e.altKey) return;
    if (e.key === ' ' && !inside('button')) {
      e.preventDefault();
      if (!e.repeat) playOrPause();
    } else if (song && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      player.seek(player.audio.currentTime + (e.key === 'ArrowLeft' ? -settings.skip : settings.skip));
    }
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onShortcut(e);
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, []);

  const emptyText = !lib ? 'No library is open. Connect the drive it is on, or choose a folder in Settings.'
    : isFiltering(filters) ? 'No tracks match these filters.'
      : view.kind === 'playlist' ? 'This playlist is empty. Drag tracks onto its name to add them.' : 'Nothing here.';

  return (
    <>
      <header>
        <div role="tablist" aria-label="Screens">
          {SCREENS.map(([key, name]) => (
            <button key={key} role="tab" aria-selected={screen === key} onClick={() => setScreen(key)}>{name}</button>
          ))}
        </div>
        <span className="grow" />
        <button id="undo" disabled={!changes} title={lib?.pending.at(-1)} onClick={() => void call('undo', undefined)}>Undo</button>
        <button id="show-pending" disabled={!changes} className={classes(changes > 0 && 'primary')} onClick={() => setDialog('pending')}>
          {changes ? `Review ${plural(changes, 'change')}` : 'No changes'}
        </button>
        <button id="show-settings" onClick={() => setDialog('settings')}>Settings</button>
      </header>
      <div className="bar">
        <nav id="path" aria-label="Path">
          {screen !== 'library' ? <span>{SCREENS.find(([key]) => key === screen)?.[1]}</span> : path.map((p, i) => [
            i > 0 && <span key={`${p.name} ${i}`} className="dim" aria-hidden="true">›</span>,
            <button key={i} onClick={() => openView(p.view)}>{p.name}</button>,
          ])}
        </nav>
        {screen === 'library' && (
          <input id="search" type="search" placeholder={place ? `Search ${place}` : 'Search'} aria-label="Search" title="Title, artist, album, genre, comment and tags"
            ref={searchBox} value={filters.search} onChange={(e) => changeFilters({ ...filters, search: e.target.value })} />
        )}
      </div>
      <Notices lib={lib} libraries={libraries} onReload={() => void call('refresh', undefined)} />
      <main>
        <nav id="side" aria-label="Playlists">
          {lib ? <PlaylistTree lib={lib} view={screen === 'library' ? view : null} onView={openView} onMenu={showMenu} edit={edit}
            onFile={(drag, id, copy) => void file(drag, id, copy)} /> : <div id="tree" />}
          <div className="new">
            <button id="new-playlist" disabled={!lib} onClick={() => askForNew(false)}>New playlist</button>
            <button id="new-folder" disabled={!lib} onClick={() => askForNew(true)}>New folder</button>
          </div>
        </nav>
        <section className="screen" aria-label="Library" hidden={screen !== 'library'}>
          <Toolbar filters={filters} keys={keys} settings={settings} onFilter={changeFilters} onSettings={changeSettings}>
            {lib && (
              <MoveTo id="move-to" lib={lib} from={editable} disabled={!tracks.length} onPick={(id, copy) => void file({
                kind: 'tracks', ids: tracks.map((t) => t.id), from: editable ? { playlistId: editable, entryIds: selectedRows.map((r) => r.key) } : null,
              }, id, copy)} />
            )}
          </Toolbar>
          <div className="split-view">
            <TrackList list={list} rows={rows} view={settings.view} columns={columns} sort={sort} onSort={setSort} selection={selection} onSelect={setSelection}
              playing={song?.id ?? null} onPlay={play} emptyText={emptyText} scrollKey={scrollKey} numbered={view.kind === 'playlist'} playlistId={editable}
              reorderable={!!editable && canReorder(view, sort, filters)} onRemove={editable ? removeSelected : undefined}
              onDigit={(value) => { if (value <= 5) void edit('setTrackField', { contentIds: tracks.map((t) => t.id), field: 'rating', value }); }}
              onReorder={(entryIds, beforeId) => { if (editable) void edit('reorderTracks', { playlistId: editable, entryIds, beforeId }); }} />
            {settings.details && (
              <aside id="inspector" aria-label="Details">
                {lib && index && (
                  <Inspector lib={lib} tracks={tracks} tagsOf={index.tagsOf} onRemove={editable ? removeSelected : null} edit={edit}
                    onNewTag={(category) => setQuestion({
                      title: `New tag in ${category.name}`,
                      onAnswer: (name) => void edit('createTag', { name, categoryId: category.id }),
                    })} />
                )}
              </aside>
            )}
          </div>
        </section>
        {lib && <Inbox active={screen === 'inbox'} lib={lib} inbox={inbox} view={settings.view} open={song?.id ?? null} playing={player.playing ? song?.id ?? null : null}
          onChooseFolder={() => void call('chooseInbox', undefined).then(inbox.reload)} onFile={(ids, to) => void fileSongs(ids, to)} onPlay={play} onPlayOrPause={playOrPauseTrack} />}
        {lib && <Sync key={`sync ${current?.dir}`} active={screen === 'sync'} lib={lib} call={call} edit={edit} say={say} />}
        {lib && <Cleanup key={current?.dir} active={screen === 'cleanup'} lib={lib} list={cleanupList} onList={setCleanupList} leftovers={leftovers} view={settings.view}
          open={song?.id ?? null} playing={player.playing ? song?.id ?? null : null}
          onFile={(ids, to) => void fileSongs(ids, to)} onPlay={play} onPlayOrPause={playOrPauseTrack} call={call} edit={edit} say={say} />}
      </main>
      <Player player={player} track={song} skip={settings.skip} onPlay={firstSelected ? () => play(firstSelected) : null} />
      <footer id="status">
        {lib && screen === 'library' && (
          <>
            <span id="count">{plural(rows.length, 'track')}</span>
            {selection.keys.size > 0 && <span>{`${selection.keys.size.toLocaleString()} selected`}</span>}
          </>
        )}
        {songList && (
          <>
            <span>{plural(songList.rows.length, 'song')}</span>
            {songList.selected.length > 0 && <span>{`${songList.selected.length.toLocaleString()} selected`}</span>}
          </>
        )}
        <span className="grow" />
        {lib && screen === 'library' && (
          <span>{editable ? 'Drag tracks onto a playlist to move them. Hold Ctrl to keep them here too.' : 'Drag tracks onto a playlist to add them.'}</span>
        )}
        <span>{current?.dir}</span>
      </footer>
      <PendingDialog open={dialog === 'pending'} lib={lib} libraries={libraries} call={call} onClose={closeDialogs} onDone={done} />
      <BackupsDialog open={dialog === 'backups'} backups={backups} hasPending={changes > 0} call={call} onClose={closeDialogs} onDone={done} />
      <SettingsDialog open={dialog === 'settings'} settings={settings} libraries={libraries} canRestore={!!lib} onChange={changeSettings}
        onLibrary={chooseLibrary} onBackups={() => setDialog('backups')} onClose={() => setDialog((d) => (d === 'settings' ? null : d))} />
      <AskDialog question={question} onClose={() => setQuestion(null)} />
      <PlaylistMenu menu={menu} onClose={closeMenu} />
      <datalist id="genres">{lib?.genres.map((g) => <option key={g} value={g} />)}</datalist>
      <div id="toast" role="alert" className={toast?.bad ? 'bad' : ''} hidden={!toast}>{toast?.text}</div>
    </>
  );
}
