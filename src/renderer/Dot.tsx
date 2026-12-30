const COLORS: Record<string, string> = {
  1: '#ff7eb6', 2: '#f0483e', 3: '#ff9a3c', 4: '#f5d63d', 5: '#4fc860', 6: '#4fd6d6', 7: '#4c8dff', 8: '#a86cf0',
};

/** rekordbox's track colours. Draws nothing for "no colour". */
export function Dot({ color }: { color: string | null }) {
  const background = color ? COLORS[color] : undefined;
  return background ? <span className="dot" style={{ background }} /> : null;
}
