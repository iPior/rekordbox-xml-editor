import type { InboxReport } from '../shared/library.ts';
import { SongSorter, type SorterProps } from './SongSorter.tsx';
import type { ListColumn } from './TrackList.tsx';
import type { Songs } from './useSongs.ts';

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function summary(report: InboxReport | null): string {
  if (!report) return 'Looking in your inbox…';
  if (!report.root) return 'Choose your music folder under Sync first. Songs are moved from the inbox to the folders in it.';
  if (!report.folder) return 'Choose the folder your downloads go in. Sort them here, and they move to the folder and playlist you pick.';
  if (!report.connected) return 'Your inbox or music folder was not found. Connect the drive it is on, or choose another folder.';
  return [
    !report.places.length ? 'None of your folders go with a playlist yet. Link them under Sync first.'
      : report.songs.length ? 'Press a number, or type where a song goes. Delete removes it. Files move when you apply your changes.' : 'Everything is sorted.',
    report.unsupported ? `${count(report.unsupported, 'file')} left out, because only MP3, FLAC, WAV and AIFF can be added.` : '',
  ].filter(Boolean).join(' ');
}

interface Props extends SorterProps {
  inbox: Songs<'inbox'>;
  onChooseFolder: () => void;
}

export function Inbox({ inbox, onChooseFolder, ...props }: Props) {
  const { report } = inbox;
  const columns: ListColumn[] = ['artist', 'bpm', 'key', 'length', 'genre', ...(report?.songs.some((s) => s.dir) ? ['folder' as const] : []), 'format', 'match'];
  return (
    <section className="screen" aria-label="Inbox" hidden={!props.active}>
      <SongSorter {...props} id="file-into" songs={inbox} columns={columns} emptyText={report?.folder && report.connected ? 'No songs in the inbox.' : ''}>
        <p id="inbox-summary" className="hint leaving">
          {summary(report)}
          <span className="group">
            <span>{report?.folder}</span>
            <button id="inbox-folder" className="line" disabled={!report?.root} onClick={onChooseFolder}>Choose folder</button>
          </span>
        </p>
      </SongSorter>
    </section>
  );
}
