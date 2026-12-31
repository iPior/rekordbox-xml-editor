# Rekordbox Manager

> **In progress.** There is no installer yet, so for now it runs from source. It has only been tested on Windows.

A desktop app for browsing and editing a rekordbox 6/7 library.

## What works so far

- **Browse:** search your tracks, filter by BPM, key and rating, and sort by any column. See them as a list or by
  their covers, and choose the columns. Find tracks that are in no playlist.
- **Listening:** double-click a track to play it, and click in its waveform to jump. Space pauses, and the left and right
  arrows skip. How far they skip and where songs start are in Settings. Plays MP3, FLAC, WAV and M4A.
- **Playlists and folders:** create, rename, move and delete them. Move tracks by dragging them onto a playlist or typing
  its name, and hold Ctrl to add them instead. Remove and reorder tracks.
- **Tracks:** set the rating, color, genre and comment, on one track or many at once.
- **My Tag:** create tags, and add them to tracks or remove them.
- **Duplicates:** find copies of the same song, compare them by ear, choose which to keep, and switch your playlists to
  it. The others get a "Duplicate" My Tag, or leave the library, with their files moved to a `_Removed` folder. Other
  versions of a song are listed separately.
- **Missing files:** find music files that were moved to another folder, and fix the playlists that use them.
- **Leftover files:** list the music files in your music folder that aren't in rekordbox, see which songs you
  already have, and file or remove them like in the inbox.
- **Folder sync:** link the folders your music is in to playlists. New files are added to the library and to their playlist,
  and files moved to another folder move to its playlist. rekordbox then offers to analyze the new songs.
- **Inbox:** listen to new downloads and sort them from the keyboard. Each one moves to the folder and playlist you pick
  when you apply your changes. Songs you already have, or have another version of, are marked, and
  ones you don't want go to a `_Removed` folder.
- **Safe saving:** edits wait in a list until you apply them, and can be undone until then. They are tried on a copy
  first, and your library is backed up before anything is written. Backups can be restored from the app.
- **Several libraries:** switch between them, including ones on external drives.

## Good to know

- Close rekordbox before applying changes or restoring a backup.
- rekordbox has no official way to edit its database, so an update could break this. Edits have been checked in
  rekordbox 7.2.4 and 7.3.0.
- Cue points, beat grids, and items managed by Cloud Library Sync can't be edited.
- The tags inside your music files are not changed, so "Reload Tag" in rekordbox replaces the genre and comment
  with what is in the file.
- Spotify tracks are listed as "Spotify track", because rekordbox 7.3 encrypts their names.
- Pending changes and backups are kept in `Rekordbox Manager` in your user folder. Backups are never deleted
  automatically.

## Run it

You need [Bun](https://bun.sh).

    bun install
    bun run build
    bun start

For development:

    bun run dev         reloads while you change the code (opens your real library, like bun start)
    bun run test        not "bun test": the tests need Electron
    bun run typecheck

To use it on a Windows computer without Bun:

    bun run package     makes "release/Rekordbox Manager" with an exe in it, and a zip of that folder

Unzip it anywhere on the other computer and start `Rekordbox Manager.exe`. Keep the files next to it. It isn't signed,
so Windows may warn about it the first time.
