const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Store } = require('../lib/store');
const { configuredLibrary, defaultLibrary, hasLibrary, runningPrograms } = require('../lib/locate');

// Test runs point these at throwaway folders instead of the real library.
if (process.env.RBM_DATA_DIR) app.setPath('userData', process.env.RBM_DATA_DIR);
// In the user's own folder, not AppData, so uninstalling an app never takes the backups with it.
const dataRoot = process.env.RBM_DATA_DIR || path.join(app.getPath('home'), 'Rekordbox Manager');
if (!app.requestSingleInstanceLock()) app.exit(); // two windows would fight over the working copy
const appData = process.env.RBM_APPDATA || app.getPath('appData');

let win;
let store = null;
let current = null;

const settingsFile = () => path.join(dataRoot, 'settings.json');
const same = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function libraries() {
  const configured = configuredLibrary(appData);
  const dirs = [configured, defaultLibrary(appData), ...(readSettings().folders ?? [])].filter(Boolean);
  return dirs
    .filter((dir, i) => dirs.findIndex((d) => same(d, dir)) === i)
    .map((dir) => ({ dir, available: hasLibrary(dir), configured: same(dir, configured), current: same(dir, current) }))
    .filter((l) => l.available || l.configured);
}

function openLibrary(dir) {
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

function ensureOpen() {
  if (store) return [];
  const found = libraries().find((l) => l.available); // the library rekordbox uses comes first
  if (!found) throw new Error('No rekordbox library was found. Connect the drive it is on, or choose its folder.');
  return openLibrary(found.dir);
}

const actions = {
  load: () => ensureOpen(),
  refresh: () => (store ? store.refresh() : ensureOpen()),
  edit: ({ type, input }) => store.edit(type, input),
  missing: () => store.missing(),
  undo: () => store.undo(),
  discard: () => store.discard(),
  apply: () => store.apply(),
  restore: ({ id }) => store.restore(id),
  switchLibrary: ({ dir }) => {
    if (!libraries().some((l) => l.available && same(l.dir, dir))) throw new Error('That library is not available.');
    return openLibrary(dir);
  },
  chooseLibrary: async () => {
    const pick = await dialog.showOpenDialog(win, { title: 'Choose the folder that contains master.db', properties: ['openDirectory'] });
    if (pick.canceled) return [];
    const dir = pick.filePaths[0];
    if (!hasLibrary(dir)) throw new Error('There is no master.db in that folder.');
    const dropped = openLibrary(dir);
    const settings = readSettings();
    settings.folders = [...new Set([...(settings.folders ?? []), dir])];
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
    return dropped;
  },
  showBackups: () => shell.openPath(store.backupDir),
};

// Actions run one at a time, so an edit can never land in the middle of an apply.
let queue = Promise.resolve();

ipcMain.handle('rbm', (event, name, input) => {
  if (event.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(actions, name)) throw new Error('Not allowed');
  const job = queue.then(async () => {
    const reply = {};
    try {
      reply.result = await actions[name](input ?? {});
    } catch (err) {
      reply.error = err.message;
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

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 940,
    minHeight: 560,
    backgroundColor: '#16181c',
    title: 'Rekordbox Manager',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Only reloading the page itself is allowed, which `bun run dev` does after a change.
  win.webContents.on('will-navigate', (e) => { if (e.url !== win.webContents.getURL()) e.preventDefault(); });
  // `bun run dev` serves the window from a local address so changes show up right away.
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(path.join(__dirname, '../renderer/index.html'));
});

app.on('window-all-closed', () => {
  store?.close();
  app.quit();
});
