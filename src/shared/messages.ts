// Everything the window can ask for, and what it gets back.

import type { DuplicateReport, InboxReport, LeftoverReport, LibraryState, MissingReport, SongTags, SyncReport, SyncSong } from './library.ts';

/* ---- edits ---- */

export type TrackFieldChange =
  | { field: 'rating'; value: number }
  | { field: 'color' | 'comment' | 'genre'; value: string };

export interface EditInputs {
  createPlaylist: { name: string; parentId?: string; folder?: boolean };
  renamePlaylist: { id: string; name: string };
  movePlaylist: { id: string; parentId?: string; beforeId?: string | null };
  deletePlaylist: { id: string };
  addTracks: { playlistId: string; contentIds: string[] };
  removeTracks: { playlistId: string; entryIds: string[] };
  /** Out of one playlist and into another, as one change. */
  moveTracks: { playlistId: string; entryIds: string[]; toId: string };
  reorderTracks: { playlistId: string; entryIds: string[]; beforeId?: string | null };
  setTrackField: { contentIds: string[] } & TrackFieldChange;
  createTag: { name: string; categoryId: string };
  addTag: { tagId: string; contentIds: string[] };
  removeTag: { tagId: string; contentIds: string[] };
  reconnectTracks: { items: { id: string; path: string }[] };
  /** `remove`: the replaced tracks also leave the library, and their files the music folder. */
  mergeTracks: { groups: { keepId: string; replaceIds: string[] }[]; remove?: boolean };
  /** The window asks for this with the `sync` action, which reads the tags. */
  syncSongs: { songs: { song: SyncSong; tags: SongTags | null }[] };
  /** The window asks for this with the `fileSongs` action. `from` and `to` are places on disk. */
  fileSongs: {
    songs: { from: string; to: string; contentId: string | null; tags: SongTags }[];
    folder: string; // for showing
    playlist: { id: string } | { name: string; parentId: string }; // an existing or a new one
  };
  /** The window asks for this with the `removeSongs` action. `where`: "the inbox". */
  removeSongs: { songs: { from: string; to: string }[]; where: string };
}

export type EditType = keyof EditInputs;
export type EditRequest = { [T in EditType]: { type: T; input: EditInputs[T] } }[EditType];

/* ---- actions ---- */

/** Labels of pending changes that no longer fit the library and were removed. */
export type Dropped = string[];

export interface BackupSummary {
  id: string;
  createdAt: string;
  reason: string;
  size: number;
}

export interface LibraryChoice {
  dir: string;
  available: boolean;
  configured: boolean; // the one rekordbox is set to use
  current: boolean;
}

export type FileTarget = { playlistId: string } | { parent: string; name: string };

/** Each action as a function from what the window sends to what it gets. */
export interface Actions {
  load(): Dropped;
  refresh(): Dropped;
  edit(request: EditRequest): void;
  missing(): MissingReport;
  /** Files in the music folder that aren't in rekordbox. */
  leftovers(): LeftoverReport;
  duplicates(): DuplicateReport;
  /** Remembered by this app right away. Not a change to the library. */
  markNotDuplicates(input: { ids: string[]; on: boolean }): void;
  compareFolders(): SyncReport;
  /** Which playlist goes with a folder: '' for none, null to find it by name. Remembered by this app right away, like the music folder. */
  linkFolder(input: { dir: string; playlistId: string | null }): void;
  /** Whether songs stay in a playlist when their file moves to another folder. Remembered by this app right away. */
  keepInPlaylist(input: { playlistId: string; on: boolean }): void;
  chooseMusicFolder(): void;
  sync(input: { files: string[] }): void;
  inbox(): InboxReport;
  /** Remembered by this app right away, like the music folder. */
  chooseInbox(): void;
  /** Moves songs from the inbox, or leftover files, to the folder of a playlist, or to a new folder that also gets a playlist. */
  fileSongs(input: { files: string[]; to: FileTarget }): void;
  /** Moves them to the _Removed folder. */
  removeSongs(input: { files: string[] }): void;
  undo(): Dropped;
  discard(): Dropped;
  apply(): BackupSummary;
  restore(input: { id: string }): void;
  switchLibrary(input: { dir: string }): Dropped;
  chooseLibrary(): Dropped;
  showBackups(): void;
  /** Makes the window's own frame match. */
  setWhite(input: { white: boolean }): void;
}

export type ActionName = keyof Actions;

export interface Reply<Result = unknown> {
  result?: Result;
  error?: string;
  libraries: LibraryChoice[];
  state?: LibraryState;
  backups?: BackupSummary[];
}

/** The one function the window gets, as `window.rbm`. */
export type Bridge = <A extends ActionName>(name: A, ...input: Parameters<Actions[A]>) => Promise<Reply<ReturnType<Actions[A]>>>;
