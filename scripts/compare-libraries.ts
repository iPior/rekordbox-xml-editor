// Lists every row that differs between two copies of a library. Changes neither of them.
// bun run compare-libraries <before> <after>

import type { Database } from '../src/main/db.ts';
import { messageOf } from '../src/main/errors.ts';
import { libraryFolder, readCopy } from './library-copy.ts';

type Row = Record<string, unknown>;
type Table = Map<string, Row>;

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function readTables(db: Database): Map<string, Table> {
  const names = db.prepare<[], string>(`
    select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name`).pluck().all();
  return new Map(names.map((name) => {
    const key = db.prepare<[string], string>('select name from pragma_table_info(?) where pk > 0 order by pk').pluck().all(name);
    const rows: Table = new Map();
    for (const row of db.prepare<[], Row>(`select * from ${quote(name)}`).iterate()) {
      const id = JSON.stringify(key.length ? key.map((k) => row[k]) : Object.values(row));
      let unique = id;
      for (let n = 2; rows.has(unique); n++) unique = `${id} (${n})`; // identical rows in a table without a key
      rows.set(unique, row);
    }
    return [name, rows];
  }));
}

const show = (v: unknown) => (Buffer.isBuffer(v) ? `<${v.length} bytes ${v.toString('hex', 0, 16)}>` : JSON.stringify(v));
const same = (a: unknown, b: unknown) => (Buffer.isBuffer(a) && Buffer.isBuffer(b) ? a.equals(b) : a === b);

export function compareLibraries(before: string, after: string): string[] {
  const [old, now] = [before, after].map((dir) => readCopy(libraryFolder(dir), readTables)) as [Map<string, Table>, Map<string, Table>];
  const out: string[] = [];
  for (const name of [...new Set([...old.keys(), ...now.keys()])].sort()) {
    const a = old.get(name);
    const b = now.get(name);
    if (!a || !b) {
      out.push(`${name}: table ${b ? 'added' : 'removed'}`);
      if (!b) continue;
    }
    for (const [id, row] of b) {
      const was = a?.get(id);
      const columns = Object.keys(row).filter((c) => !was || !(c in was) || !same(was[c], row[c]));
      if (!was) out.push(`${name} ${id}: added`, ...columns.map((c) => `    ${c} = ${show(row[c])}`));
      else if (columns.length) out.push(`${name} ${id}: changed`, ...columns.map((c) => `    ${c}: ${show(was[c])} -> ${show(row[c])}`));
    }
    for (const id of a?.keys() ?? []) if (!b.has(id)) out.push(`${name} ${id}: removed`);
  }
  return out;
}

if (import.meta.main) {
  try {
    const [before, after] = process.argv.slice(2);
    if (!before || !after) throw new Error('Usage: bun run compare-libraries <folder before> <folder after>');
    const lines = compareLibraries(before, after);
    console.log(lines.length ? lines.join('\n') : 'No differences.');
  } catch (err) {
    console.error(messageOf(err));
    process.exitCode = 1;
  }
}
