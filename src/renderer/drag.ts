// What is being dragged. Browsers hide a drag's data until it is dropped, so it is kept here as well.

import { useState, type DragEvent } from 'react';
import type { Playlist } from '../shared/library.ts';

export interface TrackDrag {
  kind: 'tracks';
  ids: string[];
  from: { playlistId: string; entryIds: string[] } | null; // their places in the open playlist
}
export type Drag = { kind: 'playlist'; playlist: Playlist } | TrackDrag;

let current: Drag | null = null;

export function dragSource(what: () => Drag, label: () => string, effect: 'move' | 'copyMove') {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      current = what();
      e.dataTransfer.effectAllowed = effect;
      e.dataTransfer.setData('text/plain', label());
    },
    onDragEnd: () => { current = null; },
  };
}

/** `copies` says whether dropping would add instead of move, which shows in the mouse pointer. */
export function useDropTarget(accepts: (drag: Drag) => boolean, onDrop: (drag: Drag, copy: boolean) => void, copies: (drag: Drag, ctrl: boolean) => boolean = () => false) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (!current || !accepts(current)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = copies(current, e.ctrlKey) ? 'copy' : 'move';
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        if (current && accepts(current)) onDrop(current, copies(current, e.ctrlKey));
        current = null;
      },
    },
  };
}
