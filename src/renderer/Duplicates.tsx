import { useMemo, useState, type ReactNode } from 'react';
import { choose, losesCues, mergeOf, suggest, wasReplaced, type Choice, type Choices } from '../shared/duplicates.ts';
import type { Copy, DuplicateGroup, DuplicateReport } from '../shared/library.ts';
import { clock } from '../shared/tracks.ts';
import { useBusy } from './useBusy.ts';
import type { Call, Edit } from './useLibrary.ts';

export type DuplicateList = 'copies' | 'versions' | 'replaced' | 'dismissed';
const HINTS: Record<DuplicateList, string> = {
  copies: 'The same song more than once. Replace switches your playlists to the one you keep. Replace and remove also takes the other out of rekordbox, and moves its file to a _Removed folder next to your music.',
  versions: 'Originals, extended mixes and remixes of one song. Nothing changes unless you choose it.',
  replaced: 'Already replaced, and in no playlist anymore. Remove takes them out of rekordbox, and moves their files to a _Removed folder next to your music.',
  dismissed: 'Songs you marked as different.',
};

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const time = (s: number | null) => (s ? clock(s) : '');
const nameOf = (c: Copy) => c.file.slice(c.file.lastIndexOf('/') + 1);
const folderOf = (c: Copy) => c.file.split('/').at(-2);

interface Props {
  open: string | null; // the track that is open in the player
  playing: string | null; // the track that is playing right now
  /** `same`: at the same place as the song that is open, to compare two copies. */
  onPlay: (id: string, same: boolean) => void;
  report: DuplicateReport | null; // null: still looking
  list: DuplicateList;
  lists: ReactNode; // the buttons that switch between the lists
  call: Call;
  edit: Edit;
  say: (text: string, bad?: boolean) => void;
}

export function Duplicates({ open, playing, onPlay, report, list, lists, call, edit, say }: Props) {
  const [changed, setChanged] = useState(new Map<string, Choices>()); // group -> choices that differ from the suggestion
  const [busy, run] = useBusy();

  const groups = report?.[list] ?? [];
  const choicesOf = (g: DuplicateGroup) => changed.get(g.key) ?? suggest(g, list === 'dismissed' ? 'versions' : list);
  const merges = list === 'dismissed' ? [] : groups.flatMap((g) => mergeOf(g, choicesOf(g)) ?? []);
  const replacing = merges.reduce((n, m) => n + m.replaceIds.length, 0);
  const isBack = (g: DuplicateGroup) => g.copies.some(wasReplaced);
  const again = list === 'copies' ? groups.filter(isBack).flatMap((g) => mergeOf(g, choicesOf(g)) ?? []) : [];
  const undecided = useMemo(() => report?.copies.filter((g) => !changed.has(g.key) && !g.copies.some((c) => c.synced) && !mergeOf(g, suggest(g, 'copies'))).length ?? 0, [report, changed]);

  const replace = async (groups: typeof merges, remove = false) => {
    if (await run(() => edit('mergeTracks', { groups, remove }))) say('Added to your changes. Review them to save to the library.');
  };
  const mark = (g: DuplicateGroup, on: boolean) => void call('markNotDuplicates', { ids: g.copies.map((c) => c.id), on });

  return (
    <>
      <div className="bar">
        {lists}
        <span className="grow" />
        {again.length > 0 && (
          <button id="replace-again" className="line" disabled={busy} title="Only the songs at the top, which were replaced before but are back in a playlist"
            onClick={() => void replace(again)}>{`Replace ${count(again.length, 'song')} again`}</button>
        )}
        {(list === 'copies' || list === 'versions') && (
          <button id="replace-duplicates" className="line" disabled={busy || !replacing} onClick={() => void replace(merges)}>
            {`Replace ${merges.length > 1 ? 'all ' : ''}${count(replacing, 'track')}`}
          </button>
        )}
        {list !== 'dismissed' && (
          <button id="remove-duplicates" className="line" disabled={busy || !replacing} onClick={() => void replace(merges, true)}>
            {list === 'replaced' ? `Remove ${merges.length > 1 ? 'all ' : ''}${count(replacing, 'track')}` : 'Replace and remove'}
          </button>
        )}
      </div>
      <p className="hint">
        {HINTS[list]}
        {list === 'copies' && undecided > 0 && ` ${undecided === 1 ? '1 song needs' : `${undecided.toLocaleString()} songs need`} you to choose.`}
      </p>
      <div className="scroll duplicates">
        {groups.length > 0 ? (
          <table>
            <thead>
              <tr>
                {list !== 'dismissed' && <th className="choice" />}
                <th className="listen" /><th className="file">File</th><th>Folder</th><th className="fits">Format</th><th className="fits num">Bitrate</th><th className="fits num">Time</th>
                <th className="fits num">Cues</th><th className="date">Rating</th><th>My Tags</th><th className="date">Added</th><th>Playlists</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <Group key={g.key} group={g} choices={list === 'dismissed' ? null : choicesOf(g)} done={list === 'replaced'} busy={busy} playing={playing}
                onPlay={(id) => onPlay(id, list === 'copies' && id !== open && g.copies.some((c) => c.id === open))}
                onReplace={(merge, remove) => void replace([merge], remove)}
                onChoose={(id, choice) => setChanged(new Map(changed).set(g.key, choose(g, choicesOf(g), id, choice)))}
                onMark={(on) => mark(g, on)} />
            ))}
          </table>
        ) : <div className="empty">{report ? 'Nothing here.' : 'Looking for duplicates…'}</div>}
      </div>
    </>
  );
}

