import { useState, type KeyboardEvent, type Ref } from 'react';
import type { Library } from '../shared/library.ts';
import { findPlaylists } from '../shared/tracks.ts';
import { classes } from './classes.ts';

interface Props {
  id: string;
  lib: Library;
  from: string | null; // the playlist the tracks would leave
  disabled: boolean;
  onPick: (playlistId: string, copy: boolean) => void;
  /** For moving files: the playlists that have a folder, and the folders where a new one can be made. */
  only?: { has: (playlistId: string) => boolean };
  parents?: string[];
  onNew?: (parent: string, name: string) => void;
  input?: Ref<HTMLInputElement>;
  onLeave?: () => void; // Escape was pressed
}

/** Type part of a playlist's name and press Enter. Ctrl adds the tracks there without taking them out of this one. */
export function MoveTo({ id, lib, from, disabled, onPick, only, parents = [], onNew, input, onLeave }: Props) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const wanted = open && !disabled ? text.trim() : '';
  const found = findPlaylists(lib, wanted).filter((p) => p.id !== from && (!only || only.has(p.id))).slice(0, 8);
  const options = [
    ...found.map((p) => ({ key: p.id, name: p.name, where: p.parent, pick: (copy: boolean) => onPick(p.id, copy || !from) })),
    ...(wanted && onNew ? parents : []).map((dir) => ({ key: `new ${dir}`, name: `New folder "${wanted}"`, where: dir && `in ${dir}`, pick: () => onNew?.(dir, wanted) })),
  ];
  const pick = (option: (typeof options)[number], copy: boolean) => {
    setText('');
    option.pick(copy);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && options.length) {
      e.preventDefault();
      setAt((at + step + options.length) % options.length);
    } else if (e.key === 'Enter' && options[at]) pick(options[at], e.ctrlKey);
    else if (e.key === 'Escape') {
      setText('');
      onLeave?.();
    }
  };
  const label = from || only ? 'Move to' : 'Add to';
  return (
    <div className="move" onFocus={() => setOpen(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <input id={id} ref={input} role="combobox" aria-expanded={options.length > 0} aria-controls={`${id}-matches`} aria-label={`${label} playlist`}
        placeholder={`${label}…`} autoComplete="off" disabled={disabled} value={text}
        onChange={(e) => { setText(e.target.value); setAt(0); }} onKeyDown={onKeyDown} />
      {wanted && (
        <div id={`${id}-matches`} className="popup" role="listbox" aria-label="Playlists">
          {options.map((o, i) => (
            <button key={o.key} role="option" aria-selected={i === at} tabIndex={-1} className={classes(i === at && 'on')}
              onMouseDown={(e) => e.preventDefault()} onClick={(e) => pick(o, e.ctrlKey)}>
              {o.name} <span className="dim">{o.where}</span>
            </button>
          ))}
          {!options.length && <p className="dim">No playlist has that in its name.</p>}
        </div>
      )}
    </div>
  );
}
