# Roadmap

Status: planning, started 2026-12-30. Nothing here is built yet.

## Goal

One file per song, sorted once. Sort downloads into folders on the F drive, and rekordbox follows. Sets are built
from the same songs, without downloading them again.

    Music/   mirrors the folders on F, one subgenre per song
    Sets/    built by hand, pointing at the same songs

## Decisions

- The app is open source, and features are picked by what I need. A Windows installer matters more than Mac support.
- Every file on F is in exactly one subgenre folder. Tags are optional, for songs that fit more than one.
- Different versions of a song (Original, Extended) are not duplicates. They are shown separately, to decide by hand.
- The app never deletes music files.
- Cue points and beat grids are still not edited.

## Queue

| # | Feature | Can be built on Linux | Needs Windows |
|---|---|---|---|
| 1 | Test: add tracks without importing them in rekordbox | The two scripts | The test itself |
| 2 | Clean up duplicates | Yes | Check the result in rekordbox |
| 3 | Folder sync | Yes | Check the result, first real sync |
| 4 | Set builder | Yes | Quick check |
| 5 | "Do I already own this?" | Yes | No |
| 6 | Leftover files | Yes | Quick check |
| 7 | Inbox for downloads | Yes | Try it on real downloads |
| 8 | Audio player | Yes, but no sound to check with | Listen to it |
| 9 | Windows installer | Setup only | Build and try it |

The numbers are for reference. The order after 3 is still open.

A made-up demo library would let the window be worked on without rekordbox. Useful before 2.

## 1. Test: add tracks directly

**Question:** can the app add a new file to the library, so that rekordbox shows and analyzes it when it opens?
This would remove the step of dragging the music folder into rekordbox before each sync.

Not known yet: whether rekordbox analyzes a track that it did not import itself.

Needed first:

- a script that compares two copies of a library and lists every changed row
- a script that adds one music file to a copy of a library

Steps, with a full backup and never on the only copy of the library:

1. Close rekordbox and copy the library. Turn auto analysis off, import one song in rekordbox, close it and compare
   with the copy. This shows exactly what an import writes.
2. Add a second song with the script, writing the same things.
3. Turn auto analysis on and open rekordbox. Does the song show up, play, and get analyzed?
4. If it is not analyzed, use Analyze by hand.
5. Set a cue, restart rekordbox, and export to USB. Is everything still there?

| Result | What sync does |
|---|---|
| Shown and analyzed | Adds new files itself. No step in rekordbox. |
| Shown, not analyzed | Adds new files itself. Select them in rekordbox and analyze. |
| Refused or damaged | The music folder is dragged into rekordbox first, then synced. |

## 2. Clean up duplicates

- Show copies in groups, side by side: format, bitrate, cues, rating, tags, date added, playlists.
- Suggest which to keep: the one with cues, then the better file (FLAC or WAV over MP3). It can be changed.
- WAV files often have no artist or title inside, so the file name is compared too.
- Playlists switch to the kept track, which also gets the other's tags and rating.
- If both have cues, ask. Cues can't be merged.
- Leftover tracks get a "Duplicate" My Tag, to find and remove them in rekordbox.
- "Other versions" is a separate section: keep all, pick one, or mark as not duplicates so they stop showing up.

The playlist switching already exists in Missing files (`reconnectTracks`).

## 3. Folder sync

    F:\Music\House\Tech House\track.mp3   ->   Music > House > Tech House

- F always wins. Only the `Music` folder in rekordbox is synced, never `Sets`.
- Sync makes a list of changes to review, like any other edit.
- A file moved to another subgenre: update the track's location and move it to the matching playlist. Cues and sets
  stay as they are.
- A file that was deleted: report it, remove nothing.
- The same song in two folders: report it as a duplicate.

The playlists were kept in step by hand, so they don't fully match F. The first sync is a comparison:

| Situation | Suggestion |
|---|---|
| Playlist and folder match | Link them, change nothing |
| Names are close | Ask if they are the same |
| Song in the folder, not in the playlist | Add it |
| Song in a different subgenre playlist than its folder | Move it to match F |
| Playlist without a matching folder | Leave it and list it |

## 4. Set builder

- Library on one side, the set on the other. A set is a normal playlist inside `Sets`.
- Filter by genre, folder, My Tag, BPM, key, rating, and "not in this set".
- Suggest what mixes well after the selected track: a compatible key and a close BPM.
- Show which playlists each track is already in.

## 5. "Do I already own this?"

Paste a tracklist or drop in a folder of downloads. Shows which songs are already in the library, and adds those
straight to a set.

## 6. Leftover files

List music files on F that are not in rekordbox at all. This is the opposite of Missing files, which finds tracks
without a file. Folder sync needs the same list to know which files are new.

## 7. Inbox for downloads

The aim is for the app to become the main place to sort music, instead of Explorer and then rekordbox.

- New downloads go into one folder, such as `F:\Music\_Inbox`. Sync ignores that folder.
- The app lists each song and warns if it is already in the library, or is another version of one that is.
- Pick a subgenre, and the app moves the file into that folder. Folder sync puts it in the matching playlist.
- This is the first feature that moves music files, so each move needs an undo, and must never overwrite a file.

Songs are listened to before picking a subgenre, so this needs the audio player (8) and works from the keyboard:
a song plays, skip through it, press a key to file it, and the next one starts.

- Select several songs and file them together, by dragging them onto a subgenre or picking one from a list.
- There are quite a few subgenres (number to confirm), so typing to find one is the main way. The most used ones
  also get number keys.
- New subgenres can be made while sorting, which also makes the folder.
- A subgenre can be renamed or merged into another later, which moves its files and keeps cues and sets.

## 8. Audio player

- A bar at the bottom of the window: play, pause, a waveform to click on, and keys to skip ahead.
- Works on any track in the app: the inbox, duplicates (to compare two copies), and the set builder.
- Only for listening. No mixing, tempo or effects.
- Formats: FLAC, MP3 and sometimes WAV. The window should play all three without converting them.

## Later

- Set prep checks: songs in a set with no cues, no analysis, a missing file or a low bitrate.
