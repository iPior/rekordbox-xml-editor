import type { ReactNode } from 'react';
import type { LibraryState } from '../shared/library.ts';
import type { LibraryChoice } from '../shared/messages.ts';

const label = (l: LibraryChoice) =>
  l.dir + (l.configured ? ' (used by rekordbox)' : '') + (l.available ? '' : ' (not connected)');

interface Props {
  libraries: LibraryChoice[];
  onChoose: (dir: string | null) => void; // null: pick a folder
  children?: ReactNode;
}

export function Header({ libraries, onChoose, children }: Props) {
  const current = libraries.find((l) => l.current);
  return (
    <header>
      <label className="library">Library{' '}
        <select id="library" value={current?.dir ?? ''} title={current ? label(current) : 'None open'}
          onChange={(e) => onChoose(e.target.value === '?' ? null : e.target.value)}>
          {!current && <option value="" disabled>None open</option>}
          {libraries.map((l) => <option key={l.dir} value={l.dir} disabled={!l.available}>{label(l)}</option>)}
          <option value="?">Choose a folder…</option>
        </select>
      </label>
      <span className="grow" />
      {children}
    </header>
  );
}

export function Notices({ lib, libraries, onReload }: { lib: LibraryState | null; libraries: LibraryChoice[]; onReload: () => void }) {
  const configured = libraries.find((l) => l.configured);
  const current = libraries.find((l) => l.current);
  return (
    <div id="notices" role="status">
      {configured && current && !configured.current && (
        <div>
          {configured.available
            ? `Rekordbox uses the library in ${configured.dir}. You are looking at a different one.`
            : `Rekordbox uses the library in ${configured.dir}, which isn't connected. This is the copy in ${current.dir}, so it may be out of date.`}
        </div>
      )}
      {lib?.libraryChanged && (
        <div>This library has changed on disk since it was loaded.<button onClick={onReload}>Reload</button></div>
      )}
    </div>
  );
}
