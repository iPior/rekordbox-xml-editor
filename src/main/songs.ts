// Music files, for listening to them in the window. They are only read, never changed.

import fs from 'node:fs/promises';
import path from 'node:path';

const TYPES: Record<string, string> = { '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const CHUNK = 256 * 1024;

/** Answers a request for a music file, or for the part of it that is asked for. */
export async function serveSong(file: string | null, request: Request): Promise<Response> {
  const refuse = (status: number, headers = {}) => new Response(null, { status, headers: { 'access-control-allow-origin': '*', ...headers } });
  if (!file) return refuse(404);
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return refuse(415);
  const size = await fs.stat(file).then((s) => (s.isFile() ? s.size : null), () => null);
  if (size == null) return refuse(404);

  const [, from, to] = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/) ?? [];
  const start = Number(from ?? 0);
  const end = Math.min(to ? Number(to) + 1 : size, size); // not included
  if (from && start >= end) return refuse(416, { 'content-range': `bytes */${size}` });

  let at = start;
  // Opened again for each part, so a paused song never keeps rekordbox or Explorer from moving its file.
  const read = async () => {
    const handle = await fs.open(file);
    try {
      const part = Buffer.alloc(Math.min(CHUNK, end - at));
      const { bytesRead } = await handle.read(part, 0, part.length, at);
      return part.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  };
  const body = () => new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const part = await read();
      if (part.length) controller.enqueue(part);
      at += part.length;
      if (!part.length || at >= end) controller.close();
    },
  });
  return new Response(request.method === 'HEAD' ? null : body(), {
    status: from ? 206 : 200,
    headers: {
      'access-control-allow-origin': '*', // the window is not on the same address as its songs
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-type': type,
      'content-length': String(end - start),
      ...(from && { 'content-range': `bytes ${start}-${end - 1}/${size}` }),
    },
  });
}
