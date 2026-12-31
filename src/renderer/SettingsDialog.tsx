import type { LibraryChoice } from '../shared/messages.ts';
import { COLUMN_NAMES, DEFAULTS, moveColumn, SKIPS, STARTS, toggleColumn, type Settings } from '../shared/settings.ts';
import { classes } from './classes.ts';
import { Modal } from './Modal.tsx';

const label = (l: LibraryChoice) =>
  l.dir + (l.configured ? ' (used by rekordbox)' : '') + (l.available ? '' : ' (not connected)');

interface Props {
  open: boolean;
  settings: Settings;
  libraries: LibraryChoice[];
  canRestore: boolean;
  onChange: (change: Partial<Settings>) => void;
  onLibrary: (dir: string | null) => void; // null: pick a folder
  onBackups: () => void;
  onClose: () => void;
}

export function SettingsDialog({ open, settings, libraries, canRestore, onChange, onLibrary, onBackups, onClose }: Props) {
  const current = libraries.find((l) => l.current);
  return (
    <Modal id="settings" label="Settings" corner open={open} onClose={onClose}>
      <div className="setting">
        <span className="dim">Color</span>
        <span className="group">
          {[false, true].map((white) => (
            <button key={String(white)} className={classes(settings.white === white && 'current')} aria-pressed={settings.white === white}
              onClick={() => onChange({ white })}>{white ? 'White' : 'Black'}</button>
          ))}
        </span>
      </div>
      <div className="setting">
        <label className="dim" htmlFor="library">Library</label>
        <select id="library" value={current?.dir ?? ''} title={current ? label(current) : 'None open'}
          onChange={(e) => onLibrary(e.target.value === '?' ? null : e.target.value)}>
          {!current && <option value="" disabled>None open</option>}
          {libraries.map((l) => <option key={l.dir} value={l.dir} disabled={!l.available}>{label(l)}</option>)}
          <option value="?">Choose a folder…</option>
        </select>
      </div>
      <div className="setting">
        <span className="dim">Backups</span>
        <button id="show-backups" className="line" disabled={!canRestore} onClick={onBackups}>Show</button>
      </div>
      <div className="setting">
        <label className="dim" htmlFor="skip">Skip</label>
        <select id="skip" value={settings.skip} onChange={(e) => onChange({ skip: +e.target.value })}>
          {SKIPS.map((n) => <option key={n} value={n}>{`${n} seconds`}</option>)}
        </select>
      </div>
      <div className="setting">
        <label className="dim" htmlFor="start-at">Play from</label>
        <select id="start-at" value={settings.startAt} onChange={(e) => onChange({ startAt: +e.target.value })}>
          {STARTS.map((n) => <option key={n} value={n}>{n ? `${n}% into the song` : 'The beginning'}</option>)}
        </select>
      </div>
      <table>
        <thead><tr><th scope="col">Columns</th><th scope="col">Compact</th><th scope="col">List</th><th scope="col">Order</th></tr></thead>
        <tbody>
          {settings.order.map((column, i) => (
            <tr key={column}>
              <td>{COLUMN_NAMES[column]}</td>
              {(['compact', 'list'] as const).map((view) => (
                <td key={view}>
                  <input type="checkbox" aria-label={`${COLUMN_NAMES[column]} in ${view === 'list' ? 'List' : 'Compact'}`}
                    checked={settings[view].includes(column)} onChange={() => onChange(toggleColumn(settings, view, column))} />
                </td>
              ))}
              <td>
                <button aria-label={`Move ${COLUMN_NAMES[column]} up`} disabled={i === 0} onClick={() => onChange(moveColumn(settings, column, -1))}>↑</button>
                <button aria-label={`Move ${COLUMN_NAMES[column]} down`} disabled={i === settings.order.length - 1} onClick={() => onChange(moveColumn(settings, column, 1))}>↓</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <footer>
        <button id="reset-columns" className="line" onClick={() => onChange({ order: DEFAULTS.order, compact: DEFAULTS.compact, list: DEFAULTS.list })}>Reset columns</button>
        <span className="grow" />
        <button onClick={onClose}>Close</button>
      </footer>
    </Modal>
  );
}
