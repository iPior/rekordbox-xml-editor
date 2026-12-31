// Runs the tests inside Electron's own Node, because that is where the database code runs.
import electron from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';

const SHARDS = 10;
const program = electron as unknown as string; // outside Electron, the package is just the path to it
const run = (file: string, shard = '0/1') => new Promise<boolean>((resolve) => {
  const child = spawn(program, [path.join(import.meta.dirname, file)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SHARD: shard },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => { console.log(out.trim()); resolve(code === 0); });
});

const ok = await Promise.all([
  run('tracks-tests.ts'),
  run('duplicates-tests.ts'),
  ...Array.from({ length: SHARDS }, (_, i) => run('store-tests.ts', `${i}/${SHARDS}`)),
]);
process.exit(ok.every(Boolean) ? 0 : 1);
