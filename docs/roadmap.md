# Roadmap

Status: started 2026-12-30. Built but not yet checked in rekordbox: the scripts for 1, and 2.

## The rule

Build this for my own DJ workflow, and let others download it. The test for a feature is "would I use this?"
If it is only for someone who might want it, skip it until they ask.

To keep it usable for others without extra work:

- Folders and subgenres come from Settings or the library, never from the code.
- What isn't set up is hidden. Without a music folder there is no Inbox, folder sync or Leftover files, and the app is
  a playlist manager.
- Libraries are always backed up, and edits are tried on a copy first.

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
- A song's subgenre is the folder it is in. Filing a song does not change its genre in rekordbox.
- Everything waits in the list of changes until it is applied, including moving files on F. Undo works the same
  everywhere. Songs stay in the inbox folder until then.
- Sorting and editing work while rekordbox is open. It only has to be closed to apply.
- Cue points and beat grids are still not edited.

## Design

The app should feel like Windows File Explorer: minimal, compact and black and white. No themes or decoration.

- One frame for every screen: folder tree on the left, songs in the middle, player and status bar at the bottom.
- Tabs along the top: Library, Inbox, Sets and Cleanup (duplicates, missing and leftover files). Settings is a button.
- The tree holds the `Music` and `Sets` folders.
- Greys only for lines and less important text. The selected row is inverted. Cover art keeps its colors.
- Songs are filed by dragging them onto a folder in the tree, or by typing in "Move to".
- Black or white is decided later.

Song lists have four views, like the View menu in Explorer:

| View | Shows |
|---|---|
| Compact | Tight rows, chosen columns |
| List | Normal rows, chosen columns |
| Artwork | Small cover, title, artist |
| Large | Big cover, title, artist |

Duplicates is always a table, because comparing details is the point there. Reading cover art from the files is new.
Songs without a cover get an empty square.

### Settings

- Columns: which ones show in Compact and in List, and their order. Name always shows. Has a preview and a reset.
- The music folder and the inbox folder.
- How far the skip buttons jump, and where in a song playback starts.
- Black or white, later.

BPM and key are blank in the inbox unless the file has them, because rekordbox has not analyzed those songs yet.

### Still open

- Low priority: what the Details panel in Library shows. It starts closed. The list shows Folder instead of Genre.
- Whether a set is built song by song, or from a big pile that is narrowed down.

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
- a script that adds one music file to a library

Both are in `scripts/`. The second one copies the settings rekordbox gave to a song it imported itself, and backs up
the library first. It is a first version: compare its result with step 1 and adjust it before trusting step 3.

    bun run compare-libraries <folder before> <folder after>
    bun run add-track <library folder> <music file> <ID or title of the imported song>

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

Built in the current window, under Duplicates. The new look comes later. To check on Windows:

1. Do the copies it finds make sense in the real library? Which ones does it miss, and what are they called?
2. Replace a few, apply, and open rekordbox. Are the playlists, tags and rating right?
3. Remove the tracks tagged Duplicate in rekordbox. Do the kept tracks still have everything?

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
- Filter by folder, My Tag, BPM, key, rating, and "not in this set".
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
