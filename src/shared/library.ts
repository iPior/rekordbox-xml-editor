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
  cues: string[]; // one text per cue point, the same for the same cue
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
}
