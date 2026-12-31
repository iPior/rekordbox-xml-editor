// Reads what a music file says about itself, the way rekordbox does when it imports one. It joins several
// values with a space, and uses the file name when there is no title.

import fs from 'node:fs';
import path from 'node:path';
import type { SongTags } from '../shared/library.ts';

/** The kinds of files that can be added, and rekordbox's number for each. */
export const FILE_TYPES: Record<string, number> = { '.mp3': 1, '.flac': 5, '.wav': 11, '.aif': 12, '.aiff': 12 };

type Read = (at: number, size: number) => Buffer;
type Field = 'title' | 'artist' | 'album' | 'genre' | 'comment' | 'isrc' | 'year' | 'trackNo' | 'bpm' | 'key';
type Found = Partial<Record<Field, string[]>>;
interface Raw { found: Found; length?: number }

const add = (found: Found, field: Field | undefined, values: string[]) => {
  const real = values.map((v) => v.replace(/\0+$/, '')).filter(Boolean);
  if (field && real.length) found[field] = [...(found[field] ?? []), ...real];
};

/* ---- FLAC ---- */

const FLAC_NAMES: Record<string, Field> = {
  TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', GENRE: 'genre', COMMENT: 'comment', ISRC: 'isrc', DATE: 'year', TRACKNUMBER: 'trackNo',
  BPM: 'bpm', INITIALKEY: 'key', KEY: 'key',
};

function readFlac(read: Read, start: number): Raw {
  const out: Raw = { found: {} };
  for (let at = start + 4, last = false; !last;) {
    const head = read(at, 4);
    if (head.length < 4) break;
    const size = head.readUIntBE(1, 3);
    const kind = head[0]! & 0x7f;
    if (kind === 0) {
      const info = read(at + 4, size);
      const rate = info.readUIntBE(10, 3) >> 4;
      if (rate) out.length = ((info[13]! & 0x0f) * 2 ** 32 + info.readUInt32BE(14)) / rate;
    } else if (kind === 4) {
      const tags = read(at + 4, size);
      let p = 4 + tags.readUInt32LE(0);
      const count = tags.readUInt32LE(p);
      p += 4;
      for (let n = 0; n < count; n++) {
        const length = tags.readUInt32LE(p);
        const tag = tags.toString('utf8', p + 4, p + 4 + length);
        const split = tag.indexOf('=');
        add(out.found, FLAC_NAMES[tag.slice(0, split).toUpperCase()], [tag.slice(split + 1)]);
        p += 4 + length;
      }
    }
    last = head[0]! >= 0x80;
    at += 4 + size;
  }
  return out;
}

/* ---- ID3, in MP3 and sometimes in WAV and AIFF ---- */

const ID3_NAMES: Record<string, Field> = {
  TIT2: 'title', TPE1: 'artist', TALB: 'album', TCON: 'genre', COMM: 'comment', TSRC: 'isrc', TDRC: 'year', TYER: 'year', TRCK: 'trackNo',
  TBPM: 'bpm', TKEY: 'key',
  TT2: 'title', TP1: 'artist', TAL: 'album', TCO: 'genre', COM: 'comment', TRC: 'isrc', TYE: 'year', TRK: 'trackNo',
};

const syncsafe = (b: Buffer, at: number) => ((b[at]! & 127) << 21) | ((b[at + 1]! & 127) << 14) | ((b[at + 2]! & 127) << 7) | (b[at + 3]! & 127);

function decode(data: Buffer, encoding: number): string {
  if (encoding === 0) return new TextDecoder('windows-1252').decode(data);
  if (encoding === 3) return data.toString('utf8');
  const swapped = encoding === 2 || (data[0] === 0xfe && data[1] === 0xff);
  const text = Buffer.from(data.subarray(0, data.length & ~1));
  return (swapped ? text.swap16() : text).toString('utf16le').replaceAll('\ufeff', '');
}

/** Returns how many bytes the tag takes up, or 0 when there is none. */
function readId3(read: Read, start: number, found: Found): number {
  const head = read(start, 10);
  if (head.length < 10 || head.toString('latin1', 0, 3) !== 'ID3') return 0;
  const version = head[3]!;
  const size = syncsafe(head, 6);
  let tag = read(start + 10, size);
  if (head[5]! & 0x80 && version < 4) tag = Buffer.from(tag.toString('latin1').replaceAll('\xff\x00', '\xff'), 'latin1');
  let p = head[5]! & 0x40 && version > 2 ? (version === 4 ? syncsafe(tag, 0) : tag.readUInt32BE(0) + 4) : 0;
  const [nameSize, headSize] = version === 2 ? [3, 6] : [4, 10];
  while (p + headSize <= tag.length && tag[p]) {
    const name = tag.toString('latin1', p, p + nameSize);
    const length = version === 2 ? tag.readUIntBE(p + 3, 3) : version === 4 ? syncsafe(tag, p + 4) : tag.readUInt32BE(p + 4);
    const field = ID3_NAMES[name];
    const data = tag.subarray(p + headSize, p + headSize + length);
    if (field && data.length > 1) {
      if (field === 'comment') { // encoding, language, a name for the comment, then the comment
        const [label, ...text] = decode(data.subarray(4), data[0]!).split('\0');
        if (!label && !found.comment) add(found, field, [text.join('')]);
      } else add(found, field, decode(data.subarray(1), data[0]!).split('\0'));
    }
    p += headSize + length;
  }
  return 10 + size + (head[5]! & 0x10 ? 10 : 0);
}

