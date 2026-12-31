// How the songs in the inbox are listed.

import { inboxId, type InboxReport, type InboxSong, type Place } from './library.ts';
import type { ListedTrack } from './tracks.ts';

const list = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and '));

/** Whether a song is there already, in a few words. */
export function warningOf({ contentId, copies, versions }: InboxSong): string {
  const owned = copies.filter((c) => !c.inbox);
  if (owned.length) {
    const playlists = [...new Set(owned.flatMap((c) => c.playlists))];
    return playlists.length ? `Yes, in ${list(playlists)}` : 'Yes, in no playlist';
  }
  if (contentId) return 'Yes, this file';
  if (copies.length) return 'No, but twice in the inbox';
  if (versions.some((v) => !v.inbox)) return 'Another version';
  return versions.length ? 'No, but another version in the inbox' : '';
}

export const listInbox = (report: InboxReport): ListedTrack[] => report.songs.map((s) => ({
  id: inboxId(s.file), title: s.title, artist: s.artist, album: s.album, genre: s.genre, key: s.key, bpm: s.bpm || null, length: s.length || null,
  comment: s.comment, folder: s.dir || null, format: s.format, rating: null, color: null, added: null, plays: null, spotify: 0, cover: null,
  tags: '', text: '', match: warningOf(s),
}));

/** The playlists that get a number key. The first ones stay where they are, so the keys don't change while sorting. */
export function numberKeys(places: Place[], fixed: string[], used: Record<string, number>): string[] {
  const there = new Set(places.map((p) => p.playlistId));
  const byUse = places.toSorted((a, b) => (used[b.playlistId] ?? 0) - (used[a.playlistId] ?? 0) || b.files - a.files).map((p) => p.playlistId);
  return [...new Set([...fixed.filter((id) => there.has(id)), ...byUse])].slice(0, 9);
}
