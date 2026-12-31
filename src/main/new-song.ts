// What rekordbox 7.3 writes for a song it has imported but not analyzed yet. It offers to analyze it when it opens.

import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SongTags } from '../shared/library.ts';
import type { Database } from './db.ts';
import { FILE_TYPES } from './tags.ts';

type Values = Record<string, string | number | null>;

// Columns that aren't here are null.
const NOT_ANALYZED: Values = {
  FileNameS: '', BPM: 0, BitRate: 0, BitDepth: 0, Rating: 0, KeyID: '0', ColorID: '0', DJPlayCount: 0, ImagePath: '',
  AnalysisDataPath: '', DiscNo: 0, Subtitle: '', SampleRate: 0, Analysed: 0, ReleaseDate: '',
  ContentLink: 14, // changes once a song is analyzed
  ModifiedByRBM: '', HotCueAutoLoad: 'on', DeliveryControl: 'on', DeliveryComment: '', Lyricist: '',
  SamplerTrackInfo: 0, SamplerPlayOffset: 0, SamplerGain: 0, VideoAssociate: '0', LyricStatus: 0, ServiceID: 0,
  OrgFolderPath: '', Reserved1: '', ExtInfo: 'null',
};

const day = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

export function newId(db: Database, table: string): string {
  for (;;) {
    const id = String(randomInt(1_000_000, 2 ** 28));
    if (!db.prepare(`select 1 from ${table} where ID = ?`).get(id)) return id;
  }
}

/** Everything about a file that goes in the library, other than its artist, album and genre. `name`: when it gets another one. */
export function songValues(file: string, tags: SongTags, name = path.basename(file)): Values {
  const { size, ino, birthtime } = fs.statSync(file, { bigint: true });
  return {
    ...NOT_ANALYZED,
    FileNameL: name, FileSize: Number(size), FileType: FILE_TYPES[path.extname(file).toLowerCase()] ?? 0,
    rb_file_id: String(ino), // Windows' own ID for the file
    Title: tags.title, Length: tags.length, TrackNo: tags.trackNo, ReleaseYear: tags.year, ISRC: tags.isrc, Commnt: tags.comment,
    StockDate: day(new Date()), DateCreated: day(birthtime),
  };
}

/** The IDs that say which library and computer a song belongs to. */
export function ownerValues(db: Database): Values {
  const own = db.prepare<[], { MasterDBID: string; DeviceID: string | null }>('select DBID MasterDBID, DeviceID from djmdProperty').get();
  if (!own?.DeviceID) throw new Error("The library's own ID was not found.");
  return own;
}
