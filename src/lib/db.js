const Database = require('better-sqlite3-multiple-ciphers');
const KEY = require('./key');

function openDb(file, { readonly = false } = {}) {
  const db = new Database(file, { fileMustExist: true, readonly, timeout: 2000 });
  try {
    db.pragma(`cipher='sqlcipher'`);
    db.pragma('legacy=4');
    db.pragma(`key='${KEY}'`);
    db.prepare('select count(*) from sqlite_master').get(); // fails here if the key is wrong
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

// rekordbox 7.3 stores the names of Spotify tracks encrypted. Those are left out rather than shown scrambled.
const readable = (column) => `case when ${column} like '$A7:%' then null else ${column} end`;

/** Everything the window needs, read in one go. */
function readLibrary(db) {
  const tracks = db.prepare(`
    select c.ID id, ${readable('c.Title')} title, ${readable('a.Name')} artist, ${readable('al.Name')} album, g.Name genre, k.ScaleName key,
           c.BPM / 100.0 bpm, c.Length length, c.Rating rating, c.ColorID color, c.Commnt comment,
           c.StockDate added, c.DJPlayCount plays,
           c.FolderPath like 'spotify:%' spotify
    from djmdContent c
    left join djmdArtist a on a.ID = c.ArtistID
    left join djmdAlbum al on al.ID = c.AlbumID
    left join djmdGenre g on g.ID = c.GenreID
    left join djmdKey k on k.ID = c.KeyID
    where c.rb_local_deleted = 0`).all();
  const playlists = db.prepare(`
    select ID id, Name name, ParentID parentId, Attribute attribute, Seq seq
    from djmdPlaylist where rb_local_deleted = 0 order by Seq, Name`).all();
  const entries = db.prepare(`
    select ID id, PlaylistID playlistId, ContentID contentId, TrackNo trackNo
    from djmdSongPlaylist where rb_local_deleted = 0 order by PlaylistID, TrackNo`).all();
  const genres = db.prepare(`
    select Name from djmdGenre where rb_local_deleted = 0 and Name <> '' order by Name collate nocase`).pluck().all();
  const colors = db.prepare(`
    select ID id, Commnt name from djmdColor where rb_local_deleted = 0 order by SortKey`).all();
  const myTags = db.prepare(`
    select ID id, Name name, ParentID parentId, Attribute attribute
    from djmdMyTag where rb_local_deleted = 0 order by Seq`).all();
  const trackTags = db.prepare(`
    select ContentID contentId, MyTagID tagId from djmdSongMyTag where rb_local_deleted = 0`).all();
  return { tracks, playlists, entries, genres, colors, myTags, trackTags };
}

module.exports = { openDb, readLibrary };
