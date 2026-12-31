import { fileId, type FileSong, type SongMatch } from '../shared/library.ts';
import { clock } from '../shared/tracks.ts';

interface Props {
  song: FileSong | undefined; // the one that is selected
  open: string | null; // the song that is open in the player
  playing: string | null; // the song that is playing right now
  /** `same`: at the same place as the song that is open, to compare two copies. */
  onPlayOrPause: (id: string, same: boolean) => void;
}

/** The songs in the library and in the same list that are like the selected one. */
export function Matches({ song, open, playing, onPlayOrPause }: Props) {
  if (!song || !(song.copies.length + song.versions.length)) return null;
  return (
    <ul id="matches" aria-label="Songs like this one">
      {[...song.copies.map((c) => ({ c, copy: true })), ...song.versions.map((c) => ({ c, copy: false }))].map(({ c, copy }) => (
        <Match key={c.id} match={c} copy={copy} playing={playing === c.id} onPlay={() => onPlayOrPause(c.id, copy && open === fileId(song.file))} />
      ))}
    </ul>
  );
}

function Match({ match: m, copy, playing, onPlay }: { match: SongMatch; copy: boolean; playing: boolean; onPlay: () => void }) {
  return (
    <li>
      <button aria-label={`${playing ? 'Pause' : 'Play'} ${m.name}`} onMouseDown={(e) => e.preventDefault()} onClick={onPlay}>{playing ? 'Pause' : 'Play'}</button>
      <span className="kind">{copy ? 'Same song' : 'Another version'}</span>
      <span className="name" title={m.name}>{m.name}</span>
      <span className="dim">{[m.length ? clock(m.length) : '', m.listed ? 'in this list too' : m.fileMissing ? 'file missing' : m.playlists.length ? `in ${m.playlists.join(', ')}` : 'in no playlist'].filter(Boolean).join(', ')}</span>
    </li>
  );
}
