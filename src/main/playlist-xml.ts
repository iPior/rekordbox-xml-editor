// rekordbox keeps a second record of its playlist tree in masterPlaylists6.xml.
// This brings that file in line with the database for a given set of playlists,
// and leaves every other line exactly as rekordbox wrote it.

import type { Database } from './db.ts';

/** Changed playlists: when, and whether only that time needs to be written. */
export type PlaylistChanges = Map<string, { ts: string; timeOnly: boolean }>;

const hex = (id: string) => (id === 'root' ? '0' : BigInt(id).toString(16).toUpperCase());

export function syncPlaylistXml(xml: string, db: Database, playlists: PlaylistChanges): string {
  if (!/<PLAYLISTS\b/.test(xml)) throw new Error('masterPlaylists6.xml has no PLAYLISTS section');
  const eol = xml.includes('\r\n') ? '\r\n' : '\n';
  const row = db.prepare<[string], { parentId: string; attribute: number }>(`
    select ParentID parentId, Attribute attribute
    from djmdPlaylist where ID = ? and rb_local_deleted = 0`);

  for (const [id, { ts, timeOnly }] of playlists) {
    const node = new RegExp(`[ \\t]*<NODE\\b[^>]*\\bId="${hex(id)}"[^>]*/>(\\r?\\n)?`);
    const pl = row.get(id);
    if (!pl) {
      xml = xml.replace(node, '');
      continue;
    }
    const attrs = {
      ParentId: hex(pl.parentId),
      Attribute: String(pl.attribute),
      Timestamp: String(Date.parse(ts.replace(' ', 'T').replace(' ', ''))),
    };
    const existing = xml.match(node);
    if (existing) {
      let line = existing[0];
      for (const [k, v] of Object.entries(attrs)) {
        line = line.replace(new RegExp(`(\\s${k}=")[^"]*"`), (_, head: string) => `${head}${v}"`);
      }
      xml = xml.replace(existing[0], () => line);
    } else if (!timeOnly) {
      const line = `    <NODE Id="${hex(id)}" ParentId="${attrs.ParentId}" Attribute="${attrs.Attribute}" ` +
        `Timestamp="${attrs.Timestamp}" Lib_Type="0" CheckType="0"/>${eol}`;
      if (/<PLAYLISTS\s*\/>/.test(xml)) {
        xml = xml.replace(/<PLAYLISTS\s*\/>/, () => `<PLAYLISTS>${eol}${line}  </PLAYLISTS>`);
      } else {
        xml = xml.replace(/[ \t]*<\/PLAYLISTS>/, (end) => line + end);
      }
    }
  }
  return xml;
}
