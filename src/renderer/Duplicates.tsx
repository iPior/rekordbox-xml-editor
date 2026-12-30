import { useEffect, useMemo, useState } from 'react';
import { choose, losesCues, mergeOf, suggest, type Choice, type Choices } from '../shared/duplicates.ts';
import type { Copy, DuplicateGroup, DuplicateReport, LibraryState } from '../shared/library.ts';
import { classes } from './classes.ts';
import { useBusy } from './useBusy.ts';
import { send, type Call, type Edit } from './useLibrary.ts';

type Tab = 'copies' | 'versions' | 'dismissed';
const TABS: [tab: Tab, name: string, hint: string][] = [
  ['copies', 'Copies', 'The same song more than once. A replaced track leaves your playlists, and gets the Duplicate tag so you can remove it in rekordbox. No music files are deleted.'],
  ['versions', 'Other versions', 'Originals, extended mixes and remixes of one song. Nothing changes unless you choose it.'],
  ['dismissed', 'Not duplicates', 'Songs you marked as different.'],
];

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const time = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
const nameOf = (c: Copy) => c.file.slice(c.file.lastIndexOf('/') + 1);
const folderOf = (c: Copy) => c.file.slice(0, c.file.lastIndexOf('/'));

interface Props {
  lib: LibraryState;
  call: Call;
  edit: Edit;
  say: (text: string, bad?: boolean) => void;
}

export function Duplicates({ lib, call, edit, say }: Props) {
  const [report, setReport] = useState<DuplicateReport | null>(null);
  const [tab, setTab] = useState<Tab>('copies');
  const [changed, setChanged] = useState(new Map<string, Choices>()); // group -> choices that differ from the suggestion
  const [busy, run] = useBusy();

  useEffect(() => { // again after every edit and undo
    let current = true;
    void send('duplicates', undefined).then((reply) => {
      if (!current) return;
      if (reply.result) setReport(reply.result);
      else say(reply.error ?? '', true);
    });
    return () => { current = false; };
  }, [lib, say]);

  const groups = report?.[tab] ?? [];
  const choicesOf = (g: DuplicateGroup) => changed.get(g.key) ?? suggest(g, tab === 'copies' ? 'copies' : 'versions');
  const merges = tab === 'dismissed' ? [] : groups.flatMap((g) => mergeOf(g, choicesOf(g)) ?? []);
  const replacing = merges.reduce((n, m) => n + m.replaceIds.length, 0);
  const undecided = useMemo(() => report?.copies.filter((g) => !changed.has(g.key) && !g.copies.some((c) => c.synced) && !mergeOf(g, suggest(g, 'copies'))).length ?? 0, [report, changed]);

  const replace = async () => {
    if (await run(() => edit('mergeTracks', { groups: merges }))) say('Added to your changes. Review them to save to the library.');
  };
  const mark = (g: DuplicateGroup, on: boolean) => void call('markNotDuplicates', { ids: g.copies.map((c) => c.id), on });

  return (
    <section className="duplicates" aria-label="Duplicates">
      <div className="bar">
        {TABS.map(([key, name]) => (
          <button key={key} className={classes(tab === key && 'on')} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {report ? `${name} (${report[key].length.toLocaleString()})` : name}
          </button>
        ))}
        <span className="grow" />
        {tab !== 'dismissed' && (
          <button id="replace-duplicates" className="primary" disabled={busy || !replacing} onClick={() => void replace()}>
            {`Replace ${count(replacing, 'track')}`}
          </button>
        )}
      </div>
      <p className="hint">
        {TABS.find(([key]) => key === tab)?.[2]}
        {tab === 'copies' && undecided > 0 && ` ${undecided === 1 ? '1 song needs' : `${undecided.toLocaleString()} songs need`} you to choose.`}
      </p>
      <div className="scroll">
        {groups.length > 0 ? (
          <table>
            <thead>
              <tr>
                {tab !== 'dismissed' && <th className="choice" />}
                <th>File</th><th>Format</th><th className="num">Bitrate</th><th className="num">Time</th><th className="num">Cues</th>
                <th>Rating</th><th>My Tags</th><th>Added</th><th>Playlists</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <Group key={g.key} group={g} choices={tab === 'dismissed' ? null : choicesOf(g)}
                onChoose={(id, choice) => setChanged(new Map(changed).set(g.key, choose(g, choicesOf(g), id, choice)))}
                onMark={(on) => mark(g, on)} />
            ))}
          </table>
        ) : <div className="empty">{report ? 'Nothing here.' : 'Looking for duplicates…'}</div>}
      </div>
    </section>
  );
}

interface GroupProps {
  group: DuplicateGroup;
  choices: Choices | null; // null: marked as not duplicates
  onChoose: (id: string, choice: Choice) => void;
  onMark: (on: boolean) => void;
}

function Group({ group, choices, onChoose, onMark }: GroupProps) {
  const [first] = group.copies;
  const synced = group.copies.some((c) => c.synced);
  const lost = choices ? losesCues(group, choices).reduce((n, c) => n + c.cues.length, 0) : 0;
  const untouched = !choices || Object.values(choices).every((c) => c === 'leave');
  const cued = group.copies.filter((c) => c.cues.length).length;
  const warning = synced ? 'Managed by Cloud Library Sync, so it can\'t be changed here.'
    : lost ? `${count(lost, 'cue point')} will be left behind, because cue points can't be moved.`
      : choices && untouched && cued > 1 ? 'More than one has cue points, and they can\'t be combined. Choose which to keep.' : '';
  return (
    <tbody>
      <tr>
        <th colSpan={10} scope="rowgroup">
          <div>
            <span>{[first?.title || (first && nameOf(first)), first?.artist].filter(Boolean).join(' – ')}</span>
            {warning && <small className="warning">{warning}</small>}
            <span className="grow" />
            <button onClick={() => onMark(!!choices)}>{choices ? 'Not duplicates' : 'Show again'}</button>
          </div>
        </th>
      </tr>
      {group.copies.map((c) => (
        <tr key={c.id} className={choices?.[c.id]}>
          {choices && (
            <td>
              <select aria-label={`What to do with ${nameOf(c)}`} value={choices[c.id]} disabled={synced}
                onChange={(e) => onChoose(c.id, e.target.value as Choice)}>
                <option value="keep" disabled={c.fileMissing}>Keep</option>
                <option value="replace">Replace</option>
                <option value="leave">Leave as is</option>
              </select>
            </td>
          )}
          <td className="file" title={c.file}>
            <div>{nameOf(c)}{c.fileMissing && <span className="warning"> (file missing)</span>}</div>
            <small><bdi>{folderOf(c)}</bdi></small>
          </td>
          <td>{c.format}</td>
          <td className="num">{c.bitrate}</td>
          <td className="num">{time(c.length)}</td>
          <td className="num">{c.cues.length || ''}</td>
          <td className="stars">{'★'.repeat(c.rating ?? 0)}</td>
          <td className="list" title={c.tags.join(', ')}>{c.tags.join(', ')}</td>
          <td>{c.added?.slice(0, 10)}</td>
          <td className="list" title={c.playlists.join(', ')}>{c.playlists.join(', ')}</td>
        </tr>
      ))}
    </tbody>
  );
}
