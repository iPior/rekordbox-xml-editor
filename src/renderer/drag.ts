// What is being dragged. Browsers hide a drag's data until it is dropped, so it is kept here as well.

import { useState, type DragEvent } from 'react';
import type { Playlist } from '../shared/library.ts';

export type Drag =
  | { kind: 'playlist'; playlist: Playlist }
  | { kind: 'tracks'; ids: string[]; entries: string[] | null }; // entries: their places in the open playlist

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

export function useDropTarget(accepts: (drag: Drag) => boolean, onDrop: (drag: Drag) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (!current || !accepts(current)) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        if (current && accepts(current)) onDrop(current);
        current = null;
      },
    },
  };
}

export const classes = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');
