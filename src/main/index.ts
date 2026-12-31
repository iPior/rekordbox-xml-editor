import { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, shell } from 'electron';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ActionName, Actions, Dropped, LibraryChoice, Reply } from '../shared/messages.ts';
import { readCover } from './covers.ts';
import { fail, messageOf } from './errors.ts';
import { configuredLibrary, defaultLibrary, hasLibrary, runningPrograms } from './locate.ts';
import { serveSong } from './songs.ts';
import { Store } from './store.ts';

// Test runs point these at throwaway folders instead of the real library.
if (process.env.RBM_DATA_DIR) app.setPath('userData', process.env.RBM_DATA_DIR);
// In the user's own folder, not AppData, so uninstalling an app never takes the backups with it.
const dataRoot = process.env.RBM_DATA_DIR || path.join(app.getPath('home'), 'Rekordbox Manager');
if (!app.requestSingleInstanceLock()) app.exit(); // two windows would fight over the working copy
protocol.registerSchemesAsPrivileged([
  { scheme: 'cover', privileges: { standard: true, secure: true } },
  { scheme: 'song', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);
nativeTheme.themeSource = 'dark'; // until the window says otherwise
const appData = process.env.RBM_APPDATA || app.getPath('appData');

let win: BrowserWindow | null = null;
let store: Store | null = null;
let current: string | null = null;

const settingsFile = () => path.join(dataRoot, 'settings.json');
const same = (a: string | null, b: string | null) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function readSettings(): { folders?: string[] } {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function libraries(): LibraryChoice[] {
  const configured = configuredLibrary(appData);
  const dirs = [configured, defaultLibrary(appData), ...(readSettings().folders ?? [])].filter((dir) => dir != null);
  return dirs
    .filter((dir, i) => dirs.findIndex((d) => same(d, dir)) === i)
    .map((dir) => ({ dir, available: hasLibrary(dir), configured: same(dir, configured), current: same(dir, current) }))
    .filter((l) => l.available || l.configured);
}

function openLibrary(dir: string): Dropped {
  // Each library keeps its own pending changes and backups.
  const id = createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 12);
  const next = new Store({
    libraryDir: dir,
    dataDir: path.join(dataRoot, 'libraries', id),
    runningPrograms,
  });
  const dropped = next.open();
  store?.close();
  store = next;
  current = dir;
  return dropped;
}

function ensureOpen(): Dropped {
  if (store) return [];
  const found = libraries().find((l) => l.available); // the library rekordbox uses comes first
  if (!found) throw new Error('No rekordbox library was found. Connect the drive it is on, or choose its folder.');
  return openLibrary(found.dir);
}

const opened = () => store ?? fail('No library is open.');

const actions: { [A in ActionName]: (...input: Parameters<Actions[A]>) => ReturnType<Actions[A]> | Promise<ReturnType<Actions[A]>> } = {
  load: () => ensureOpen(),
  refresh: () => (store ? store.refresh() : ensureOpen()),
  edit: ({ type, input }) => opened().edit(type, input),
  missing: () => opened().missing(),
  leftovers: () => opened().leftovers(),
  duplicates: () => opened().duplicates(),
  markNotDuplicates: ({ ids, on }) => opened().markNotDuplicates(ids, on),
  compareFolders: () => opened().compareFolders(),
  linkFolder: ({ dir, playlistId }) => opened().linkFolder(dir, playlistId),
  keepInPlaylist: ({ playlistId, on }) => opened().keepInPlaylist(playlistId, on),
  chooseMusicFolder: async () => {
    if (!win) return;
    const from = opened();
    const pick = await dialog.showOpenDialog(win, { title: 'Choose your music folder', properties: ['openDirectory'] });
    if (!pick.canceled && pick.filePaths[0]) from.setMusicFolder(pick.filePaths[0]);
  },
  sync: ({ files }) => opened().sync(files),
  inbox: () => opened().inbox(),
  chooseInbox: async () => {
    if (!win) return;
    const from = opened();
    const pick = await dialog.showOpenDialog(win, { title: 'Choose the folder your downloads go in', properties: ['openDirectory'] });
    if (!pick.canceled && pick.filePaths[0]) from.setInbox(pick.filePaths[0]);
  },
  fileSongs: ({ files, to }) => opened().fileSongs(files, to),
  removeSongs: ({ files }) => opened().removeSongs(files),
  undo: () => opened().undo(),
  discard: () => opened().discard(),
  apply: () => opened().apply(),
  restore: ({ id }) => opened().restore(id),
  switchLibrary: ({ dir }) => {
    if (!libraries().some((l) => l.available && same(l.dir, dir))) throw new Error('That library is not available.');
    return openLibrary(dir);
  },
  chooseLibrary: async () => {
    if (!win) return [];
    const pick = await dialog.showOpenDialog(win, { title: 'Choose the folder that contains master.db', properties: ['openDirectory'] });
    const dir = pick.filePaths[0];
    if (pick.canceled || !dir) return [];
    if (!hasLibrary(dir)) throw new Error('There is no master.db in that folder.');
    const dropped = openLibrary(dir);
    const settings = readSettings();
    settings.folders = [...new Set([...(settings.folders ?? []), dir])];
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
    return dropped;
  },
  showBackups: async () => { await shell.openPath(opened().backupDir); },
  setWhite: ({ white }) => { nativeTheme.themeSource = white ? 'light' : 'dark'; },
};

// Actions run one at a time, so an edit can never land in the middle of an apply.
let queue: Promise<unknown> = Promise.resolve();

ipcMain.handle('rbm', (event, name: ActionName, input: unknown) => {
  if (!win || event.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(actions, name)) throw new Error('Not allowed');
  const run = actions[name] as (input: unknown) => unknown;
  const job = queue.then(async () => {
    const reply: Reply = { libraries: [] };
    try {
      reply.result = await run(input ?? {});
    } catch (err) {
      reply.error = messageOf(err);
    }
    reply.libraries = libraries();
    if (store?.db) {
      reply.state = store.state();
      reply.backups = store.backups().map(({ id, createdAt, reason, size }) => ({ id, createdAt, reason, size }));
    }
    return reply;
  });
  queue = job.catch(() => {});
  return job;
});

app.on('second-instance', () => { win?.restore(); win?.focus(); });

void app.whenReady().then(() => {
  protocol.handle('cover', async ({ url }) => {
    const cover = current && await readCover(current, url);
    return cover ? new Response(cover.data, { headers: { 'content-type': cover.type, 'cache-control': 'max-age=86400' } }) : new Response(null, { status: 404 });
  });
  // "song://track/12" is the file of track 12. Besides those, only files in the inbox and the music folder can be asked for.
  protocol.handle('song', (request) => {
    const { host, pathname } = new URL(request.url);
    const id = decodeURIComponent(pathname.slice(1));
    return serveSong((host === 'file' ? store?.looseSong(id) : store?.fileOf(id)) ?? null, request);
  });
  const created = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 940,
    minHeight: 560,
    show: false, // until the page has its colors
    backgroundColor: '#000000',
    title: 'Rekordbox Manager',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true },
  });
  win = created;
  created.once('ready-to-show', () => created.show());
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Only reloading the page itself is allowed, which `bun run dev` does after a change.
  created.webContents.on('will-navigate', (e) => { if (e.url !== created.webContents.getURL()) e.preventDefault(); });
  // `bun run dev` serves the window from a local address so changes show up right away.
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void created.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void created.loadFile(path.join(import.meta.dirname, '../renderer/index.html'));
});

app.on('window-all-closed', () => {
  store?.close();
  app.quit();
});
