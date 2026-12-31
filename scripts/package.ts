// Puts the built app in a folder that runs on any Windows computer, and makes a zip of it: `bun run package`.
// Electron comes with everything a program needs. It starts what is in resources/app.

import electron from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const NAME = 'Rekordbox Manager';
const root = path.join(import.meta.dirname, '..');
const release = path.join(root, 'release');
const folder = path.join(release, NAME);
const app = path.join(folder, 'resources', 'app');
const { name, version, description, type, main, dependencies } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (process.platform !== 'win32') throw new Error('This only works on Windows.');
fs.rmSync(release, { recursive: true, force: true });
fs.cpSync(path.dirname(electron as unknown as string), folder, { recursive: true });
fs.renameSync(path.join(folder, 'electron.exe'), path.join(folder, `${NAME}.exe`));
fs.rmSync(path.join(folder, 'resources', 'default_app.asar'));

fs.cpSync(path.join(root, 'out'), path.join(app, 'out'), { recursive: true });
// The same name as when it runs from source, so the two share their settings and are never open at the same time.
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name, version, description, type, main, dependencies }, null, 2));
for (const module of Object.keys(dependencies)) {
  const from = path.join(root, 'node_modules', module);
  const to = path.join(app, 'node_modules', module);
  for (const part of ['package.json', 'LICENSE', 'lib', `prebuilds/${process.platform}-${process.arch}.node`]) {
    fs.cpSync(path.join(from, part), path.join(to, part), { recursive: true });
  }
}

const zip = path.join(release, `${NAME} ${version}.zip`);
// Windows' own tar. Another one that is found first may not know zip files.
execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', release, NAME]);
console.log(`Made ${folder}\nand ${zip} (${Math.round(fs.statSync(zip).size / 1e6)} MB)`);
