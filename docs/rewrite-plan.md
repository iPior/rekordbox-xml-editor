# Rewrite plan: TypeScript

Status: finished on 2026-12-29.

## Goal

The same app in strict TypeScript, with a window that is easier to extend. The part that saves to the
library must behave exactly as it does now. No new features and no redesign until the rewrite is finished.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Look | Same layout and styling as today | The new window can be checked against the old one item by item. |
| Saving code | Port it file by file, no redesign | It has been checked in rekordbox. A redesign would throw that away. |
| Window | Rebuild it in React | It is one 627-line file with no tests, and the old versions used React. |
| Messages | Keep sending the whole library to the window after each edit | Simple, and fast enough (see Speed). |
| Build | Bun and electron-vite | Same tools as the old Electron version. |
| Tests | Run the TypeScript directly, no build step | Electron 45 runs TypeScript as is, including the database module. |
| Layout | One package | The old monorepo only existed to compare Electron with Tauri. |
| Your data | Same folders and file formats | Existing backups and pending changes keep working. |

    src/main/      window, library folders, saving (db, ops, store, playlist-xml, locate, missing)
    src/preload/   the bridge between the two
    src/shared/    types for tracks, playlists, edits and messages, plus sorting and duplicate finding
    src/renderer/  React window
    test/

## Stages

The app works at the end of every stage. The work happens on a branch, so `main` keeps the working app until the end.

0. **Before starting (done).** Commit Missing files to `main`, so there is a fixed version to compare against.
1. **Tooling (done).** electron-vite, strict TypeScript, `bun run typecheck`. Existing code runs unchanged.
2. **Saving code and messages (done).** Port `src/lib` and its tests, with one typed definition of every edit and every
   action the window can ask for, so a wrong field name fails the type check. Done when all tests pass and the
   old and new code, given the same list of edits on copies of the same library, produce identical databases and
   playlist files.
3. **Window (done).** Rebuild in React with the same look. The old window stays in use until the new one can replace it.
   Each part is its own commit:
   1. Playlist tree and track list. Sorting, filtering and duplicate finding move to `src/shared` and get tests.
   2. Editing panel.
   3. Dialogs and menus: changes, backups, missing files, names, the right-click menu.

   Done when everything the current window can do is ticked off a list, including drag and drop and keyboard shortcuts.
4. **Final check (done).** Edit a copy of the library and open it in rekordbox, as before. Then merge to `main`.

## Speed

Measured on 2026-12-29 on a copy of the real library (4,481 tracks, 57 playlists):

| Step after an edit | Time |
|---|---|
| Make the edit | 0.4 ms |
| Read the whole library again | 12 ms |
| Copy it to the window (1.4 MB, estimated outside the app) | 8 ms |

Drawing the window, old against new, also on a copy of the real library:

| Action | Old window | React window |
|---|---|---|
| Select a track | 5 ms | 5 ms |
| Sort by artist | 138 ms | 12 ms |
| Type in search | 31 ms | 8 ms |
| Rate a track, until it shows | 206 ms | 47 ms |

## Already built

Missing files was built in the current app first, as a proof of concept. It repaired 126 songs in the real library,
and they were checked in rekordbox. It is ported with everything else.

## Not included

Tauri, editing exported XML, USB export, cue points, beat grids, tags inside music files, an installer.
