import { useEffect, useState } from 'react';
import type { LibraryState } from '../shared/library.ts';
import type { LibraryChoice } from '../shared/messages.ts';
import { Modal } from './Modal.tsx';
import { useBusy } from './useBusy.ts';
import type { Call } from './useLibrary.ts';

interface Props {
  open: boolean;
  lib: LibraryState | null;
  libraries: LibraryChoice[];
  call: Call;
  onClose: () => void;
  onDone: (message: string) => void;
}

export function PendingDialog({ open, lib, libraries, call, onClose, onDone }: Props) {
  const [error, setError] = useState('');
  const [sure, setSure] = useState(false); // "Discard all" needs a second click
  const [busy, run] = useBusy();
  useEffect(() => { setError(''); setSure(false); }, [open]);

  const pending = lib?.pending ?? [];
  const off = busy || !pending.length;
  const configured = libraries.find((l) => l.configured);
  const change = (action: 'undo' | 'discard') => {
    setSure(false);
    void call(action, undefined, setError);
  };
  const apply = async () => {
    if (await run(() => call('apply', undefined, setError))) onDone('Changes applied. A backup was made first.');
  };
  return (
    <Modal id="pending" label="Changes" corner open={open} onClose={onClose}>
      {configured && !configured.current && (
        <p id="pending-warning" className="warning">
          {`Rekordbox uses the library in ${configured.dir}, so changes applied here won't show up there.`}
        </p>
      )}
      <ol id="pending-list">
        {pending.length ? pending.map((label, i) => <li key={i}>{label}</li>) : <li>Nothing is waiting.</li>}
      </ol>
      <p className="dim">Your library is backed up first.</p>
      <p id="pending-error" className="error" role="alert">{error}</p>
      <footer>
        <button id="undo-last" className="line" disabled={off} onClick={() => change('undo')}>Undo last</button>
        <button id="discard" className="line" disabled={off} onClick={() => (sure ? change('discard') : setSure(true))}>{sure ? 'Confirm discard' : 'Discard all'}</button>
        <span className="grow" />
        <button id="apply" className="primary" disabled={off} onClick={() => void apply()}>Apply</button>
      </footer>
    </Modal>
  );
}
