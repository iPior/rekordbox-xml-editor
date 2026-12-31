import { useState, type KeyboardEvent } from 'react';
import type { Library } from '../shared/library.ts';
import { findPlaylists } from '../shared/tracks.ts';
import { classes } from './classes.ts';

interface Props {
  lib: Library;
  from: string | null; // the playlist the tracks would leave
  disabled: boolean;
  onPick: (playlistId: string, copy: boolean) => void;
}

/** Type part of a playlist's name and press Enter. Ctrl adds the tracks there without taking them out of this one. */
export function MoveTo({ lib, from, disabled, onPick }: Props) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const matches = open && !disabled ? findPlaylists(lib, text).filter((p) => p.id !== from).slice(0, 8) : [];
  const pick = (id: string, copy: boolean) => {
    setText('');
    onPick(id, copy || !from);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && matches.length) {
      e.preventDefault();
      setAt((at + step + matches.length) % matches.length);
    } else if (e.key === 'Enter' && matches[at]) pick(matches[at].id, e.ctrlKey);
    else if (e.key === 'Escape') setText('');
  };
  const label = from ? 'Move to' : 'Add to';
  return (
    <div className="move" onFocus={() => setOpen(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <input id="move-to" role="combobox" aria-expanded={matches.length > 0} aria-controls="move-matches" aria-label={`${label} playlist`}
        placeholder={`${label}…`} autoComplete="off" disabled={disabled} value={text}
        onChange={(e) => { setText(e.target.value); setAt(0); }} onKeyDown={onKeyDown} />
      {open && !disabled && text.trim() && (
        <div id="move-matches" className="popup" role="listbox" aria-label="Playlists">
          {matches.map((p, i) => (
            <button key={p.id} role="option" aria-selected={i === at} tabIndex={-1} className={classes(i === at && 'on')}
              onMouseDown={(e) => e.preventDefault()} onClick={(e) => pick(p.id, e.ctrlKey)}>
              {p.name} <span className="dim">{p.parent}</span>
            </button>
          ))}
          {!matches.length && <p className="dim">No playlist has that in its name.</p>}
        </div>
      )}
    </div>
  );
}
