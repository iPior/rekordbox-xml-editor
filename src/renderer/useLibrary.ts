// The window's copy of the library, and the only place that talks to the main process.

import { useCallback, useEffect, useState } from 'react';
import type { LibraryState } from '../shared/library.ts';
import type { ActionName, Actions, BackupSummary, Bridge, EditInputs, EditRequest, EditType, LibraryChoice, Reply } from '../shared/messages.ts';

declare global {
  interface Window { rbm: Bridge }
}

export interface Toast {
  text: string;
  bad: boolean;
}

export type Call = <A extends ActionName>(
  name: A,
  input: Parameters<Actions[A]>[0],
  /** Shows an error somewhere better than the message at the bottom. Gets '' when it worked. */
  onError?: (message: string) => void,
) => Promise<boolean>;
export type Edit = <T extends EditType>(type: T, input: EditInputs[T], onError?: (message: string) => void) => Promise<boolean>;

export const send = <A extends ActionName>(name: A, input: Parameters<Actions[A]>[0]) =>
  window.rbm(name, ...([input] as Parameters<Actions[A]>));

export function useLibrary() {
  const [lib, setLib] = useState<LibraryState | null>(null);
  const [libraries, setLibraries] = useState<LibraryChoice[]>([]);
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);

  const say = useCallback((text: string, bad = false) => setToast({ text, bad }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.bad ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const show = useCallback((reply: Reply) => {
    setLibraries(reply.libraries);
    if (reply.state) setLib(reply.state);
    if (reply.backups) setBackups(reply.backups);
  }, []);

  const call: Call = useCallback(async (name, input, onError) => {
    const reply = await send(name, input);
    show(reply);
    if (onError) onError(reply.error ?? '');
    else if (reply.error) say(reply.error, true);
    if (Array.isArray(reply.result) && reply.result.length) {
      say(`No longer possible, so removed from your changes: ${reply.result.join('; ')}`, true);
    }
    return !reply.error;
  }, [say, show]);

  const edit: Edit = useCallback((type, input, onError) => call('edit', { type, input } as EditRequest, onError), [call]);

  useEffect(() => { void call('load', undefined); }, [call]);

  // Notice drives being connected and rekordbox saving while this window was in the background.
  // The tracks are left as they are, so the click that focused the window still lands on what was there.
  useEffect(() => {
    const onFocus = async () => {
      const reply = await send('load', undefined);
      setLibraries(reply.libraries);
      const { state } = reply;
      if (state) setLib((l) => (l && l.libraryChanged === state.libraryChanged ? l : l ? { ...l, libraryChanged: state.libraryChanged } : state));
      if (reply.backups) setBackups(reply.backups);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  return { lib, libraries, backups, toast, say, call, edit };
}
