const POINTS = 600;

/** How loud each part of the song is, from 0 to 1. */
export function loudness(samples: Float32Array, points = POINTS): number[] {
  const size = samples.length / points;
  const parts = Array.from({ length: points }, (_, i) => {
    const from = Math.floor(i * size);
    const to = Math.max(from + 1, Math.floor((i + 1) * size));
    let sum = 0;
    for (let n = from; n < to; n++) sum += (samples[n] ?? 0) ** 2;
    return Math.sqrt(sum / (to - from));
  });
  const most = Math.max(...parts) || 1;
  return parts.map((p) => p / most);
}
