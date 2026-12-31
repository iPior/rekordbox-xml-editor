import type { ReactNode } from 'react';
import { isOwned } from '../shared/file-songs.ts';
import { fileId, type LeftoverReport } from '../shared/library.ts';
import { SongSorter, type SorterProps } from './SongSorter.tsx';
import type { Songs } from './useSongs.ts';

interface Props extends SorterProps {
  leftovers: Songs<'leftovers'>;
  lists: ReactNode; // the buttons that switch between the lists
}

function summary(report: LeftoverReport | null): string {
  if (!report) return 'Looking for the files…';
  if (!report.root) return 'Choose your music folder under Sync first.';
  if (!report.connected) return `${report.root} was not found. Is its drive connected?`;
  if (!report.songs.length) return 'Every music file in your music folder is in rekordbox.';
  return 'These files are in your music folder, but not in rekordbox. Press a number, or type where a song goes. Delete removes it. Files move when you apply your changes.';
}

export function Leftovers({ leftovers, lists, ...props }: Props) {
  const { report, rows, list, setSelection } = leftovers;
  const owned = new Set(report?.songs.filter(isOwned).map((s) => fileId(s.file)));
  const selectOwned = () => {
    const first = rows.findIndex((r) => owned.has(r.key));
    setSelection({ keys: owned, anchor: first, cursor: first });
    list.current?.focus();
  };
  return (
    <>
      <div className="bar">{lists}</div>
      <SongSorter {...props} id="file-leftover" songs={leftovers} columns={['artist', 'length', 'folder', 'format', 'match']} widths={{ folder: 'minmax(0, 28fr)' }} emptyText="">
        <p id="leftover-summary" className="hint leaving">
          {summary(report)}
          {owned.size > 0 && (
            <button id="select-owned" className="line" title="Songs that are in your library as another file" onClick={selectOwned}>
              {`Select ${owned.size === 1 ? 'the one' : `the ${owned.size.toLocaleString()}`} you already have`}
            </button>
          )}
        </p>
      </SongSorter>
    </>
  );
}
