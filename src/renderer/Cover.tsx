import { useState } from 'react';

/** The cover rekordbox saved for a track, or an empty square. */
export function Cover({ path, size }: { path: string | null; size: 's' | 'm' | 'l' }) {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className="cover">
      {path && path !== broken && <img src={`cover://${size}${encodeURI(path)}`} alt="" draggable={false} onError={() => setBroken(path)} />}
    </span>
  );
}
