// Everything the window can ask for, and what it gets back.

import type { DuplicateReport, LibraryState, MissingReport } from './library.ts';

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
  reorderTracks: { playlistId: string; entryIds: string[]; beforeId?: string | null };
  setTrackField: { contentIds: string[] } & TrackFieldChange;
  createTag: { name: string; categoryId: string };
  addTag: { tagId: string; contentIds: string[] };
  removeTag: { tagId: string; contentIds: string[] };
  reconnectTracks: { items: { id: string; path: string }[] };
  mergeTracks: { groups: { keepId: string; replaceIds: string[] }[] };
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

/** Each action as a function from what the window sends to what it gets. */
export interface Actions {
  load(): Dropped;
  refresh(): Dropped;
  edit(request: EditRequest): void;
  missing(): MissingReport;
  duplicates(): DuplicateReport;
  /** Remembered by this app right away. Not a change to the library. */
  markNotDuplicates(input: { ids: string[]; on: boolean }): void;
  undo(): Dropped;
  discard(): Dropped;
  apply(): BackupSummary;
  restore(input: { id: string }): void;
  switchLibrary(input: { dir: string }): Dropped;
  chooseLibrary(): Dropped;
  showBackups(): void;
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
