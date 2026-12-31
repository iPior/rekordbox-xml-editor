# Roadmap

Status: started 2026-12-30. 1 is answered: folder sync can add new files itself. 2, 3 and moving tracks between
playlists are built, but not yet checked in rekordbox. 6 is built, but not
yet tried on real files. 7 and 8 are done.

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
- The app never deletes music files. It moves the files of removed duplicates and unwanted downloads to a
  `_Removed` folder next to the music folder, to be emptied by hand, and other songs from the inbox
  and leftover files to the folder they are filed in.
- A song's subgenre is the folder it is in. Filing a song does not change its genre in rekordbox.
- Everything waits in the list of changes until it is applied, including moving files on F. Undo works the same
  everywhere. Songs stay in the inbox folder until then.
- Sorting and editing work while rekordbox is open. It only has to be closed to apply.
- Cue points and beat grids are still not edited.

## Design

The app should feel like Windows File Explorer: minimal, compact and black and white. No themes or decoration.

- One frame for every screen: folder tree on the left, songs in the middle, player and status bar at the bottom.
- Tabs along the top: Library, Inbox, Sets and Cleanup (duplicates, missing and leftover files). Settings is a button.
  A tab only shows once it is built.
- The tree holds the `Music` and `Sets` folders.
- Greys for lines, less important text, and the folder or view that is open. Only selected songs and waiting changes are
  inverted. Cover art keeps its colors.
- Songs are filed by dragging them onto a folder in the tree, or by typing in "Move to". That takes them out of the
  playlist that is open. Holding Ctrl adds them without taking them out.
- Starts in black. White is a setting.

Built so far: the frame, Library with its four views, Inbox, the player bar, Cleanup, and Settings for the color,
columns and player.

Song lists have four views, like the View menu in Explorer:

| View | Shows |
|---|---|
| Compact | Tight rows, chosen columns |
| List | Normal rows, chosen columns |
| Artwork | Small cover, title, artist |
| Large | Big cover, title, artist |

Duplicates is always a table, because comparing details is the point there. Covers are the images rekordbox
saved in the library's `share` folder. Songs without one get an empty square.

### Settings

- Columns: which ones show in Compact and in List, and their order. Name always shows. The list behind it is the preview.
- The music folder and the inbox folder.
- How far the skip buttons jump, and where in a song playback starts.
- Black or white.

BPM and key are blank in the inbox unless the file has them, because rekordbox has not analyzed those songs yet.

### Still open

- Whether a set is built song by song, or from a big pile that is narrowed down.

## Queue

| # | Feature | Can be built on Linux | Needs Windows |
|---|---|---|---|
| 1 | Test: add tracks without importing them in rekordbox | Done | Mostly done, see below |
| 2 | Clean up duplicates | Yes | Check the result in rekordbox |
| 3 | Folder sync | Yes | Check the result, first real sync |
| 4 | Set builder | Yes | Quick check |
| 5 | "Do I already own this?" | Yes | No |
| 6 | Leftover files | Done | Try it on a few real files |
| 7 | Inbox for downloads | Done, except renaming and merging subgenres | Done |
| 8 | Audio player | Done | Done |
| 9 | Windows installer | Setup only | A zip with an exe works (`bun run package`), an installer is still to do |

The numbers are for reference. The audio player (8), the inbox (7) and leftover files (6) came after 3.
The order after that is still open.

A made-up demo library would let the window be worked on without rekordbox. Useful before 2.

## 1. Test: add tracks directly

**Question:** can the app add a new file to the library, so that rekordbox shows and analyzes it when it opens?
This would remove the step of dragging the music folder into rekordbox before each sync.

**Answer: yes.** Tried on 2026-12-30 on the real library, with rekordbox 7.3.0. When rekordbox opened, it found the song
and offered to analyze it. After pressing OK it had a BPM, key, waveform and cover.

What this means for folder sync:

- New files are added by the app. The only step in rekordbox is pressing OK for the analysis.
- The app has to read the title, artist, album, genre, year and track number from the file, and create the artist, album and
  genre when they are new. The analysis doesn't fill these in. It does add the cover.
