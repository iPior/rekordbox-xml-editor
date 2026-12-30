// Runs the tests inside Electron's own Node, because that is where the database code runs.
const { spawn } = require('node:child_process');
const path = require('node:path');

const SHARDS = 4;
const run = (i) => new Promise((resolve) => {
  const child = spawn(require('electron'), [path.join(__dirname, 'store-tests.js')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SHARD: `${i}/${SHARDS}` },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => { console.log(out.trim()); resolve(code === 0); });
});

Promise.all(Array.from({ length: SHARDS }, (_, i) => run(i))).then((ok) => process.exit(ok.every(Boolean) ? 0 : 1));
