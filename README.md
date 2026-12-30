# Rekordbox Manager

Browse and edit a rekordbox 6/7 library.

    bun install
    bun start
    bun run test   (not "bun test": the tests need Electron)
    bun run typecheck
    bun run dev    (reloads while you change the code; it opens your real library, like bun start)

## How edits are saved

1. The app copies the library and every edit goes to that copy. Edits are kept as a list of pending changes.
2. **Apply to library** repeats the changes on a new copy of the current library and checks the result.
3. If that works, it backs up `master.db` and `masterPlaylists6.xml`, then makes the changes in the real library.
4. It compares the saved result with the test run. If they differ, it puts the backup back.

Rekordbox must be closed for applying and restoring. Pending changes, working copies and backups are in
`Rekordbox Manager` in your user folder, separately for each library. Backups are never deleted automatically.

## Missing files

**Missing files** lists tracks whose music file was moved, with the same file in its new folder. It needs exactly
the same name and size, and only looks in folders that already have tracks from this library.

- If no track uses the found file, the broken track is pointed at it and keeps its playlists and cue points.
- If another track already uses it, playlists switch to that track. The broken one stays in the collection.

## Limits

- rekordbox has no official way to edit its database. A rekordbox update could change the format.
  Edits have been checked in 7.2.4 and 7.3.0, using copies of two libraries.
- rekordbox 7.3 encrypts the names of Spotify tracks, so they are listed as "Spotify track".
- Only the rekordbox library is changed, not the tags inside the music files. "Reload Tag" in rekordbox
  replaces genre and comment with what is in the file.
- Items managed by Cloud Library Sync can't be edited.
- Cue points and beat grids can't be edited.
