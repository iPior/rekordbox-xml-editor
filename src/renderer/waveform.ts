// The shape of a song's loudness, for finding the breaks and drops in it.

import { loudness } from '../shared/loudness.ts';

/** An SVG path for a box that is 1 wide and 2 high. */
export async function readWaveform(url: string, signal: AbortSignal): Promise<string> {
  const file = await fetch(url, { signal });
  // A low sample rate is enough to see the shape, and keeps this quick.
  const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await file.arrayBuffer());
  const parts = loudness(sound.getChannelData(0));
  const side = (dir: 1 | -1) => parts.map((p, i) => `${(i / (parts.length - 1)).toFixed(4)} ${(1 + dir * Math.max(p, 0.02)).toFixed(3)}`);
  return `M${side(-1).join('L')}L${side(1).reverse().join('L')}Z`;
}
