'use strict';

const $ = (id) => document.getElementById(id);
const ROW = 28;
const COLORS = { 1: '#ff7eb6', 2: '#f0483e', 3: '#ff9a3c', 4: '#f5d63d', 5: '#4fc860', 6: '#4fd6d6', 7: '#4c8dff', 8: '#a86cf0' };
const COLUMNS = [
  ['no', '#', 'num'], ['title', 'Title'], ['artist', 'Artist'], ['bpm', 'BPM', 'num'], ['key', 'Key'], ['genre', 'Genre'],
  ['rating', 'Rating'], ['color', ''], ['comment', 'Comment'], ['tags', 'My Tags'], ['length', 'Time', 'num'],
];

let lib = null; // latest state from the main process
let libraries = [];
let backups = [];
let byId = new Map();
let tagsOf = new Map(); // track id -> Set of tag ids
let view = { kind: 'all' };
let sort = { key: 'title', dir: 1 };
let rows = [];
let selected = new Set(); // row keys: entry id inside a playlist, track id elsewhere
let anchor = 0;
let cursor = 0;
let closed = new Set(JSON.parse(localStorage.getItem('closedFolders') || '[]'));
let drag = null;

function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria') || k === 'role' || k === 'list') el.setAttribute(k.replace(/^aria(?=[A-Z])/, 'aria-').toLowerCase(), v);
    else el[k] = v;
  }
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

/* ---- talking to the main process ---- */

let toastTimer;
function toast(text, bad = false) {
  $('toast').textContent = text;
  $('toast').classList.toggle('bad', bad);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, bad ? 7000 : 3500);
}

async function call(name, input, errorBox) {
  const reply = await window.rbm(name, input);
  libraries = reply.libraries;
  if (reply.state) {
    lib = reply.state;
    backups = reply.backups;
    index();
  }
  render();
  if (errorBox) errorBox.textContent = reply.error ?? '';
  if (reply.error && !errorBox) toast(reply.error, true);
  if (Array.isArray(reply.result) && reply.result.length) {
    toast(`No longer possible, so removed from your changes: ${reply.result.join('; ')}`, true);
  }
  return !reply.error;
}

const edit = (type, input) => call('edit', { type, input });

const titleOf = (t) => t.title || (t.spotify ? 'Spotify track' : '');

function index() {
  byId = new Map(lib.tracks.map((t) => [t.id, t]));
  tagsOf = new Map();
  for (const { contentId, tagId } of lib.trackTags) {
    if (!tagsOf.has(contentId)) tagsOf.set(contentId, new Set());
    tagsOf.get(contentId).add(tagId);
  }
  const names = new Map(lib.myTags.map((t) => [t.id, t.name]));
  for (const t of lib.tracks) {
    t.tags = [...(tagsOf.get(t.id) ?? [])].map((id) => names.get(id)).filter(Boolean).join(', ');
    t.text = [titleOf(t), t.artist, t.album, t.genre, t.comment, t.tags].filter(Boolean).join(' ').toLowerCase();
  }
  if (view.kind === 'playlist' && !lib.playlists.some((p) => p.id === view.id)) view = { kind: 'all' };
}

/* ---- which rows to show ---- */

const isPlaylist = (p) => p.attribute === 0;
const isFolder = (p) => p.attribute === 1;
const isProtected = (p) => p.id === '100000' || p.id === '200000';
const inPlaylist = () => view.kind === 'playlist';
const filtering = () => !!($('search').value.trim() || $('bpm-min').value || $('bpm-max').value || $('key').value || +$('rating').value);
const canReorder = () => inPlaylist() && sort.key === 'no' && sort.dir === 1 && !filtering();

function duplicates() {
  const groups = new Map();
  for (const t of lib.tracks) {
    const key = `${t.title ?? ''}|${t.artist ?? ''}`.toLowerCase().replace(/[^\p{L}\p{N}|]+/gu, '');
    if (key.startsWith('|')) continue; // no title to compare
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.length - b.length);
    let run = [g[0]];
    const flush = () => { if (run.length > 1) out.push(...run); };
    for (const t of g.slice(1)) { // same name but a clearly different length is another version
      if (t.length - run.at(-1).length > 3) { flush(); run = []; }
      run.push(t);
    }
    flush();
  }
  return out;
}

