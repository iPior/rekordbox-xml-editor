import { useEffect, useState } from 'react';
import type { BackupSummary } from '../shared/messages.ts';
import { Modal } from './Modal.tsx';
import { useBusy } from './useBusy.ts';
import type { Call } from './useLibrary.ts';

interface Props {
  open: boolean;
  backups: BackupSummary[];
  hasPending: boolean;
  call: Call;
  onClose: () => void;
  onDone: (message: string) => void;
}

export function BackupsDialog({ open, backups, hasPending, call, onClose, onDone }: Props) {
  const [error, setError] = useState('');
  const [sure, setSure] = useState<string | null>(null); // the backup whose button was clicked once
  const [busy, run] = useBusy();
  useEffect(() => { setError(''); setSure(null); }, [open]);

  const restore = async (id: string) => {
    if (sure !== id) return setSure(id);
    const ok = await run(() => call('restore', { id }, setError));
    setSure(null);
    if (ok) onDone('Backup restored.');
  };
  return (
    <Modal id="backups" open={open} onClose={onClose}>
      <h2>Backups</h2>
      <p>One is made before every apply and every restore. They are never deleted automatically.</p>
      <ul id="backup-list">
        {backups.map((b) => (
          <li key={b.id}>
            <div className="grow">
              {new Date(b.createdAt).toLocaleString()}
              <small>{`${b.reason} · ${Math.round(b.size / 1048576)} MB`}</small>
            </div>
            <button className="line" disabled={busy} onClick={() => void restore(b.id)}>
              {sure !== b.id ? 'Restore' : hasPending ? 'Confirm: also drops pending changes' : 'Confirm restore'}
            </button>
          </li>
        ))}
        {!backups.length && <li>No backups yet</li>}
      </ul>
      <p id="backup-error" className="error" role="alert">{error}</p>
      <footer>
        <button id="open-backups" className="line" disabled={busy} onClick={() => void call('showBackups', undefined)}>Open folder</button>
        <span className="grow" />
        <button disabled={busy} onClick={onClose}>Close</button>
      </footer>
    </Modal>
  );
}
