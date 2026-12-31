import type { ReactNode } from 'react';
import { VIEWS, type Settings } from '../shared/settings.ts';
import type { Filters } from '../shared/tracks.ts';
import { classes } from './classes.ts';

interface Props {
  filters: Filters;
  keys: string[]; // the musical keys in this library
  settings: Settings;
  onFilter: (filters: Filters) => void;
  onSettings: (change: Partial<Settings>) => void;
  children: ReactNode;
}

export function Toolbar({ filters, keys, settings, onFilter, onSettings, children }: Props) {
  const set = (change: Partial<Filters>) => onFilter({ ...filters, ...change });
  return (
    <div className="bar">
      {children}
      <span className="group">
        <input id="bpm-min" type="number" min="0" placeholder="BPM from" aria-label="BPM from"
          value={filters.bpmMin} onChange={(e) => set({ bpmMin: e.target.value })} />
        <input id="bpm-max" type="number" min="0" placeholder="to" aria-label="BPM to"
          value={filters.bpmMax} onChange={(e) => set({ bpmMax: e.target.value })} />
      </span>
      <select id="key" aria-label="Key" value={filters.key} onChange={(e) => set({ key: e.target.value })}>
        <option value="">Any key</option>
        {keys.map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
      <select id="rating" aria-label="Rating" value={filters.rating} onChange={(e) => set({ rating: +e.target.value })}>
        <option value="0">Any rating</option>
        {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{`${'★'.repeat(n)} and up`}</option>)}
        <option value="5">★★★★★</option>
      </select>
      <span className="grow" />
      <span className="group">
        {VIEWS.map(([view, name]) => (
          <button key={view} className={classes(settings.view === view && 'current')} aria-pressed={settings.view === view}
            onClick={() => onSettings({ view })}>{name}</button>
        ))}
        <span className="split" />
        <button id="show-details" className={classes(settings.details && 'current')} aria-pressed={settings.details}
          onClick={() => onSettings({ details: !settings.details })}>Details</button>
      </span>
    </div>
  );
}