function computeRows() {
  let list;
  if (inPlaylist()) {
    list = lib.entries.filter((e) => e.playlistId === view.id && byId.has(e.contentId))
      .map((e) => ({ key: e.id, no: e.trackNo, t: byId.get(e.contentId) }));
  } else {
    let tracks = lib.tracks;
    if (view.kind === 'loose') {
      const used = new Set(lib.entries.map((e) => e.contentId));
      tracks = tracks.filter((t) => !used.has(t.id));
    } else if (view.kind === 'dupes') tracks = duplicates();
    list = tracks.map((t, i) => ({ key: t.id, no: i + 1, t }));
  }
  const words = $('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const min = +$('bpm-min').value || 0;
  const max = +$('bpm-max').value || Infinity;
  const key = $('key').value;
  const rating = +$('rating').value;
  list = list.filter(({ t }) => words.every((w) => t.text.includes(w)) &&
    ((!min && max === Infinity) || (t.bpm >= min && t.bpm <= max)) && (!key || t.key === key) && t.rating >= rating);
  const value = (r) => (sort.key === 'no' ? r.no : r.t[sort.key]);
  list.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const blankX = x == null || x === '';
    const blankY = y == null || y === '';
    if (blankX || blankY) return blankX - blankY; // blanks always go last
    const n = typeof x === 'number' ? x - y : x.localeCompare(y, undefined, { sensitivity: 'base', numeric: true });
    return n * sort.dir || a.no - b.no;
  });
  rows = list;
  const present = new Set(rows.map((r) => r.key));
  selected = new Set([...selected].filter((k) => present.has(k)));
  cursor = Math.max(0, Math.min(cursor, rows.length - 1));
  anchor = Math.max(0, Math.min(anchor, rows.length - 1));
}

/* ---- drawing ---- */

const time = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
const selectedRows = () => rows.filter((r) => selected.has(r.key));
const selectedTracks = () => [...new Map(selectedRows().map((r) => [r.t.id, r.t])).values()];

function render() {
  renderHeader();
  if (!lib) {
    $('spacer').replaceChildren(h('div.empty', {}, 'No library is open. Connect the drive it is on, or choose a folder above.'));
    return;
  }
  renderTree();
  renderFilters();
  renderRows();
  renderInspector();
  renderDialogs();
}

function renderHeader() {
  const label = (l) => l.dir + (l.configured ? ' (used by rekordbox)' : '') + (l.available ? '' : ' (not connected)');
  $('library').replaceChildren(
    ...(libraries.some((l) => l.current) ? [] : [h('option', { value: '', selected: true, disabled: true }, 'None open')]),
    ...libraries.map((l) => h('option', { value: l.dir, selected: l.current, disabled: !l.available }, label(l))),
    h('option', { value: '?' }, 'Choose a folder…'),
  );
  $('library').title = $('library').selectedOptions[0]?.textContent ?? '';
  const notices = [];
  const configured = libraries.find((l) => l.configured);
  const current = libraries.find((l) => l.current);
  if (configured && current && !configured.current) {
    notices.push(h('div', {}, configured.available
      ? `Rekordbox uses the library in ${configured.dir}. You are looking at a different one.`
      : `Rekordbox uses the library in ${configured.dir}, which isn't connected. This is the copy in ${current.dir}, so it may be out of date.`));
  }
  if (lib?.libraryChanged) {
    notices.push(h('div', {}, 'This library has changed on disk since it was loaded.',
      h('button', { onclick: () => call('refresh') }, 'Reload')));
  }
  $('notices').replaceChildren(...notices);
  const n = lib?.pending.length ?? 0;
  $('show-pending').textContent = n ? `Review ${n} change${n === 1 ? '' : 's'}` : 'No changes';
  $('show-pending').classList.toggle('primary', n > 0);
  for (const id of ['show-pending', 'show-backups', 'show-missing', 'new-playlist', 'new-folder']) $(id).disabled = !lib;
}

function setView(v) {
  view = v;
  sort = v.kind === 'playlist' || v.kind === 'dupes' ? { key: 'no', dir: 1 } : { key: 'title', dir: 1 };
  selected.clear();
  cursor = anchor = 0;
  $('list').scrollTop = 0;
  render();
}

