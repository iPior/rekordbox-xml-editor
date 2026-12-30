import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { fitSelection, NOTHING } from '../shared/selection.ts';
import { canReorder, defaultSort, indexTracks, isFiltering, listRows, NO_FILTERS, type Filters, type Row, type Sort, type View } from '../shared/tracks.ts';
import { FilterBar } from './FilterBar.tsx';
import { Header, Notices } from './Header.tsx';
import { Inspector } from './Inspector.tsx';
import { PlaylistTree } from './PlaylistTree.tsx';
import { TrackHead, TrackList } from './TrackList.tsx';
import { useLibrary } from './useLibrary.ts';

const ALL: View = { kind: 'all' };
const NO_ROWS: Row[] = [];

export function App() {
  const { lib, libraries, toast, call, edit } = useLibrary();
  const [wantedView, setWantedView] = useState(ALL);
  const [sort, setSort] = useState<Sort>(defaultSort(ALL));
  const [wantedFilters, setFilters] = useState(NO_FILTERS);
  const [wantedSelection, setSelection] = useState(NOTHING);
  const [scrollKey, setScrollKey] = useState(0);
  const searchBox = useRef<HTMLInputElement>(null);

  // An edit or another library can take away what was open, filtered on or selected.
  const view = lib && wantedView.kind === 'playlist' && !lib.playlists.some((p) => p.id === wantedView.id) ? ALL : wantedView;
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

  const openView = (next: View) => {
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
    setWantedView(ALL);
    setSelection(NOTHING);
    void (dir == null ? call('chooseLibrary', undefined) : call('switchLibrary', { dir }));
  };
  const removeSelected = () => {
    if (view.kind === 'playlist') void edit('removeTracks', { playlistId: view.id, entryIds: selectedRows.map((r) => r.key) });
  };

  const onShortcut = useEffectEvent((e: KeyboardEvent) => {
    const command = e.ctrlKey || e.metaKey;
    if (!lib || !command || document.querySelector('dialog[open]')) return;
    if (e.key === 'f') {
      e.preventDefault();
      searchBox.current?.select();
    }
    const typing = e.target instanceof Element && e.target.closest('input, textarea, select');
    if (e.key === 'z' && !typing && lib.pending.length) void call('undo', undefined);
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onShortcut(e);
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, []);

  const emptyText = !lib ? 'No library is open. Connect the drive it is on, or choose a folder above.'
    : isFiltering(filters) ? 'No tracks match these filters.'
      : view.kind === 'playlist' ? 'This playlist is empty. Drag tracks onto its name to add them.' : 'Nothing here.';

  return (
    <>
      <Header libraries={libraries} onChoose={chooseLibrary} />
      <Notices lib={lib} libraries={libraries} onReload={() => void call('refresh', undefined)} />
      <main>
        <nav aria-label="Playlists">
          {lib ? <PlaylistTree lib={lib} view={view} onView={openView} onMenu={() => {}} edit={edit} /> : <div id="tree" />}
        </nav>
        <section className="tracks">
          <FilterBar filters={filters} keys={keys} searchBox={searchBox} onChange={changeFilters}
            count={lib ? `${rows.length.toLocaleString()} track${rows.length === 1 ? '' : 's'}` : ''} />
          {lib ? <TrackHead sort={sort} onSort={setSort} /> : <div id="head" className="row head" />}
          <TrackList rows={rows} selection={selection} onSelect={setSelection} emptyText={emptyText} scrollKey={scrollKey}
            inPlaylist={view.kind === 'playlist'} reorderable={canReorder(view, sort, filters)} onRemove={removeSelected}
            onRate={(value) => void edit('setTrackField', { contentIds: tracks.map((t) => t.id), field: 'rating', value })}
            onReorder={(entryIds, beforeId) => {
              if (view.kind === 'playlist') void edit('reorderTracks', { playlistId: view.id, entryIds, beforeId });
            }} />
        </section>
        <aside id="inspector" aria-label="Selected tracks">
          {lib && index && (
            <Inspector lib={lib} tracks={tracks} tagsOf={index.tagsOf} onRemove={removeSelected} onNewTag={() => {}} edit={edit}
              openPlaylist={view.kind === 'playlist' ? lib.playlists.find((p) => p.id === view.id) : undefined} />
          )}
        </aside>
      </main>
      <datalist id="genres">{lib?.genres.map((g) => <option key={g} value={g} />)}</datalist>
      <div id="toast" role="alert" className={toast?.bad ? 'bad' : ''} hidden={!toast}>{toast?.text}</div>
    </>
  );
}
