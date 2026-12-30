import { useMemo, useState } from 'react';
import type { LibraryState, Playlist } from '../shared/library.ts';
import { isFolder, isPlaylist, isProtected, type View } from '../shared/tracks.ts';
import { classes } from './classes.ts';
import { dragSource, useDropTarget } from './drag.ts';
import type { Edit } from './useLibrary.ts';

const FIXED = [['all', 'All tracks'], ['loose', 'Not in any playlist'], ['dupes', 'Possible duplicates']] as const;

interface Props {
  lib: LibraryState;
  view: View;
  onView: (view: View) => void;
  onMenu: (playlist: Playlist, x: number, y: number) => void;
  edit: Edit;
}

export function PlaylistTree({ lib, view, onView, onMenu, edit }: Props) {
  const [closed, setClosed] = useState(() => new Set(JSON.parse(localStorage.getItem('closedFolders') || '[]') as string[]));
  const { counts, children } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of lib.entries) counts.set(e.playlistId, (counts.get(e.playlistId) ?? 0) + 1);
    return { counts, children: Map.groupBy(lib.playlists, (p) => p.parentId) };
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
      <Node key={p.id} playlist={p} depth={depth} open={open} count={counts.get(p.id) ?? 0} edit={edit}
        on={view.kind === 'playlist' && view.id === p.id}
        onOpen={() => (isFolder(p) ? toggle(p.id) : onView({ kind: 'playlist', id: p.id }))}
        onMenu={(x, y) => onMenu(p, x, y)} />,
      open && branch(p.id, depth + 1),
    ];
  });

  return (
    <div id="tree">
      {FIXED.map(([kind, name]) => (
        <button key={kind} className={classes('node', view.kind === kind && 'on')} onClick={() => onView({ kind })}>
          <span className="name">{name}</span>
        </button>
      ))}
      <div className="group">Playlists</div>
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
  onMenu: (x: number, y: number) => void;
  edit: Edit;
}

function Node({ playlist: p, depth, open, on, count, onOpen, onMenu, edit }: NodeProps) {
  const folder = isFolder(p);
  const drop = useDropTarget(
    (drag) => (drag.kind === 'tracks' ? isPlaylist(p) && !isProtected(p) : drag.playlist.id !== p.id),
    (drag) => {
      if (drag.kind === 'tracks') void edit('addTracks', { playlistId: p.id, contentIds: drag.ids });
      else if (folder) void edit('movePlaylist', { id: drag.playlist.id, parentId: p.id });
      else void edit('movePlaylist', { id: drag.playlist.id, parentId: p.parentId, beforeId: p.id });
    },
  );
  return (
    <button className={classes('node', on && 'on', drop.over && 'drop')} title={p.name} style={{ paddingLeft: 8 + depth * 14 }}
      aria-expanded={folder ? open : undefined} onClick={onOpen}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY); }}
      {...dragSource(() => ({ kind: 'playlist', playlist: p }), () => p.name, 'move')} draggable={!isProtected(p)} {...drop.handlers}>
      <span className="arrow">{folder ? (open ? '▾' : '▸') : ''}</span>
      <span className="name">{p.name}</span>
      {!folder && <span className="n">{count}</span>}
    </button>
  );
}
