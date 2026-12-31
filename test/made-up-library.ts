// A small made-up library for the tests. Never touches a real one.
import Database from 'better-sqlite3-multiple-ciphers';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { openDb } from '../src/main/db.ts';
import { KEY } from '../src/main/key.ts';
import { Store } from '../src/main/store.ts';

const COMMON = `UUID text, rb_data_status integer default 0, rb_local_data_status integer default 0,
  rb_local_deleted integer default 0, rb_local_synced integer default 0, usn integer, rb_local_usn integer,
  created_at text not null, updated_at text not null`;
export const T0 = '2026-01-01 00:00:00.000 +00:00';
export const XML = `<?xml version="1.0" encoding="UTF-8"?>

<MASTER_PLAYLIST Version="3.0.0" AutomaticSync="0">
  <PRODUCT Name="rekordbox" Version="6.8.1" Company="Pioneer DJ"/>
  <PLAYLISTS>
    <NODE Id="A" ParentId="0" Attribute="1" Timestamp="1" Lib_Type="0" CheckType="0"/>
    <NODE Id="B" ParentId="A" Attribute="0" Timestamp="1" Lib_Type="0" CheckType="0"/>
    <NODE Id="C" ParentId="0" Attribute="0" Timestamp="1" Lib_Type="0" CheckType="0"/>
  </PLAYLISTS>
</MASTER_PLAYLIST>
`;