function renderTree() {
  const counts = new Map();
  for (const e of lib.entries) counts.set(e.playlistId, (counts.get(e.playlistId) ?? 0) + 1);
  const kids = new Map();
  for (const p of lib.playlists) {
    if (!kids.has(p.parentId)) kids.set(p.parentId, []);
    kids.get(p.parentId).push(p);
  }
  const fixed = (kind, name) => h(`button.node${view.kind === kind ? '.on' : ''}`, { onclick: () => setView({ kind }) }, h('span.name', {}, name));
  const out = [fixed('all', 'All tracks'), fixed('loose', 'Not in any playlist'), fixed('dupes', 'Possible duplicates'),
    h('div.group', {}, 'Playlists')];

  const add = (parentId, depth) => {
    for (const p of kids.get(parentId) ?? []) {
      const folder = isFolder(p);
      const open = !closed.has(p.id);
      const el = h(`button.node${view.id === p.id ? '.on' : ''}`, {
        title: p.name,
        draggable: !isProtected(p),
        onclick: () => (folder ? toggleFolder(p.id) : setView({ kind: 'playlist', id: p.id })),
        oncontextmenu: (e) => { e.preventDefault(); playlistMenu(p, e.clientX, e.clientY); },
        ondragstart: (e) => { drag = { playlist: p }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.name); },
        ondragend: () => { drag = null; },
      }, h('span.arrow', {}, folder ? (open ? '▾' : '▸') : ''), h('span.name', {}, p.name),
      folder ? null : h('span.n', {}, String(counts.get(p.id) ?? 0)));
      if (folder) el.setAttribute('aria-expanded', open);
      el.style.paddingLeft = `${8 + depth * 14}px`;
      dropTarget(el, () => (drag?.tracks ? isPlaylist(p) && !isProtected(p) : drag?.playlist && drag.playlist.id !== p.id), () => {
        if (drag.tracks) edit('addTracks', { playlistId: p.id, contentIds: drag.tracks });
        else if (folder) edit('movePlaylist', { id: drag.playlist.id, parentId: p.id });
        else edit('movePlaylist', { id: drag.playlist.id, parentId: p.parentId, beforeId: p.id });
      });
      out.push(el);
      if (folder && open) add(p.id, depth + 1);
    }
  };
  add('root', 0);
  const scroll = $('tree').scrollTop;
  $('tree').replaceChildren(...out);
  $('tree').scrollTop = scroll;
}

function toggleFolder(id) {
  closed.has(id) ? closed.delete(id) : closed.add(id);
  localStorage.setItem('closedFolders', JSON.stringify([...closed]));
  renderTree();
}

function dropTarget(el, accepts, onDrop) {
  el.ondragover = (e) => { if (accepts()) { e.preventDefault(); el.classList.add('drop'); } };
  el.ondragleave = () => el.classList.remove('drop');
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove('drop'); if (accepts()) onDrop(); drag = null; };
}