- A new song must have `ContentLink` 14, which means it isn't analyzed yet. `rb_file_id` is Windows' own ID for the file,
  and `DateCreated` is the day the file was made.
- About 1,000 music files on F are not in rekordbox, mostly in `House\Spotify`. Sync leaves a folder out until it has a
  playlist.

Not checked yet: playing the song, Reload Tag, a cue after restarting rekordbox, and exporting it to USB.

The scripts are in `scripts/`. The first one compares two copies of a library and lists every changed row. The second one
adds one music file, and backs up the library first.

    bun run compare-libraries <folder before> <folder after>
    bun run add-track <library folder> <music file>

## 2. Clean up duplicates

- Show copies in groups, side by side: format, bitrate, cues, rating, tags, date added, playlists.
- Suggest which to keep: the one with cues, then the better file (FLAC or WAV over MP3). It can be changed.
- The "1.1Bars" cue that rekordbox adds by itself doesn't count as a cue. Its sampler sounds are left out.
- Replace one song at a time, or all of them at once.
- WAV files often have no artist or title inside, so the file name is compared too.
- Playlists switch to the kept track, which also gets the other's tags and rating.
- If both have cues, ask. Cues can't be merged.
- "Replace" gives the leftover track a "Duplicate" My Tag. The Replaced list shows the ones that are in no playlist, to
  remove them later.
- "Replace and remove" also takes it out of the library, with its cues. Its play history goes to the kept track.
- When that is applied, its file moves to `_Removed`, in the same folders as before. Only files inside the music folder
  are moved, and not if another track uses them. Restoring a backup puts them back.
- Nothing is removed if the kept track's file can't be found. A file that is in use is tried again later.
- "Other versions" is a separate section: keep all, pick one, or mark as not duplicates so they stop showing up.

Built, under Cleanup. To check on Windows:

1. Do the copies it finds make sense in the real library? Which ones does it miss, and what are they called?
2. Replace a few, apply, and open rekordbox. Are the playlists, tags and rating right?
3. Replace and remove one song, and open rekordbox. Is the library fine, and does the kept track have everything? What
   rekordbox itself changes when it removes a track was never compared, because no backup shows it.

## 3. Folder sync

    F:\Music Library\House\Tech House\track.flac   ->   House > Tech House

- F always wins. Playlists that have no folder, such as sets, are never changed.
- Syncing makes one change to review, like any other edit. Each song can be unticked first.
- A new file is added to the library, with the tags rekordbox would read from it, and to its folder's playlist.
- A file moved to another subgenre: update the track's location and move it to the matching playlist. Cues and sets
  stay as they are.
- A moved song leaves only the playlist of the folder it was in. It stays in every other playlist, because one song can be
  in several. "Keep in playlist" makes songs stay in that one too, for playlists such as gigs.
- When a folder has no music left, its songs stay in its playlist. So a folder can be cleared out without emptying it.
- A song that isn't in its own folder's playlist is added to it, and stays where it is.
- A file that was deleted: remove nothing. Cleanup lists it under Missing files.
- A new file with the same name as a song in another folder starts unticked.
- Replaced duplicates are left alone, also after they are removed in rekordbox. The first real sync put 11 of them back in
  their playlists. Cleanup shows such songs at the top, to replace them again.
- Songs in House / New are left alone until they are sorted by hand. Moving the file counts as sorting: the song is added
  to the new folder's playlist, and stays in New. This goes for any playlist without a folder that is
  next to playlists that have one.

Which playlist goes with a folder:

| Situation | What happens |
|---|---|
| Same name, and they share songs | Linked |
| Same name and place, and the playlist is empty | Linked |
| Another name, but nearly all of the folder is in it | Linked as a guess. Its songs start unticked |
| Anything else, such as `House\Spotify` | Nothing happens until a playlist is picked or made |

Built, under its own Sync tab. The tab is not confirmed yet. Only MP3, FLAC, WAV and AIFF can be added, because there
were no M4A files to check against.

First real sync on 2026-12-30: 16 new songs, all analyzed by rekordbox. Still to check: a moved file keeps its cues.

## 4. Set builder

