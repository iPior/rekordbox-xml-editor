// Moves music files to another folder. A file is never overwritten, and only goes away here once it is there.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { copyFile, mkdir, rename, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fail, messageOf } from './errors.ts';

/** A file that already is where it should be has the same `from` and `to`. */
export interface FileMove { from: string; to: string; size: number }

/** Whether a file was moved already. Fails when it is in neither place, or when another file has taken its new one. */
export function hasMoved({ from, to, size }: FileMove): boolean {
  const there = fs.statSync(to, { throwIfNoEntry: false });
  if (from !== to && fs.existsSync(from)) return there ? fail(`There is another "${path.posix.basename(to)}" in ${path.posix.dirname(to)} now.`) : false;
  return there?.size === size || fail(`"${path.posix.basename(from)}" is no longer in ${path.posix.dirname(from)}.`);
}

async function hashOf(file: string) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/** For another drive, where a file can't simply be renamed. */
export async function moveByCopy(from: string, to: string) {
  const half = `${to}.rbm-tmp`; // so a copy that was cut off never looks like a song
  try {
    await copyFile(from, half);
    if (await hashOf(half) !== await hashOf(from)) fail('the copy was not the same');
    const { atime, mtime } = await stat(from);
    await utimes(half, atime, mtime);
    if (fs.existsSync(to)) fail('there is another file with that name');
    await rename(half, to);
  } finally {
    await rm(half, { force: true });
  }
  try {
    await rm(from);
  } catch (err) {
    await rm(to, { force: true });
    throw err;
  }
}

async function moveOne(from: string, to: string) {
  try {
    await mkdir(path.dirname(to), { recursive: true });
    if (fs.existsSync(to)) fail('there is another file with that name');
    await rename(from, to).catch((err: NodeJS.ErrnoException) => (err.code === 'EXDEV' ? moveByCopy(from, to) : Promise.reject(err)));
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    const why = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? 'another program may have it open' : messageOf(err);
    fail(`"${path.posix.basename(from)}" couldn't be moved to ${path.posix.dirname(to)}, because ${why}.`);
  }
}

/** Moves all of them, or none. Returns what puts them back. */
export async function moveAll(moves: FileMove[]): Promise<() => Promise<void>> {
  const done: FileMove[] = [];
  const putBack = async () => {
    // One that can't go back is found in its new place next time.
    for (const { from, to } of done.splice(0).reverse()) await moveOne(to, from).catch(() => {});
  };
  try {
    for (const move of moves) {
      if (hasMoved(move)) continue;
      await moveOne(move.from, move.to);
      done.push(move);
    }
  } catch (err) {
    await putBack();
    throw err;
  }
  return putBack;
}
