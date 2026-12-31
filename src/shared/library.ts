// What the window is told about a library.

export interface Track {
  id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  genre: string | null;
  key: string | null;
  bpm: number | null;
  length: number | null;
  rating: number | null;
  color: string | null;
  comment: string | null;
  added: string | null;
  plays: number | null;
  spotify: 0 | 1 | null;
  folder: string | null; // name of the folder its file is in
  format: string | null; // "MP3"
  cover: string | null; // where rekordbox keeps the image, inside the library's own folder
}

export interface Playlist {
  id: string;
  name: string;
  parentId: string; // 'root' at the top level
  attribute: number; // 0 playlist, 1 folder, 4 intelligent playlist
  seq: number;
}

/** A track's place in a playlist. */
export interface Entry {
  id: string;
  playlistId: string;
  contentId: string;
  trackNo: number;
}

export interface Color {
  id: string;
  name: string;
}

export interface MyTag {
  id: string;
  name: string;
  parentId: string;
  attribute: number; // 0 tag, 1 category
}

export interface TrackTag {
  contentId: string;
  tagId: string;
}

export interface Library {
  tracks: Track[];
  playlists: Playlist[];
  entries: Entry[];
  genres: string[];
  colors: Color[];
  myTags: MyTag[];
  trackTags: TrackTag[];
}

export interface LibraryState extends Library {
  pending: string[];
  libraryChanged: boolean;
  filesLeft: number; // files of removed tracks that couldn't be moved yet
}

/** A file that matches a missing one. */
export interface FoundFile {
  path: string; // as the library writes it
  file: string; // where it is on disk
  contentId: string | null; // set when another track already uses it
  extras: string[]; // what the broken track has that the other one lacks
}

export interface MissingTrack {
  id: string;
  title: string | null;
  artist: string | null;
  path: string;
  file: string;
  playlists: string[];
  options: FoundFile[]; // best first
}

export interface MissingReport {
  tracks: MissingTrack[];
  offline: number; // tracks on drives that aren't connected
}

/** A music file whose place in the library doesn't match its folder. */
export interface SyncSong {
  file: string;
  name: string;
  kind: 'new' | 'moved' | 'place'; // not in the library, moved to this folder, or not in its playlist
  contentId: string | null;
  playlistId: string; // the one that goes with its folder
  place: boolean; // whether it still has to be put in that playlist
  leaves: { id: string; name: string }[]; // the playlist of the folder it was in, when it is taken out of that one
  stays: string[]; // other playlists that a moved song stays in
  was: string | null; // the folder a moved file was in
  copy: string | null; // the folder of a track in the library with the same file name
}

export interface SyncFolder {
  dir: string; // inside the music folder, '' for the music folder itself
  name: string;
  files: number;
  added: number; // files that aren't in the library
  duplicates: number; // left alone, because they were replaced by another copy
  playlistId: string | null;
  sure: boolean; // false when the playlist is only a guess
  songs: SyncSong[];
  waiting: { playlist: string; count: number }[]; // songs left alone, because they still have to be sorted
  home: string; // the playlist folder a new playlist would go in
}

export interface SyncReport {
  root: string | null; // the music folder
  connected: boolean;
  folders: SyncFolder[];
  unsupported: number; // files of a kind that can't be added
  leaving: { id: string; name: string; count: number; kept: boolean }[]; // playlists that songs were moved out of. `kept`: they stay in it
}

/** What a music file says about itself. */
export interface SongTags {
  title: string;
  artist: string;
  album: string;
  genre: string;
  comment: string;
  isrc: string;
  year: number;
  trackNo: number;
  length: number; // in seconds
  bpm: number; // 0 when the file doesn't say, like the others
  key: string;
}

/** What a song that isn't a track yet is called where tracks go by their ID. */
export const fileId = (file: string) => `file:${file}`;
export const fileOfId = (id: string) => (id.startsWith('file:') ? id.slice('file:'.length) : null);

/** A song that is the same as a listed one, or another version of it. */
export interface SongMatch {
  id: string; // of the track, or a fileId()
  name: string; // of its file
  format: string;
  length: number | null;
  listed: boolean; // it is a file in the same list, not a track
  fileMissing: boolean; // it is a track, but its file is gone
  playlists: string[];
}

/** A file in the inbox, or one that was left over in the music folder. */
export interface FileSong extends SongFields {
  file: string;
  name: string;
  dir: string; // inside the folder that was looked in, '' for that folder itself
  contentId: string | null; // when rekordbox has this file already
  format: string;
  copies: SongMatch[];
  versions: SongMatch[];
}
type SongFields = Pick<SongTags, 'title' | 'artist' | 'album' | 'genre' | 'comment' | 'bpm' | 'key' | 'length'>;

/** A folder with its playlist, that songs can be filed into. */
export interface Place {
  dir: string; // inside the music folder
  playlistId: string;
  files: number;
}

/** Songs that aren't tracks yet, and where they can go. */
export interface LeftoverReport {
  root: string | null; // the music folder
  connected: boolean; // everything was found
  songs: FileSong[];
  places: Place[];
  parents: { dir: string; home: string }[]; // where a new subgenre can go, and the playlist folder that goes with it
}

export interface InboxReport extends LeftoverReport {
  folder: string | null; // the inbox
  unsupported: number; // files of a kind that can't be added
}

/** One of several tracks that are the same song. */
export interface Copy {
  id: string;
  title: string | null;
  artist: string | null;
  file: string; // where it is on disk
  fileMissing: boolean; // false when its drive isn't connected
  format: string; // "MP3"
  lossless: boolean;
  bitrate: number | null;
  length: number | null;
  cues: string[]; // one text per cue point, the same for the same cue. Without the one rekordbox adds by itself
  rating: number | null;
  tags: string[];
  added: string | null;
  playlists: string[];
  synced: boolean; // managed by Cloud Library Sync, so it can't be edited
}

export interface DuplicateGroup {
  key: string;
  copies: Copy[]; // best one to keep first
}

export interface DuplicateReport {
  copies: DuplicateGroup[];
  versions: DuplicateGroup[];
  dismissed: DuplicateGroup[]; // marked as not duplicates
  replaced: DuplicateGroup[]; // tracks that were replaced and are in no playlist, with the ones used instead
}