interface GroupProps {
  group: DuplicateGroup;
  choices: Choices | null; // null: marked as not duplicates
  done: boolean; // replaced before, so there is only removing left
  busy: boolean;
  playing: string | null;
  onPlay: (id: string) => void;
  onReplace: (merge: { keepId: string; replaceIds: string[] }, remove: boolean) => void; // only this song
  onChoose: (id: string, choice: Choice) => void;
  onMark: (on: boolean) => void;
}

function Group({ group, choices, done, busy, playing, onPlay, onReplace, onChoose, onMark }: GroupProps) {
  const merge = choices && mergeOf(group, choices);
  const [first] = group.copies;
  const synced = group.copies.some((c) => c.synced);
  const lost = choices ? losesCues(group, choices).reduce((n, c) => n + c.cues.length, 0) : 0;
  const untouched = !choices || Object.values(choices).every((c) => c === 'leave');
  const cued = group.copies.filter((c) => c.cues.length).length;
  const warning = synced ? 'Managed by Cloud Library Sync, so it can\'t be changed here.'
    : choices && !done && group.copies.some(wasReplaced) && !lost ? 'Replaced before, but back in a playlist.'
    : lost ? `${count(lost, 'cue point')} will be left behind, because cue points can't be moved.`
      : choices && untouched && cued > 1 ? 'More than one has cue points, and they can\'t be combined. Choose which to keep.' : '';
  return (
    <tbody>
      <tr>
        <th colSpan={12} scope="rowgroup">
          <div>
            <strong>{first?.title || (first && nameOf(first))}</strong>
            <span className="dim">{first?.artist}</span>
            {warning && <small className="warning">{warning}</small>}
            <span className="grow" />
            {choices && !done && <button className="line" disabled={busy || !merge} onClick={() => merge && onReplace(merge, false)}>Replace</button>}
            {choices && (
              <button className="line" disabled={busy || !merge} onClick={() => merge && onReplace(merge, true)}>{done ? 'Remove' : 'Replace and remove'}</button>
            )}
            {!done && <button onClick={() => onMark(!!choices)}>{choices ? 'Not duplicates' : 'Show again'}</button>}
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
                <option value="replace">{done ? 'Remove' : 'Replace'}</option>
                <option value="leave">Leave as is</option>
              </select>
            </td>
          )}
          <td><button aria-label={`${playing === c.id ? 'Pause' : 'Play'} ${nameOf(c)}`} disabled={c.fileMissing} onClick={() => onPlay(c.id)}>{playing === c.id ? 'Pause' : 'Play'}</button></td>
          <td title={c.file}>
            {nameOf(c)}{c.fileMissing && <span className="warning"> (file missing)</span>}
          </td>
          <td className="dim" title={c.file}>{folderOf(c)}</td>
          <td>{c.format}</td>
          <td className="num">{c.bitrate}</td>
          <td className="num">{time(c.length)}</td>
          <td className="num">{c.cues.length || ''}</td>
          <td>{'★'.repeat(c.rating ?? 0)}</td>
          <td title={c.tags.join(', ')}>{c.tags.join(', ')}</td>
          <td>{c.added?.slice(0, 10)}</td>
          <td title={c.playlists.join(', ')}>{c.playlists.join(', ')}</td>
        </tr>
      ))}
    </tbody>
  );
}
