// How songs that are only files so far are listed: the ones in the inbox, and leftover files.

import { fileId, type FileSong } from './library.ts';
import type { ListedTrack } from './tracks.ts';

const list = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and '));

/** Whether a song is in the library already, as another file that is still there. */
export const isOwned = (song: FileSong) => song.copies.some((c) => !c.listed && !c.fileMissing);

/** Whether a song is in the library, in a few words. */
export function warningOf({ contentId, copies, versions }: FileSong): string {
  const owned = copies.filter((c) => !c.listed);
  if (owned.length) {
    const playlists = [...new Set(owned.flatMap((c) => c.playlists))];
    return (playlists.length ? `Yes, in ${list(playlists)}` : 'Yes, in no playlist') + (owned.every((c) => c.fileMissing) ? ', but its file is missing' : '');
  }
  if (contentId) return 'Yes, this file';
  if (copies.length) return 'No, but more than once here';
  if (versions.some((v) => !v.listed)) return 'Another version';
  return versions.length ? 'No, but another version here' : '';
}

export const listFiles = (songs: FileSong[]): ListedTrack[] => songs.map((s) => ({
  id: fileId(s.file), title: s.title, artist: s.artist, album: s.album, genre: s.genre, key: s.key, bpm: s.bpm || null, length: s.length || null,
  comment: s.comment, folder: s.dir || null, format: s.format, rating: null, color: null, added: null, plays: null, spotify: 0, cover: null,
  tags: '', text: '', match: warningOf(s),
}));