- Library on one side, the set on the other. A set is a normal playlist inside `Sets`.
- Filter by folder, My Tag, BPM, key, rating, and "not in this set".
- Suggest what mixes well after the selected track: a compatible key and a close BPM.
- Show which playlists each track is already in.

## 5. "Do I already own this?"

Paste a tracklist or drop in a folder of downloads. Shows which songs are already in the library, and adds those
straight to a set.

## 6. Leftover files

A list in Cleanup of the music files in the music folder that no track in rekordbox uses. This is the opposite of Missing
files, which finds tracks without a file.

- It only covers the music folder. Other folders on F, like recordings, are left alone, and so is the inbox.
- Each file says if the song is in the library as another file, or is another version of one that is. Both can be played
  to compare them.
- A song that is in the library but lost its file says so, because then the leftover file may be the one to keep.
- Files that are about to move to `_Removed` are left out.
- They are filed and removed the same way as in the inbox, with the same number keys. A file that is in the right folder
  already stays there, and is only added to rekordbox and the playlist.
- A button selects every song that is in the library as another file, to remove them all at once.
- Removed files go to the same folders inside `_Removed` as they were in.
- Sync leaves out files that are waiting to be moved.

On 2026-12-30 there were 976, of which 865 are in `House/Spotify`. 218 are songs that are in the library as another file,
and all of those are lossless in both places.

Built, and tried on made-up files. To check on Windows: file and remove a few real ones, apply, and open rekordbox.

## 7. Inbox for downloads

The aim is for the app to become the main place to sort music, instead of Explorer and then rekordbox.

- New downloads go into one folder, picked in the Inbox tab, with the folders inside it. It can be in the music folder or
  on another drive. Sync ignores it. It can't be a folder that already goes with a playlist.
- A song plays, skip through it, press a key to file it, and the next one starts.
- Subgenres are the folders that go with a playlist, the same links that Sync uses. There were 44 on 2026-12-30. Typing
  finds one, the nine most used have number keys, and songs can be dragged onto a playlist too.
- The number keys stay the same while the app is open. The next time, the most used ones come first.
- Several songs can be filed together.
- Typing a new name offers to make it a subgenre, which makes the folder and the playlist.
- Each song says if it is already in the library, or is another version of one that is. Both can be played to compare them.
- Filing is a change like any other. The song shows in its playlist right away, but the file stays in the inbox until the
  changes are applied. Undo puts it back in the list.
- Songs that aren't wanted are removed with the Delete key or a button. Their files move to `_Removed` when the changes are
  applied. A song that rekordbox already has as a track can't be removed here, because it would lose its file.
- When applying, all files move or none do, right before the library is written. If that fails, they go back.
- A file is never overwritten. When the name is taken, the new one gets a number.
- To another drive a file is copied and compared first, and only then removed from the inbox.
- A song that rekordbox already has keeps its track, with its cues.
- Restoring a backup doesn't move files back to the inbox. Sync finds them as new songs in their folders.

Built, and tried on a few real downloads on 2026-12-30.

Not built yet: renaming a subgenre or merging it into another, which moves its files and keeps cues and sets.

## 8. Audio player

- A bar at the bottom of the window: play, pause, a waveform to click on, and keys to skip ahead.
- Works on any track in the app: the inbox, duplicates (to compare two copies), and the set builder.
- Only for listening. No mixing, tempo or effects.
- Formats: FLAC, MP3, WAV and M4A, without converting them. AIFF can't be played. There were 2 of those in the library.
- Double-click a track or press Enter to play it. Space pauses, and the left and right arrows skip. In the Artwork and
  Large views those arrows move between covers, so there it is Ctrl with an arrow.
- Playing the other copy under Duplicates goes on at the same place in the song, to hear the difference.
- The waveform is read from the file itself and not from rekordbox, so it also works for songs that aren't analyzed yet.
  Recordings over 20 minutes get a plain line, because reading them would take too much memory.
- A song that ends doesn't start the next one. The inbox needs that when a song is filed.

Built, and tried on Windows. The inbox and set builder will use the same bar.

## Later

- Set prep checks: songs in a set with no cues, no analysis, a missing file or a low bitrate.
