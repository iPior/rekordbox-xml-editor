import { useMemo, useState } from 'react';
import { inboxFile, type LibraryState, type Playlist } from '../shared/library.ts';
import { entriesIn, isFolder, isPlaylist, isProtected, type View } from '../shared/tracks.ts';
import { classes } from './classes.ts';
import { dragSource, useDropTarget, type TrackDrag } from './drag.ts';
import type { Edit } from './useLibrary.ts';

const FIXED = [['all', 'All tracks'], ['loose', 'Not in any playlist']] as const;

interface Props {
  lib: LibraryState;
  view: View | null; // null: something else is open
  onView: (view: View) => void;
  onMenu: (playlist: Playlist, x: number, y: number) => void;
  onFile: (tracks: TrackDrag, playlistId: string, copy: boolean) => void;
  edit: Edit;
}

export function PlaylistTree({ lib, view, onView, onMenu, onFile, edit }: Props) {
  const [closed, setClosed] = useState(() => new Set(JSON.parse(localStorage.getItem('closedFolders') || '[]') as string[]));
  const { counts, children, loose } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of lib.entries) counts.set(e.playlistId, (counts.get(e.playlistId) ?? 0) + 1);
    const tracks = new Set(lib.tracks.map((t) => t.id));
    const used = (entries: LibraryState['entries']) => new Set(entries.map((e) => e.contentId).filter((id) => tracks.has(id))).size;
    for (const p of lib.playlists) if (isFolder(p)) counts.set(p.id, used(entriesIn(lib, p.id))); // a track counts once
    return { counts, children: Map.groupBy(lib.playlists, (p) => p.parentId), loose: tracks.size - used(lib.entries) };
  }, [lib]);

  const toggle = (id: string) => {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    localStorage.setItem('closedFolders', JSON.stringify([...next]));
    setClosed(next);
  };

  const branch = (parentId: string, depth: number): React.ReactNode => children.get(parentId)?.map((p) => {
    const open = isFolder(p) && !closed.has(p.id);
    return [
      <Node key={p.id} playlist={p} depth={depth} open={open} count={counts.get(p.id) ?? 0} edit={edit} onFile={onFile}
        on={!!view && 'id' in view && view.id === p.id} onToggle={() => toggle(p.id)}
        onOpen={() => onView({ kind: isFolder(p) ? 'folder' : 'playlist', id: p.id })}
        onMenu={(x, y) => onMenu(p, x, y)} />,
      open && branch(p.id, depth + 1),
    ];
  });

  return (
    <div id="tree">
      {FIXED.map(([kind, name]) => (
        <div key={kind} className="node">
          <span className="arrow" />
          <button className={classes('open', view?.kind === kind && 'current')} onClick={() => onView({ kind })}>
            <span className="name">{name}</span>
            <span className="dim">{kind === 'all' ? lib.tracks.length : loose}</span>
          </button>
        </div>
      ))}
      {branch('root', 0)}
    </div>
  );
}

interface NodeProps {
  playlist: Playlist;
  depth: number;
  open: boolean;
  on: boolean;
  count: number;
  onOpen: () => void;
  onToggle: () => void;
  onMenu: (x: number, y: number) => void;
  onFile: Props['onFile'];
  edit: Edit;
}

function Node({ playlist: p, depth, open, on, count, onOpen, onToggle, onMenu, onFile, edit }: NodeProps) {
  const folder = isFolder(p);
  const drop = useDropTarget(
    (drag) => (drag.kind === 'tracks' ? isPlaylist(p) && !isProtected(p) && drag.from?.playlistId !== p.id : drag.playlist.id !== p.id),
    (drag, copy) => {
      if (drag.kind === 'tracks') onFile(drag, p.id, copy);
      else if (folder) void edit('movePlaylist', { id: drag.playlist.id, parentId: p.id });
      else void edit('movePlaylist', { id: drag.playlist.id, parentId: p.parentId, beforeId: p.id });
    },
    (drag, ctrl) => drag.kind === 'tracks' && !inboxFile(drag.ids[0] ?? '') && (ctrl || !drag.from),
  );
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (folder && e.key === (open ? 'ArrowLeft' : 'ArrowRight')) {
      e.preventDefault(); // or it would skip through the song as well
      onToggle();
    }
  };
  return (
    <div className="node" style={{ paddingLeft: depth * 14 }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY); }} {...drop.handlers}>
      {folder ? <button className="arrow" tabIndex={-1} aria-label={`${open ? 'Close' : 'Open'} ${p.name}`} onClick={onToggle}>{open ? '▾' : '▸'}</button>
        : <span className="arrow" />}
      <button className={classes('open', on && 'current', drop.over && 'drop')} title={p.name} aria-expanded={folder ? open : undefined}
        onClick={onOpen} onDoubleClick={folder ? onToggle : undefined} onKeyDown={onKeyDown}
        {...dragSource(() => ({ kind: 'playlist', playlist: p }), () => p.name, 'move')} draggable={!isProtected(p)}>
        <span className="name">{p.name}</span>
        <span className="dim">{count}</span>
      </button>
    </div>
  );
}