function renderFilters() {
  const keys = [...new Set(lib.tracks.map((t) => t.key).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const chosen = $('key').value;
  $('key').replaceChildren(h('option', { value: '' }, 'Any'), ...keys.map((k) => h('option', { value: k, selected: k === chosen }, k)));
  $('genres').replaceChildren(...lib.genres.map((g) => h('option', { value: g })));
}

function renderRows() {
  computeRows();
  $('head').replaceChildren(...COLUMNS.map(([key, name, cls]) => h(`button${cls ? `.${cls}` : ''}${sort.key === key ? '.on' : ''}`, {
    ariaLabel: `Sort by ${name || 'colour'}`,
    onclick: () => { sort = { key, dir: sort.key === key ? -sort.dir : 1 }; renderRows(); },
  }, name + (sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''))));
  $('count').textContent = `${rows.length.toLocaleString()} track${rows.length === 1 ? '' : 's'}`;
  drawVisible();
}

function drawVisible() {
  const list = $('list');
  const spacer = $('spacer');
  spacer.style.height = `${rows.length * ROW}px`;
  if (!rows.length) {
    spacer.replaceChildren(h('div.empty', {}, filtering() ? 'No tracks match these filters.'
      : inPlaylist() ? 'This playlist is empty. Drag tracks onto its name to add them.' : 'Nothing here.'));
    return;
  }
  const first = Math.max(0, Math.floor(list.scrollTop / ROW) - 8);
  const last = Math.min(rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW) + 8);
  spacer.replaceChildren(...rows.slice(first, last).map((r, i) => drawRow(r, first + i)));
}

function drawRow(r, i) {
  const { t } = r;
  const on = selected.has(r.key);
  const el = h(`div.row${on ? '.on' : ''}`, { role: 'option', ariaSelected: on, draggable: true },
    h('span.num.dim', {}, String(r.no)), h('span', { title: titleOf(t) }, titleOf(t)), h('span', { title: t.artist ?? '' }, t.artist ?? ''),
    h('span.num', {}, t.bpm ? t.bpm.toFixed(1) : ''), h('span', {}, t.key ?? ''), h('span.dim', { title: t.genre ?? '' }, t.genre ?? ''),
    h('span.stars', {}, '★'.repeat(t.rating)), h('span', {}, COLORS[t.color] ? dot(t.color) : ''),
    h('span.dim', { title: t.comment ?? '' }, t.comment ?? ''), h('span.dim', { title: t.tags }, t.tags), h('span.num.dim', {}, time(t.length)));
  el.style.top = `${i * ROW}px`;
  el.dataset.key = r.key;
  el.onmousedown = (e) => {
    if (e.button !== 0) return;
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey;
    el.pickOnClick = plain && selected.has(r.key); // keep the selection in case this starts a drag
    if (!el.pickOnClick) pick(i, e);
  };
  el.onclick = (e) => { if (el.pickOnClick) pick(i, e); };
  el.ondragstart = (e) => {
    const chosen = selected.has(r.key) ? selectedRows() : [r];
    drag = { tracks: chosen.map((x) => x.t.id), entries: inPlaylist() ? chosen.map((x) => x.key) : null };
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', `${chosen.length} tracks`);
  };
  el.ondragend = () => { drag = null; };
  dropTarget(el, () => drag?.entries && canReorder() && !drag.entries.includes(r.key),
    () => edit('reorderTracks', { playlistId: view.id, entryIds: drag.entries, beforeId: r.key }));
  return el;
}

function dot(color) {
  const d = h('span.dot');
  d.style.background = COLORS[color];
  return d;
}

function pick(i, { shiftKey, ctrlKey, metaKey }) {
  const key = rows[i].key;
  if (shiftKey) {
    selected = new Set(rows.slice(Math.min(anchor, i), Math.max(anchor, i) + 1).map((r) => r.key));
  } else if (ctrlKey || metaKey) {
    selected.has(key) ? selected.delete(key) : selected.add(key);
    anchor = i;
  } else {
    selected = new Set([key]);
    anchor = i;
  }
  cursor = i;
  markSelected();
  renderInspector();
}

// Updates rows in place: redrawing them would cancel a drag that starts with this same click.
function markSelected() {
  for (const el of $('spacer').children) {
    const on = selected.has(el.dataset.key);
    el.classList.toggle('on', on);
    el.setAttribute('aria-selected', on);
  }
}

function renderInspector() {
  const tracks = selectedTracks();
  const box = $('inspector');
  if (!tracks.length) {
    box.replaceChildren(h('p.sub', {}, 'Select tracks to edit their rating, colour, genre, comment and tags.'));
    return;
  }
  const ids = tracks.map((t) => t.id);
  const common = (key) => (tracks.every((t) => (t[key] ?? '') === (tracks[0][key] ?? '')) ? tracks[0][key] ?? '' : undefined);
  const set = (field, value) => edit('setTrackField', { contentIds: ids, field, value });
  const field = (label, control) => {
    control.id = `f-${label.replace(/\s/g, '')}`;
    return h('div.field', {}, h('label', { htmlFor: control.id }, label), control);
  };
  const text = (tag, name) => {
    const value = common(name);
    const el = h(tag, { value: value ?? '', placeholder: value === undefined ? 'Mixed' : '' });
    el.onchange = () => set(name, el.value.trim());
    if (tag === 'input') el.onkeydown = (e) => { if (e.key === 'Enter') el.blur(); };
    return el;
  };

  const rating = common('rating');
  const rate = h('div.choices.rate', {}, [1, 2, 3, 4, 5].map((n) => h(`button${rating >= n ? '.on' : ''}`, {
    ariaLabel: `${n} star${n === 1 ? '' : 's'}`, onclick: () => set('rating', n),
  }, '★')), h('button.clear', { onclick: () => set('rating', 0) }, 'Clear'), rating === undefined ? h('span.dim', {}, 'Mixed') : null);

  const color = common('color');
  const colors = h('div.choices', {}, h(`button${color === '0' || color === '' ? '.on' : ''}`, { onclick: () => set('color', '0') }, 'None'),
    lib.colors.map((c) => h(`button${color === c.id ? '.on' : ''}`, { title: c.name, ariaLabel: c.name, onclick: () => set('color', c.id) }, dot(c.id))));

  const genre = text('input', 'genre');
  genre.setAttribute('list', 'genres');

  const paths = new Map([['root', '']]);
  const path = (p) => (p ? path(lib.playlists.find((x) => x.id === p.parentId)) + (isFolder(p) ? `${p.name} / ` : p.name) : '');
  const targets = lib.playlists.filter((p) => isPlaylist(p) && !isProtected(p)).map((p) => [p.id, path(p)]).sort((a, b) => a[1].localeCompare(b[1]));
  const addTo = h('select', {}, h('option', { value: '' }, 'Choose a playlist…'), targets.map(([id, name]) => h('option', { value: id }, name)));
  addTo.onchange = () => edit('addTracks', { playlistId: addTo.value, contentIds: ids });

  const tags = lib.myTags.filter((c) => c.attribute === 1).map((cat) => [
    h('div.cat', {}, cat.name, h('button', { title: `New tag in ${cat.name}`, ariaLabel: `New tag in ${cat.name}`, onclick: async () => {
      const name = await ask(`New tag in ${cat.name}`);
      if (name) edit('createTag', { name, categoryId: cat.id });
    } }, '+')),
    lib.myTags.filter((t) => t.parentId === cat.id && t.attribute === 0).map((tag) => {
      const n = ids.filter((id) => tagsOf.get(id)?.has(tag.id)).length;
      const check = h('input', { type: 'checkbox', checked: n === ids.length, indeterminate: n > 0 && n < ids.length });
      check.onchange = () => edit(check.checked ? 'addTag' : 'removeTag', { tagId: tag.id, contentIds: ids });
      return h('label.tag', {}, check, tag.name);
    }),
  ]);

  const one = tracks.length === 1;
  const playlist = inPlaylist() && lib.playlists.find((p) => p.id === view.id);
  const scroll = box.scrollTop;
  box.replaceChildren(
    h('h2', {}, one ? titleOf(tracks[0]) || 'Untitled' : `${tracks.length.toLocaleString()} tracks`),
    h('div.sub', {}, one ? [tracks[0].artist, tracks[0].album].filter(Boolean).join(' · ') : 'Edits apply to all of them.'),
    h('div.field', {}, h('div.label', {}, 'Rating'), rate),
    h('div.field', {}, h('div.label', {}, 'Colour'), colors),
    field('Genre', genre),
    field('Comment', text('textarea', 'comment')),
    field('Add to playlist', addTo),
    playlist && isPlaylist(playlist) && !isProtected(playlist)
      ? h('div.field', {}, h('button', { onclick: removeSelected }, 'Remove from this playlist')) : '',
    h('div.field', {}, h('div.label', {}, 'My Tags'), tags.flat(2)),
  );
  box.scrollTop = scroll;
}

const removeSelected = () => edit('removeTracks', { playlistId: view.id, entryIds: selectedRows().map((r) => r.key) });

/* ---- dialogs and menus ---- */

function renderDialogs() {
  $('pending-list').replaceChildren(...(lib.pending.length ? lib.pending.map((label) => h('li', {}, label)) : [h('li', {}, 'Nothing yet')]));
  for (const id of ['undo', 'discard', 'apply']) $(id).disabled = !lib.pending.length;
  $('discard').textContent = 'Discard all';
  const configured = libraries.find((l) => l.configured);
  $('pending-warning').hidden = !configured || configured.current;
  $('pending-warning').textContent = `Rekordbox uses the library in ${configured?.dir}, so changes applied here won't show up there.`;
  $('backup-list').replaceChildren(...(backups.length ? backups.map((b) => h('li', {},
    h('div.grow', {}, new Date(b.createdAt).toLocaleString(), h('small', {}, `${b.reason} · ${Math.round(b.size / 1048576)} MB`)),
    twoStep('Restore', () => busy(() => call('restore', { id: b.id }, $('backup-error')), 'Backup restored.')))) : [h('li', {}, 'No backups yet')]));
}

// A button that asks for a second click before doing something hard to reverse.
function twoStep(label, action) {
  const b = h('button', {}, label);
  b.onclick = () => {
    if (b.dataset.armed) return action();
    b.dataset.armed = '1';
    b.textContent = lib.pending.length ? 'Confirm: also drops pending changes' : 'Confirm restore';
  };
  return b;
}

async function busy(action, done) {
  const buttons = [...document.querySelectorAll('dialog[open] button')];
  buttons.forEach((b) => { b.disabled = true; });
  document.body.style.cursor = 'progress';
  const ok = await action();
  document.body.style.cursor = '';
  document.querySelectorAll('dialog[open] [data-close], #open-backups').forEach((b) => { b.disabled = false; });
  if (ok) {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    toast(done);
  }
}

function ask(title, value = '') {
  $('ask-title').textContent = title;
  $('ask-input').value = value;
  $('ask').returnValue = '';
  $('ask').showModal();
  $('ask-input').select();
  return new Promise((resolve) => {
    $('ask').onclose = () => resolve($('ask').returnValue === 'ok' ? $('ask-input').value.trim() : '');
  });
}

function playlistMenu(p, x, y) {
  const items = [];
  const create = (folder) => async () => {
    const name = await ask(folder ? 'New folder' : 'New playlist');
    if (name) edit('createPlaylist', { name, folder, parentId: isFolder(p) ? p.id : p.parentId });
  };
  if (!isProtected(p)) {
    items.push(['Rename', async () => { const name = await ask('Rename', p.name); if (name && name !== p.name) edit('renamePlaylist', { id: p.id, name }); }]);
    if (p.parentId !== 'root') items.push(['Move to top level', () => edit('movePlaylist', { id: p.id, parentId: 'root' })]);
  }
  items.push(['New playlist here', create(false)], ['New folder here', create(true)]);
  if (!isProtected(p)) items.push(['Delete', () => edit('deletePlaylist', { id: p.id })]);
  const menu = $('menu');
  menu.replaceChildren(...items.map(([name, run]) => h('button', { role: 'menuitem', onclick: () => { menu.hidden = true; run(); } }, name)));
  menu.hidden = false;
  menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 8)}px`;
  menu.firstChild.focus();
}

/* ---- missing files ---- */

const folderOf = (p) => p.slice(0, p.lastIndexOf('/'));

async function showMissing() {
  const reply = await window.rbm('missing');
  if (reply.error) { toast(reply.error, true); return; }
  const { tracks, offline } = reply.result;
  const fixable = tracks.filter((t) => t.options.length && (t.playlists.length || !t.options[0].contentId));
  const unused = tracks.filter((t) => t.options.length && !fixable.includes(t));
  const lost = tracks.filter((t) => !t.options.length);
  const n = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;

  $('missing-summary').textContent = [
    !tracks.length ? 'Every track has its file.' : `${n(tracks.length, 'track')} can't find the music file.`,
    fixable.length ? `The same file is in another folder for the ${fixable.length === 1 ? 'one' : fixable.length.toLocaleString()} below.` : '',
    offline ? `${n(offline, 'track')} not checked, because the drive isn't connected.` : '',
  ].filter(Boolean).join(' ');

  const picks = fixable.map((t) => {
    const check = h('input', { type: 'checkbox', checked: !t.options[0].extras.length, onchange: () => count() });
    const choice = t.options.length > 1
      ? h('select', { ariaLabel: `File for ${t.title}`, onchange: () => describe() }, t.options.map((o) => h('option', { value: o.path }, folderOf(o.file)))) : null;
    const note = h('small');
    const option = () => (choice ? t.options.find((o) => o.path === choice.value) : t.options[0]);
    const describe = () => {
      const o = option();
      note.textContent = (choice ? '' : `Now in ${folderOf(o.file)}. `) + (o.contentId
        ? `Already in your library, so ${t.playlists.join(', ')} will use that track.` : 'This track will use that file.')
        + (o.extras.length ? ` The broken track has ${o.extras.join(' and ')} that the other one doesn't.` : '');
      note.classList.toggle('warning', o.extras.length > 0);
    };
    describe();
    const row = h('li', {}, h('label', {}, check, h('span', {}, [t.title || 'Untitled', t.artist].filter(Boolean).join(' – '),
      h('small', {}, `Was in ${folderOf(t.file)}`), choice, note)));
    return { t, check, option, row };
  });
  const chosen = () => picks.filter((p) => p.check.checked);
  const count = () => {
    $('reconnect').textContent = `Reconnect ${n(chosen().length, 'track')}`;
    $('reconnect').disabled = !chosen().length;
  };
  count();

  $('missing-list').replaceChildren(...picks.map((p) => p.row));
  $('missing-list').hidden = $('missing-none').hidden = $('reconnect').hidden = !picks.length;
  const rest = [...unused.map((t) => [t, 'Not in any playlist, and its file is already in your library as another track']),
    ...lost.map((t) => [t, 'No file with the same name and size was found'])];
  $('missing-rest').hidden = !rest.length;
  $('missing-rest').firstElementChild.textContent = `${n(rest.length, picks.length ? 'other track' : 'track')} with nothing to fix here`;
  $('missing-rest').lastElementChild.replaceChildren(...rest.map(([t, why]) => h('li', {}, [t.title || 'Untitled', t.artist].filter(Boolean).join(' – '),
    h('small', {}, `${t.file}. ${why}.`))));
  $('missing-error').textContent = '';
  $('missing-none').onclick = () => { picks.forEach((p) => { p.check.checked = false; }); count(); };
  $('reconnect').onclick = async () => {
    const items = chosen().map((p) => ({ id: p.t.id, path: p.option().path }));
    await busy(() => call('edit', { type: 'reconnectTracks', input: { items } }, $('missing-error')),
      'Added to your changes. Review them to save to the library.');
    $('missing-none').disabled = false;
    count();
  };
  if (!$('missing').open) $('missing').showModal();
}

