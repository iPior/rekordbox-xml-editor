// Runs a script inside Electron's own Node, because that is where the database code runs.
import electron from 'electron';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const [script = '', ...args] = process.argv.slice(2);
const { status } = spawnSync(electron as unknown as string, [path.join(import.meta.dirname, script), ...args], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
process.exit(status ?? 1);
