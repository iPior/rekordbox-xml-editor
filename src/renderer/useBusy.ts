import { useEffect, useState } from 'react';

/** For work that takes a moment: runs one thing at a time and shows it in the mouse pointer. */
export function useBusy() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    document.body.style.cursor = 'progress';
    return () => { document.body.style.cursor = ''; };
  }, [busy]);
  const run = async (work: () => Promise<boolean>) => {
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  };
  return [busy, run] as const;
}