/* ---- events ---- */

document.addEventListener('mousedown', (e) => { if (!$('menu').contains(e.target)) $('menu').hidden = true; });
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
for (const id of ['search', 'bpm-min', 'bpm-max', 'key', 'rating']) {
  $(id).oninput = () => { if (lib) { $('list').scrollTop = 0; renderRows(); renderInspector(); } };
}
$('list').onscroll = drawVisible;
new ResizeObserver(() => { if (lib) drawVisible(); }).observe($('list'));

$('library').onchange = async (e) => {
  const dir = e.target.value;
  view = { kind: 'all' };
  selected.clear();
  await call(dir === '?' ? 'chooseLibrary' : 'switchLibrary', { dir });
};
$('new-playlist').onclick = async () => { const name = await ask('New playlist'); if (name) edit('createPlaylist', { name }); };
$('new-folder').onclick = async () => { const name = await ask('New folder'); if (name) edit('createPlaylist', { name, folder: true }); };
$('show-pending').onclick = () => { $('pending-error').textContent = ''; $('pending').showModal(); };
$('show-missing').onclick = showMissing;
$('show-backups').onclick = () => { $('backup-error').textContent = ''; renderDialogs(); $('backups').showModal(); };
$('open-backups').onclick = () => call('showBackups');
$('undo').onclick = () => call('undo', null, $('pending-error'));
$('discard').onclick = () => {
  if ($('discard').textContent === 'Discard all') $('discard').textContent = 'Confirm discard';
  else call('discard', null, $('pending-error'));
};
$('apply').onclick = () => busy(() => call('apply', null, $('pending-error')), 'Changes applied. A backup was made first.');

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('menu').hidden = true;
  const typing = e.target.closest('input, textarea, select');
  if (!lib || document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); $('search').select(); }
  if (typing) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && lib.pending.length) call('undo');
});

$('list').onkeydown = (e) => {
  if (!rows.length) return;
  const page = Math.floor($('list').clientHeight / ROW) - 1;
  const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[e.key];
  if (step) {
    e.preventDefault();
    const i = Math.max(0, Math.min(rows.length - 1, selected.size ? cursor + step : 0));
    const top = i * ROW;
    const list = $('list');
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
    pick(i, { shiftKey: e.shiftKey });
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
    e.preventDefault();
    selected = new Set(rows.map((r) => r.key));
    markSelected();
    renderInspector();
  } else if (/^[0-5]$/.test(e.key) && selected.size && !e.ctrlKey && !e.altKey) {
    edit('setTrackField', { contentIds: selectedTracks().map((t) => t.id), field: 'rating', value: +e.key });
  } else if (e.key === 'Delete' && inPlaylist() && selected.size) removeSelected();
};

// Notice drives being connected and rekordbox saving while this window was in the background.
// Only the header is redrawn, so the click that focused the window still lands on what was there.
window.addEventListener('focus', async () => {
  const reply = await window.rbm('load');
  libraries = reply.libraries;
  if (lib && reply.state) lib.libraryChanged = reply.state.libraryChanged;
  if (lib) renderHeader();
});
call('load');
