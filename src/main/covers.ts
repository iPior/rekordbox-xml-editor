// The cover images rekordbox saved when it imported each track. They are only read, for showing in the window.

import fs from 'node:fs/promises';
import path from 'node:path';

const COVER = /^\/PIONEER\/Artwork\/[\w-]+\/[\w-]+\/(\w+)\.(jpe?g|png)$/i;

/** Reads the image behind "cover://s/PIONEER/Artwork/…/artwork.jpg". The host is the size: s, m or l. */
export async function readCover(libraryDir: string, url: string): Promise<{ data: Buffer<ArrayBuffer>; type: string } | null> {
  const { host, pathname } = new URL(url);
  const match = pathname.match(COVER);
  if (!match) return null; // nothing else in the library folder can be asked for
  const [, name, ext] = match;
  const dir = path.join(libraryDir, 'share', path.posix.dirname(pathname));
  // Not every cover has the smaller sizes.
  for (const file of host === 'l' ? [`${name}.${ext}`] : [`${name}_${host}.${ext}`, `${name}.${ext}`]) {
    try {
      return { data: await fs.readFile(path.join(dir, file)), type: /png/i.test(ext!) ? 'image/png' : 'image/jpeg' };
    } catch { /* try the next one */ }
  }
  return null;
}
