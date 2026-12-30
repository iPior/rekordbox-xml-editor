// Runs the tests inside Electron's own Node, because that is where the database code runs.
import electron from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';

const SHARDS = 4;
const program = electron as unknown as string; // outside Electron, the package is just the path to it
const run = (i: number) => new Promise<boolean>((resolve) => {
  const child = spawn(program, [path.join(import.meta.dirname, 'store-tests.ts')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SHARD: `${i}/${SHARDS}` },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => { console.log(out.trim()); resolve(code === 0); });
});

const ok = await Promise.all(Array.from({ length: SHARDS }, (_, i) => run(i)));
process.exit(ok.every(Boolean) ? 0 : 1);
