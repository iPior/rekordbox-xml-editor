import { useEffect, useState } from 'react';
import type { FileTarget } from '../shared/messages.ts';
import type { ListView } from '../shared/settings.ts';
import type { DuplicateReport, LibraryState, MissingReport } from '../shared/library.ts';
import { classes } from './classes.ts';
import { Duplicates, type DuplicateList } from './Duplicates.tsx';
import { Leftovers } from './Leftovers.tsx';
import { MissingFiles } from './MissingFiles.tsx';
import { send, type Call, type Edit } from './useLibrary.ts';
import type { Songs } from './useSongs.ts';

export type CleanupList = DuplicateList | 'missing' | 'leftover';
const LISTS: [list: CleanupList, name: string][] = [
  ['copies', 'Copies'], ['versions', 'Other versions'], ['replaced', 'Replaced'], ['dismissed', 'Not duplicates'], ['missing', 'Missing files'], ['leftover', 'Leftover files'],
];

/** A report with a number that goes up when what it says has changed. */
interface Kept<Report> { report: Report; no: number }
const keep = <Report,>(old: Kept<Report> | null, report: Report): Kept<Report> =>
  (old && JSON.stringify(old.report) === JSON.stringify(report) ? old : { report, no: (old?.no ?? 0) + 1 });

interface Props {
  active: boolean; // stays around while another tab is open, so choices aren't lost
  lib: LibraryState;
  list: CleanupList;
  onList: (list: CleanupList) => void;
  leftovers: Songs<'leftovers'>;
  view: ListView;
  open: string | null; // the track that is open in the player
  playing: string | null; // the track that is playing right now
  /** `same`: at the same place as the song that is open, to compare two copies. */
  onPlay: (id: string, same: boolean) => void;
  onFile: (ids: string[], to: FileTarget | null) => void; // leftover files. null: remove them
  onPlayOrPause: (id: string, same: boolean) => void;
  call: Call;
  edit: Edit;
  say: (text: string, bad?: boolean) => void;
}

export function Cleanup({ active, lib, list, onList, leftovers, view, open, playing, onPlay, onFile, onPlayOrPause, call, edit, say }: Props) {
  const [duplicates, setDuplicates] = useState<Kept<DuplicateReport> | null>(null);
  const [missing, setMissing] = useState<Kept<MissingReport> | null>(null);
  const kind = list === 'missing' || list === 'leftover' ? list : 'duplicates';

  useEffect(() => { // again after every edit and undo
    if (!active || kind === 'leftover') return; // leftover files are looked up by useSongs
    let current = true;
    const load = async () => {
      const reply = kind === 'missing' ? await send('missing', undefined) : await send('duplicates', undefined);
      if (!current) return;
      const { result } = reply;
      if (!result) say(reply.error ?? '', true);
      else if ('tracks' in result) setMissing((old) => keep(old, result));
      else setDuplicates((old) => keep(old, result));
    };
    void load();
    return () => { current = false; };
  }, [active, kind, lib, say]);

  const count = (key: CleanupList) => (key === 'leftover' ? leftovers.report?.songs : key === 'missing' ? missing?.report.tracks : duplicates?.report[key])?.length;
  const lists = (
    <span className="group">
      {LISTS.map(([key, name]) => (
        <button key={key} className={classes(list === key && 'current')} aria-pressed={list === key} onClick={() => onList(key)}>
          {name} <span className="dim">{count(key)?.toLocaleString()}</span>
        </button>
      ))}
    </span>
  );
  return (
    <section className="screen" aria-label="Cleanup" hidden={!active}>
      {list === 'leftover'
        ? <Leftovers active={active} lib={lib} leftovers={leftovers} lists={lists} view={view} onFile={onFile} open={open} playing={playing} onPlay={onPlay} onPlayOrPause={onPlayOrPause} />
        : list === 'missing'
        ? <MissingFiles key={missing?.no} report={missing?.report ?? null} lists={lists} edit={edit} say={say} />
        : <Duplicates report={duplicates?.report ?? null} list={list} lists={lists} open={open} playing={playing} onPlay={onPlayOrPause} call={call} edit={edit} say={say} />}
    </section>
  );
}