const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

function mp3Length(read: Read, start: number, fileSize: number): number | undefined {
  const data = read(start, 8192);
  for (let i = 0; i + 200 < data.length; i++) {
    if (data[i] !== 0xff || (data[i + 1]! & 0xe6) !== 0xe2) continue; // the start of a layer 3 frame
    const version = (data[i + 1]! >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
    const bitrate = BITRATES[version === 3 ? 1 : 2][data[i + 2]! >> 4];
    const rate = [44100, 48000, 32000][(data[i + 2]! >> 2) & 3];
    if (version === 1 || !bitrate || !rate) continue;
    const sampleRate = version === 3 ? rate : version === 2 ? rate / 2 : rate / 4;
    const mono = data[i + 3]! >> 6 === 3;
    const info = i + 4 + (version === 3 ? (mono ? 17 : 32) : mono ? 9 : 17);
    // Files with a changing bitrate say how many frames they have.
    if (/^(Xing|Info)$/.test(data.toString('latin1', info, info + 4)) && data[info + 7]! & 1) {
      return (data.readUInt32BE(info + 8) * (version === 3 ? 1152 : 576)) / sampleRate;
    }
    return ((fileSize - start - i) * 8) / (bitrate * 1000);
  }
  return undefined;
}

/* ---- WAV and AIFF, which are made of named blocks ---- */

const INFO_NAMES: Record<string, Field> = { INAM: 'title', IART: 'artist', IPRD: 'album', IGNR: 'genre', ICMT: 'comment', ICRD: 'year' };

function readBlocks(read: Read, fileSize: number, wav: boolean): Raw {
  const out: Raw = { found: {} };
  const info: Found = {};
  const number = (b: Buffer, at: number) => (wav ? b.readUInt32LE(at) : b.readUInt32BE(at));
  let perSecond = 0;
  for (let at = 12; at + 8 <= fileSize;) {
    const head = read(at, 8);
    if (head.length < 8) break;
    const name = head.toString('latin1', 0, 4);
    const size = number(head, 4);
    if (wav && name === 'fmt ') perSecond = read(at + 8, 16).readUInt32LE(8);
    else if (wav && name === 'data' && perSecond) out.length = Math.min(size, fileSize - at - 8) / perSecond;
    else if (!wav && name === 'COMM') {
      const c = read(at + 8, 18);
      const rate = c.readUInt32BE(10) * 2 ** (c.readUInt16BE(8) - 16383 - 31);
      if (rate) out.length = c.readUInt32BE(2) / rate;
    } else if (/^id3 $/i.test(name)) readId3(read, at + 8, out.found);
    else if (wav && name === 'LIST') {
      const list = read(at + 8, size);
      for (let p = 4; list.toString('latin1', 0, 4) === 'INFO' && p + 8 <= list.length;) {
        const length = list.readUInt32LE(p + 4);
        add(info, INFO_NAMES[list.toString('latin1', p, p + 4)], [list.toString('utf8', p + 8, p + 8 + length)]);
        p += 8 + length + (length % 2);
      }
    }
    at += 8 + size + (size % 2);
  }
  out.found = { ...info, ...out.found };
  return out;
}

/* ---- */

function readRaw(read: Read, fileSize: number): Raw {
  const kind = read(0, 12).toString('latin1');
  if (kind.startsWith('RIFF')) return readBlocks(read, fileSize, true);
  if (kind.startsWith('FORM')) return readBlocks(read, fileSize, false);
  const found: Found = {};
  const start = readId3(read, 0, found);
  if (read(start, 4).toString('latin1') === 'fLaC') return readFlac(read, start);
  return { found, length: mp3Length(read, start, fileSize) };
}

/** A file whose tags can't be read still gets its file name as the title. */
export function readTags(file: string): SongTags {
  const fd = fs.openSync(file, 'r');
  let raw: Raw = { found: {} };
  try {
    const fileSize = fs.fstatSync(fd).size;
    raw = readRaw((at, size) => {
      const data = Buffer.alloc(Math.max(0, Math.min(size, fileSize - at)));
      return data.subarray(0, fs.readSync(fd, data, 0, data.length, at));
    }, fileSize);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err; // a RangeError means the tags are cut off
  } finally {
    fs.closeSync(fd);
  }
  const text = (field: Field) => raw.found[field]?.join(' ') ?? '';
  return {
    title: text('title') || path.basename(file, path.extname(file)),
    artist: text('artist'), album: text('album'), genre: text('genre'), comment: text('comment'), isrc: text('isrc'),
    year: parseInt(text('year'), 10) || 0,
    trackNo: parseInt(text('trackNo'), 10) || 0,
    length: Math.floor(raw.length ?? 0),
    bpm: parseFloat(raw.found.bpm?.[0] ?? '') || 0,
    key: raw.found.key?.[0]?.trim() ?? '',
  };
}
