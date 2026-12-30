import type { RefObject } from 'react';
import type { Filters } from '../shared/tracks.ts';

interface Props {
  filters: Filters;
  keys: string[]; // the musical keys in this library
  count: string;
  searchBox: RefObject<HTMLInputElement | null>;
  onChange: (filters: Filters) => void;
}

export function FilterBar({ filters, keys, count, searchBox, onChange }: Props) {
  const set = (change: Partial<Filters>) => onChange({ ...filters, ...change });
  return (
    <div className="filters">
      <input id="search" type="search" placeholder="Search title, artist, genre, comment, tags" aria-label="Search"
        ref={searchBox} value={filters.search} onChange={(e) => set({ search: e.target.value })} />
      <label>BPM{' '}
        <input id="bpm-min" type="number" min="0" placeholder="from" aria-label="BPM from"
          value={filters.bpmMin} onChange={(e) => set({ bpmMin: e.target.value })} />{' '}
        <input id="bpm-max" type="number" min="0" placeholder="to" aria-label="BPM to"
          value={filters.bpmMax} onChange={(e) => set({ bpmMax: e.target.value })} />
      </label>
      <label>Key{' '}
        <select id="key" value={filters.key} onChange={(e) => set({ key: e.target.value })}>
          <option value="">Any</option>
          {keys.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <label>Rating{' '}
        <select id="rating" value={filters.rating} onChange={(e) => set({ rating: +e.target.value })}>
          <option value="0">Any</option><option value="1">1+</option><option value="2">2+</option>
          <option value="3">3+</option><option value="4">4+</option><option value="5">5</option>
        </select>
      </label>
      <span id="count">{count}</span>
    </div>
  );
}