export function setup(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbm-test-'));
  const libraryDir = path.join(root, 'library');
  fs.mkdirSync(libraryDir);
  const file = path.join(libraryDir, 'master.db');
  const db = new Database(file);
  db.pragma(`cipher='sqlcipher'`);
  db.pragma('legacy=4');
  db.pragma(`key='${KEY}'`);
  db.pragma('journal_mode=wal');
  db.exec(`
    create table djmdContent (ID text primary key, Title text, ArtistID text, AlbumID text, GenreID text, KeyID text,
      BPM integer, Length integer, Rating integer, ColorID text, Commnt text, StockDate text, DJPlayCount integer, FolderPath text, FileNameL text,
      FileSize integer, FileType integer, BitRate integer, SamplerTrackInfo integer default 0, ImagePath text, rb_file_id text,
      FileNameS text, TrackNo integer, BitDepth integer, ReleaseYear integer, MasterDBID text, MasterSongID text, AnalysisDataPath text, DiscNo integer,
      Subtitle text, SampleRate integer, Analysed integer, ReleaseDate text, DateCreated text, ContentLink integer, ModifiedByRBM text, HotCueAutoLoad text,
      DeliveryControl text, DeliveryComment text, Lyricist text, ISRC text, SamplerPlayOffset integer, SamplerGain integer, VideoAssociate text,
      LyricStatus integer, ServiceID integer, OrgFolderPath text, Reserved1 text, ExtInfo text, DeviceID text, ${COMMON});
    create table djmdProperty (DBID text primary key, BaseDBDrive text, CurrentDBDrive text, DeviceID text);
    create table djmdCue (ID text primary key, ContentID text, Kind integer, InMsec integer, Comment text, ${COMMON});
    create table djmdSongHistory (ID text primary key, HistoryID text, ContentID text, TrackNo integer, ${COMMON});
    create table djmdSongSampler (ID text primary key, SamplerID text, ContentID text, ${COMMON});
    create table djmdMixerParam (ID text primary key, ContentID text, GainHigh integer, ${COMMON});
    create table contentFile (ID text primary key, ContentID text, Path text, ${COMMON});
    create table djmdArtist (ID text primary key, Name text, ${COMMON});
    create table djmdAlbum (ID text primary key, Name text, Compilation integer, ${COMMON});
    create table djmdKey (ID text primary key, ScaleName text, ${COMMON});
    create table djmdGenre (ID text primary key, Name text, ${COMMON});
    create table djmdColor (ID text primary key, SortKey integer, Commnt text, ${COMMON});
    create table djmdPlaylist (ID text primary key, Seq integer, Name text, ImagePath text, Attribute integer,
      ParentID text, SmartList text, ${COMMON});
    create table djmdSongPlaylist (ID text primary key, PlaylistID text, ContentID text, TrackNo integer, ${COMMON});
    create table djmdMyTag (ID text primary key, Seq integer, Name text, Attribute integer, ParentID text, ${COMMON});
    create table djmdSongMyTag (ID text primary key, MyTagID text, ContentID text, TrackNo integer, ${COMMON});
    create table agentRegistry (registry_id text primary key, int_1 integer, created_at text, updated_at text);
    insert into agentRegistry values ('localUpdateCount', 100, '${T0}', '${T0}');`);
  const add = (table: string, r: Record<string, string | number>) => {
    const v: Record<string, string | number> = { created_at: T0, updated_at: T0, ...r };
    const k = Object.keys(v);
    db.prepare(`insert into ${table} (${k}) values (${k.map((x) => '@' + x)})`).run(v);
  };
  for (let i = 1; i <= 5; i++) add('djmdContent', { ID: `${i}`, Title: `Track ${i}`, BPM: 12800, Rating: 0, ColorID: '0', Commnt: '' });
  add('djmdContent', { ID: '9', Title: 'Synced', Rating: 0, ColorID: '0', Commnt: '', usn: 7 });
  add('djmdGenre', { ID: '50', Name: 'House' });
  add('djmdColor', { ID: '2', SortKey: 2, Commnt: 'Red' });
  add('djmdPlaylist', { ID: '10', Seq: 1, Name: 'Folder', Attribute: 1, ParentID: 'root' });
  add('djmdPlaylist', { ID: '11', Seq: 1, Name: 'Inside', Attribute: 0, ParentID: '10' });
  add('djmdPlaylist', { ID: '12', Seq: 2, Name: 'Top', Attribute: 0, ParentID: 'root' });
  add('djmdPlaylist', { ID: '200000', Seq: 3, Name: 'CUE Analysis Playlist', Attribute: 0, ParentID: 'root' });
  for (let i = 1; i <= 4; i++) add('djmdSongPlaylist', { ID: `s${i}`, PlaylistID: '11', ContentID: `${i}`, TrackNo: i });
  add('djmdMyTag', { ID: '1', Seq: 1, Name: 'Mood', Attribute: 1, ParentID: 'root', usn: 1 });
  add('djmdMyTag', { ID: '20', Seq: 1, Name: 'Dark', Attribute: 0, ParentID: '1', usn: 2 });
  db.close();
  fs.writeFileSync(path.join(libraryDir, 'masterPlaylists6.xml'), XML);

  const running: string[] = [];
  const make = () => new Store({ libraryDir, dataDir: path.join(root, 'data'), runningPrograms: async () => [...running] });
  const store = make();
  store.open();
  const stores = [store];
  t.after(() => {
    stores.forEach((s) => s.close());
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    store, running, libraryDir, file,
    reopen: () => { const s = make(); stores.push(s); return s; },
    xml: () => fs.readFileSync(path.join(libraryDir, 'masterPlaylists6.xml'), 'utf8'),
    live: (sql: string) => { const d = openDb(file); try { return d.prepare<[], Record<string, string | number | null>>(sql).all(); } finally { d.close(); } },
    order: (id: string) => store.state().entries.filter((e) => e.playlistId === id).map((e) => e.contentId).join(''),
    find: (name: string) => store.state().playlists.find((p) => p.name === name),
  };
}

// Tracks 1-4 are in "Inside" (11). Their files are in `music`, which the library knows by another drive letter.
export function withMusic(t: TestContext, files: Record<string, string>, tracks: [id: string, name: string, size: number][]) {
  const s = setup(t);
  const music = path.join(path.dirname(s.libraryDir), 'music').replace(/\\/g, '/');
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(music, name)), { recursive: true });
    fs.writeFileSync(path.join(music, name), text);
  }
  const inLibrary = (name: string) => (process.platform === 'win32' ? `Q:/${music.slice(3)}/${name}` : `${music}/${name}`);
  const sql = (fn: (d: Database.Database) => void) => { const d = openDb(s.file); try { fn(d); } finally { d.close(); } };
  sql((d) => {
    const drives = process.platform === 'win32' ? ['Q:/', music.slice(0, 3)] : [null, null];
    d.prepare('insert into djmdProperty values (?, ?, ?, ?)').run('1', ...drives, 'this-computer');
    for (const [id, name, size] of tracks) {
      d.prepare('update djmdContent set FolderPath = ?, FileSize = ? where ID = ?').run(inLibrary(name), size, id);
    }
  });
  s.store.refresh();
  return { ...s, music, inLibrary, sql };
}
