import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import type { LibraryState, MyTag, Playlist } from '../shared/library.ts';
import { isFolder, isPlaylist, isProtected, titleOf, type ListedTrack } from '../shared/tracks.ts';
import { Cover } from './Cover.tsx';
import { classes } from './classes.ts';
import { Dot } from './Dot.tsx';
import type { Edit } from './useLibrary.ts';

interface Props {
  lib: LibraryState;
  tracks: ListedTrack[]; // the selected ones
  tagsOf: Map<string, Set<string>>;
  onRemove: (() => void) | null; // null: not in a playlist they can be taken out of
  onNewTag: (category: MyTag) => void;
  edit: Edit;
}

export function Inspector({ lib, tracks, tagsOf, onRemove, onNewTag, edit }: Props) {
  const [first] = tracks;
  if (!first) return <p className="sub">Select tracks to edit their rating, color, genre, comment and tags.</p>;

  const contentIds = tracks.map((t) => t.id);
  const one = tracks.length === 1;
  /** The value all selected tracks share, or undefined if they differ. */
  const common = <K extends keyof ListedTrack>(key: K) =>
    (tracks.every((t) => (t[key] ?? '') === (first[key] ?? '')) ? first[key] ?? '' : undefined);

  const rating = common('rating');
  const color = common('color');
  const setRating = (value: number) => edit('setTrackField', { contentIds, field: 'rating', value });
  const setColor = (value: string) => edit('setTrackField', { contentIds, field: 'color', value });

  return (
    <>
      {one && <Cover path={first.cover} size="l" />}
      <h2>{one ? titleOf(first) || 'Untitled' : `${tracks.length.toLocaleString()} tracks`}</h2>
      <div className="sub">{one ? [first.artist, first.album].filter(Boolean).join(' · ') : 'Edits apply to all of them.'}</div>

      <Group label="Rating">
        <div className="choices rate">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} className={classes(rating !== undefined && +rating >= n && 'on')}
              aria-label={`${n} star${n === 1 ? '' : 's'}`} onClick={() => setRating(n)}>★</button>
          ))}
          <button className="clear" onClick={() => setRating(0)}>Clear</button>
          {rating === undefined && <span className="dim">Mixed</span>}
        </div>
      </Group>

      <Group label="Color">
        <div className="choices">
          <button className={classes((color === '0' || color === '') && 'current')} onClick={() => setColor('0')}>None</button>
          {lib.colors.map((c) => (
            <button key={c.id} className={classes(color === c.id && 'current')} title={c.name} aria-label={c.name} onClick={() => setColor(c.id)}>
              <Dot color={c.id} />
            </button>
          ))}
        </div>
      </Group>

      {(['genre', 'comment'] as const).map((field) => {
        const value = common(field);
        return (
          <TextField key={`${field} ${contentIds.join()} ${value}`} label={field === 'genre' ? 'Genre' : 'Comment'} value={value}
            multiline={field === 'comment'} suggestions={field === 'genre' ? 'genres' : undefined}
            onSave={(text) => edit('setTrackField', { contentIds, field, value: text })} />
        );
      })}

      <AddToPlaylist playlists={lib.playlists} onAdd={(playlistId) => void edit('addTracks', { playlistId, contentIds })} />
      {onRemove && (
        <div className="field"><button className="line" onClick={onRemove}>Remove from this playlist</button></div>
      )}

      <Group label="My Tags">
        {lib.myTags.filter((c) => c.attribute === 1).map((category) => [
          <div key={category.id} className="cat">
            {category.name}
            <button title={`New tag in ${category.name}`} aria-label={`New tag in ${category.name}`} onClick={() => onNewTag(category)}>+</button>
          </div>,
          lib.myTags.filter((t) => t.parentId === category.id && t.attribute === 0).map((tag) => (
            <TagBox key={tag.id} name={tag.name} have={contentIds.filter((id) => tagsOf.get(id)?.has(tag.id)).length} of={contentIds.length}
              onChange={(on) => void edit(on ? 'addTag' : 'removeTag', { tagId: tag.id, contentIds })} />
          )),
        ])}
      </Group>
    </>
  );
}

const Group = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="field"><div className="label">{label}</div>{children}</div>
);

interface TextFieldProps {
  label: string;
  value: string | undefined; // undefined: the tracks differ
  multiline: boolean;
  suggestions: string | undefined;
  onSave: (text: string) => Promise<boolean>;
}

/**
 * Saves when you press Enter, leave the box or pick a suggestion, not on every letter.
 * Must be given a new key when the tracks or their value change.
 */
function TextField({ label, value, multiline, suggestions, onSave }: TextFieldProps) {
  const box = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  // React's onChange fires on every letter. The browser's own "change" event is the one wanted here.
  // Selecting another track removes this box before that event, so what was typed is saved on the way out too.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const start = el.value;
    let saved = start;
    const save = async () => {
      if (el.value === saved) return;
      saved = el.value;
      if (!await onSave(saved.trim())) el.value = saved = start;
    };
    const listen = () => void save();
    el.addEventListener('change', listen);
    return () => {
      el.removeEventListener('change', listen);
      listen();
    };
  }, []);
  const id = `f-${label}`;
  const shared = { id, defaultValue: value ?? '', placeholder: value === undefined ? 'Mixed' : '' };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline ? <textarea ref={box as Ref<HTMLTextAreaElement>} {...shared} />
        : <input ref={box as Ref<HTMLInputElement>} list={suggestions} {...shared} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}
    </div>
  );
}

function AddToPlaylist({ playlists, onAdd }: { playlists: Playlist[]; onAdd: (id: string) => void }) {
  const id = 'f-Addtoplaylist';
  const byId = new Map(playlists.map((p) => [p.id, p]));
  const pathOf = (p: Playlist | undefined): string => (p ? pathOf(byId.get(p.parentId)) + (isFolder(p) ? `${p.name} / ` : p.name) : '');
  const targets = playlists.filter((p) => isPlaylist(p) && !isProtected(p))
    .map((p) => ({ id: p.id, path: pathOf(p) })).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <div className="field">
      <label htmlFor={id}>Add to playlist</label>
      <select id={id} value="" onChange={(e) => onAdd(e.target.value)}>
        <option value="">Choose a playlist…</option>
        {targets.map((t) => <option key={t.id} value={t.id}>{t.path}</option>)}
      </select>
    </div>
  );
}

function TagBox({ name, have, of, onChange }: { name: string; have: number; of: number; onChange: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const some = have > 0 && have < of;
  useEffect(() => { if (box.current) box.current.indeterminate = some; });
  return (
    <label className="tag">
      <input ref={box} type="checkbox" checked={have === of} onChange={(e) => onChange(e.target.checked)} />
      {name}
    </label>
  );
}
