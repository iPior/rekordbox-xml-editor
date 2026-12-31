// The number keys of the inbox.

import type { Place } from './library.ts';

/** The playlists that get a number key. The first ones stay where they are, so the keys don't change while sorting. */
export function numberKeys(places: Place[], fixed: string[], used: Record<string, number>): string[] {
  const there = new Set(places.map((p) => p.playlistId));
  const byUse = places.toSorted((a, b) => (used[b.playlistId] ?? 0) - (used[a.playlistId] ?? 0) || b.files - a.files).map((p) => p.playlistId);
  return [...new Set([...fixed.filter((id) => there.has(id)), ...byUse])].slice(0, 9);
}
