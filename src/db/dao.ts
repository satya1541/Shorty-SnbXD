import type { SQLiteDatabase } from 'expo-sqlite';

import type {
  Album,
  ArtistRef,
  LyricsData,
  Playlist,
  RecapStats,
  Track,
} from '@/types/music';

import { getDb, initDatabase, withWriteLock } from './client';
import {
  rowToAlbum,
  rowToArtistRef,
  rowToLyrics,
  rowToPlaylist,
  rowToTrack,
  rowToTrackAnalysis,
  serializeArtists,
  type AlbumRow,
  type ArtistRow,
  type LyricsRow,
  type PlaylistRow,
  type SearchHistoryRow,
  type SongRow,
  type TrackAnalysis,
  type TrackAnalysisRow,
} from './schema';

const DAY_MS = 86_400_000;

async function ensureDb(db?: SQLiteDatabase): Promise<SQLiteDatabase> {
  if (db) return db;
  try {
    return getDb();
  } catch {
    return initDatabase();
  }
}

function makePlaceholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function buildDisplayArtist(track: Track): string {
  if (track.artist && track.artist.trim().length > 0) return track.artist.trim();
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    return track.artists.map((a) => a.name).filter(Boolean).join(', ');
  }
  return 'Unknown Artist';
}

function buildAlbumDisplayArtist(album: Album): string {
  if (album.artist && album.artist.trim().length > 0) return album.artist.trim();
  if (Array.isArray(album.artists) && album.artists.length > 0) {
    return album.artists.map((a) => a.name).filter(Boolean).join(', ');
  }
  return 'Unknown Artist';
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ---------------------------------------------------------------------------
// Blocked artist in-memory cache + listeners (mirrors YumaPlayer MusicDatabase)
// ---------------------------------------------------------------------------

let cachedBlockedIds = new Set<string>();
let cachedBlockedNames = new Set<string>();
type BlockedListener = (ids: Set<string>, names: Set<string>) => void;
const blockedListeners = new Set<BlockedListener>();

export function getBlockedArtistIdsCached(): Set<string> {
  return new Set(cachedBlockedIds);
}

export function getBlockedArtistNamesCached(): Set<string> {
  return new Set(cachedBlockedNames);
}

export function subscribeBlockedArtists(listener: BlockedListener): () => void {
  blockedListeners.add(listener);
  return () => {
    blockedListeners.delete(listener);
  };
}

function notifyBlockedListeners(): void {
  const ids = new Set(cachedBlockedIds);
  const names = new Set(cachedBlockedNames);
  for (const listener of blockedListeners) {
    try {
      listener(ids, names);
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export async function refreshBlockedCache(db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<{ id: string; name: string }>(
    'SELECT id, name FROM artist WHERE blocked_at IS NOT NULL'
  );
  cachedBlockedIds = new Set(rows.map((r) => r.id));
  cachedBlockedNames = new Set(
    rows.map((r) => normalizeName(r.name)).filter((n) => n.length > 0)
  );
}

export function isTrackBlockedBySets(
  track: Track,
  blockedIds: Set<string>,
  blockedNames: Set<string>
): boolean {
  if (blockedIds.size === 0 && blockedNames.size === 0) return false;
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    for (const artist of track.artists) {
      if (artist.id && blockedIds.has(artist.id)) return true;
      const norm = normalizeName(artist.name);
      if (norm && blockedNames.has(norm)) return true;
    }
  }
  const fallback = normalizeName(track.artist);
  return fallback.length > 0 && blockedNames.has(fallback);
}

// ---------------------------------------------------------------------------
// Song CRUD
// ---------------------------------------------------------------------------

/**
 * Upserts a song row while preserving user state flags (`liked`, `disliked`,
 * `in_library`, `liked_at`, `total_play_time_ms`) when omitted by caller.
 */
export async function upsertSong(
  track: Track,
  db?: SQLiteDatabase,
  preserveUserFlags: boolean = false
): Promise<void> {
  const conn = await ensureDb(db);
  const displayArtist = buildDisplayArtist(track);
  const artistsJson = serializeArtists(track.artists, displayArtist);

  await conn.runAsync(
    `INSERT INTO song (
      id, title, artist, artists_json, album_id, album_name, duration_sec,
      thumbnail_url, explicit, is_music_video, is_local, local_uri, source,
      youtube_id, saavn_id, isrc, year, liked, disliked, in_library, liked_at, total_play_time_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      artist = excluded.artist,
      artists_json = CASE WHEN excluded.artists_json != '[]' THEN excluded.artists_json ELSE song.artists_json END,
      album_id = COALESCE(excluded.album_id, song.album_id),
      album_name = COALESCE(excluded.album_name, song.album_name),
      duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE song.duration_sec END,
      thumbnail_url = COALESCE(excluded.thumbnail_url, song.thumbnail_url),
      explicit = MAX(song.explicit, excluded.explicit),
      is_music_video = CASE WHEN excluded.is_music_video = 1 THEN 1 ELSE song.is_music_video END,
      is_local = CASE WHEN excluded.is_local = 1 THEN 1 ELSE song.is_local END,
      local_uri = COALESCE(excluded.local_uri, song.local_uri),
      source = excluded.source,
      youtube_id = COALESCE(excluded.youtube_id, song.youtube_id),
      saavn_id = COALESCE(excluded.saavn_id, song.saavn_id),
      isrc = COALESCE(excluded.isrc, song.isrc),
      year = COALESCE(excluded.year, song.year),
      liked = CASE WHEN ? THEN excluded.liked ELSE song.liked END,
      disliked = CASE WHEN ? THEN excluded.disliked ELSE song.disliked END,
      in_library = CASE WHEN ? THEN excluded.in_library ELSE song.in_library END,
      liked_at = CASE WHEN ? THEN excluded.liked_at ELSE song.liked_at END,
      total_play_time_ms = MAX(song.total_play_time_ms, excluded.total_play_time_ms)`,
    [
      track.id,
      track.title,
      displayArtist,
      artistsJson,
      track.albumId ?? null,
      track.albumName ?? null,
      Math.max(0, Math.round(track.durationSec || 0)),
      track.thumbnailUrl ?? null,
      track.explicit ? 1 : 0,
      track.isMusicVideo ? 1 : 0,
      track.isLocal ? 1 : 0,
      track.localUri ?? null,
      track.source,
      track.youtubeId ?? null,
      track.saavnId ?? null,
      track.isrc ?? null,
      track.year ?? null,
      track.liked ? 1 : 0,
      track.disliked ? 1 : 0,
      track.inLibrary ? 1 : 0,
      track.likedAt ?? null,
      Math.max(0, Math.round(track.totalPlayTimeMs ?? 0)),
      !preserveUserFlags && track.liked !== undefined ? 1 : 0,
      !preserveUserFlags && track.disliked !== undefined ? 1 : 0,
      !preserveUserFlags && track.inLibrary !== undefined ? 1 : 0,
      !preserveUserFlags && track.likedAt !== undefined ? 1 : 0,
    ]
  );

  // Also ensure referenced artists & album metadata exist for recap/keep-listening joins.
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    for (const artist of track.artists) {
      if (!artist.id || !artist.name) continue;
      await conn.runAsync(
        `INSERT INTO artist (id, name, thumbnail_url, source, blocked_at)
         VALUES (?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           thumbnail_url = COALESCE(excluded.thumbnail_url, artist.thumbnail_url)`,
        [artist.id, artist.name, artist.thumbnailUrl ?? null, artist.source ?? track.source]
      );
    }
  }

  if (track.albumId && track.albumName) {
    await conn.runAsync(
      `INSERT INTO album (id, title, artist, artists_json, year, song_count, thumbnail_url, source, browse_id, playlist_id)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         thumbnail_url = COALESCE(excluded.thumbnail_url, album.thumbnail_url),
         year = COALESCE(excluded.year, album.year)`,
      [
        track.albumId,
        track.albumName,
        displayArtist,
        artistsJson,
        track.year ?? null,
        track.thumbnailUrl ?? null,
        track.source,
        track.albumId,
      ]
    );
  }
}

export async function upsertSongs(tracks: Track[], db?: SQLiteDatabase): Promise<void> {
  if (tracks.length === 0) return;
  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      for (const track of tracks) {
        await upsertSong(track, conn);
      }
    })
  );
}

export async function getSongById(id: string, db?: SQLiteDatabase): Promise<Track | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<SongRow>('SELECT * FROM song WHERE id = ? LIMIT 1', [id]);
  return row ? rowToTrack(row) : null;
}

export async function getSongsByIds(ids: string[], db?: SQLiteDatabase): Promise<Track[]> {
  if (ids.length === 0) return [];
  const conn = await ensureDb(db);
  const uniqueIds = Array.from(new Set(ids));
  const rows = await conn.getAllAsync<SongRow>(
    `SELECT * FROM song WHERE id IN (${makePlaceholders(uniqueIds.length)})`,
    uniqueIds
  );
  const map = new Map(rows.map((r) => [r.id, rowToTrack(r)]));
  return ids.map((id) => map.get(id)).filter((t): t is Track => t !== undefined);
}

export async function toggleLike(songOrId: Track | string, db?: SQLiteDatabase): Promise<boolean> {
  const conn = await ensureDb(db);
  if (typeof songOrId !== 'string') {
    await upsertSong(songOrId, conn, true);
  }
  const id = typeof songOrId === 'string' ? songOrId : songOrId.id;
  const row = await conn.getFirstAsync<{ liked: number }>(
    'SELECT liked FROM song WHERE id = ? LIMIT 1',
    [id]
  );
  if (!row) return false;
  const nextLiked = row.liked === 0;
  await conn.runAsync(
    `UPDATE song
     SET liked = ?,
         liked_at = ?,
         disliked = CASE WHEN ? = 1 THEN 0 ELSE disliked END
     WHERE id = ?`,
    [nextLiked ? 1 : 0, nextLiked ? Date.now() : null, nextLiked ? 1 : 0, id]
  );
  return nextLiked;
}

export async function toggleDislike(songOrId: Track | string, db?: SQLiteDatabase): Promise<boolean> {
  const conn = await ensureDb(db);
  if (typeof songOrId !== 'string') {
    await upsertSong(songOrId, conn, true);
  }
  const id = typeof songOrId === 'string' ? songOrId : songOrId.id;
  const row = await conn.getFirstAsync<{ disliked: number }>(
    'SELECT disliked FROM song WHERE id = ? LIMIT 1',
    [id]
  );
  if (!row) return false;
  const nextDisliked = row.disliked === 0;
  await conn.runAsync(
    `UPDATE song
     SET disliked = ?,
         liked = CASE WHEN ? = 1 THEN 0 ELSE liked END,
         liked_at = CASE WHEN ? = 1 THEN NULL ELSE liked_at END
     WHERE id = ?`,
    [nextDisliked ? 1 : 0, nextDisliked ? 1 : 0, nextDisliked ? 1 : 0, id]
  );
  return nextDisliked;
}

export async function setInLibrary(
  songOrId: Track | string,
  inLibrary: boolean,
  db?: SQLiteDatabase
): Promise<void> {
  const conn = await ensureDb(db);
  if (typeof songOrId !== 'string') {
    await upsertSong(songOrId, conn, true);
  }
  const id = typeof songOrId === 'string' ? songOrId : songOrId.id;
  await conn.runAsync('UPDATE song SET in_library = ? WHERE id = ?', [inLibrary ? 1 : 0, id]);
}

/**
 * Records a listening event in `event` and increments `song.total_play_time_ms`.
 * Merges consecutive flushes for the same song within 5 minutes (e.g. AppState
 * background/lock-screen flushes during a single play) so history and play counts
 * don't fill up with duplicate entries.
 */
export async function recordPlayEvent(
  song: Track,
  playTimeMs: number,
  timestampMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<void> {
  const safePlayTime = Math.max(0, Math.round(playTimeMs));
  if (safePlayTime <= 0) return;

  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      await upsertSong(song, conn, true);
      const latest = await conn.getFirstAsync<{
        id: number;
        song_id: string;
        timestamp: number;
      }>('SELECT id, song_id, timestamp FROM event ORDER BY timestamp DESC, id DESC LIMIT 1');

      if (
        latest &&
        latest.song_id === song.id &&
        Math.abs(timestampMs - latest.timestamp) <= 5 * 60_000
      ) {
        await conn.runAsync(
          'UPDATE event SET play_time_ms = play_time_ms + ?, timestamp = ? WHERE id = ?',
          [safePlayTime, Math.max(latest.timestamp, timestampMs), latest.id]
        );
      } else {
        await conn.runAsync(
          'INSERT INTO event (song_id, timestamp, play_time_ms) VALUES (?, ?, ?)',
          [song.id, timestampMs, safePlayTime]
        );
      }
      await conn.runAsync(
        'UPDATE song SET total_play_time_ms = total_play_time_ms + ? WHERE id = ?',
        [safePlayTime, song.id]
      );
    })
  );
}

// ---------------------------------------------------------------------------
// Album / Artist helpers
// ---------------------------------------------------------------------------

export async function upsertAlbum(album: Album, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  const displayArtist = buildAlbumDisplayArtist(album);
  const artistsJson = serializeArtists(album.artists, displayArtist);
  await conn.runAsync(
    `INSERT INTO album (
      id, title, artist, artists_json, year, song_count, thumbnail_url, source, browse_id, playlist_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      artist = excluded.artist,
      artists_json = CASE WHEN excluded.artists_json != '[]' THEN excluded.artists_json ELSE album.artists_json END,
      year = COALESCE(excluded.year, album.year),
      song_count = CASE WHEN excluded.song_count > 0 THEN excluded.song_count ELSE album.song_count END,
      thumbnail_url = COALESCE(excluded.thumbnail_url, album.thumbnail_url),
      source = excluded.source,
      browse_id = COALESCE(excluded.browse_id, album.browse_id),
      playlist_id = COALESCE(excluded.playlist_id, album.playlist_id)`,
    [
      album.id,
      album.title,
      displayArtist,
      artistsJson,
      album.year ?? null,
      album.songCount ?? album.songs?.length ?? 0,
      album.thumbnailUrl ?? null,
      album.source,
      album.browseId ?? null,
      album.playlistId ?? null,
    ]
  );
}

export async function getAlbumById(id: string, db?: SQLiteDatabase): Promise<Album | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<AlbumRow>('SELECT * FROM album WHERE id = ? LIMIT 1', [id]);
  return row ? rowToAlbum(row) : null;
}

export async function upsertArtist(artist: ArtistRef, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync(
    `INSERT INTO artist (id, name, thumbnail_url, source, blocked_at)
     VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       thumbnail_url = COALESCE(excluded.thumbnail_url, artist.thumbnail_url),
       source = excluded.source`,
    [artist.id, artist.name, artist.thumbnailUrl ?? null, artist.source ?? 'youtube']
  );
}

export async function getArtistById(id: string, db?: SQLiteDatabase): Promise<ArtistRef | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<ArtistRow>('SELECT * FROM artist WHERE id = ? LIMIT 1', [id]);
  return row ? rowToArtistRef(row) : null;
}

// ---------------------------------------------------------------------------
// Playlist CRUD
// ---------------------------------------------------------------------------

export async function createPlaylist(
  input: {
    id?: string;
    name: string;
    description?: string | null;
    thumbnailUrl?: string | null;
    author?: string | null;
    isLocal?: boolean;
    source?: Playlist['source'];
    browseId?: string | null;
  },
  db?: SQLiteDatabase
): Promise<Playlist> {
  const conn = await ensureDb(db);
  const id = input.id ?? generateId('pl');
  const now = Date.now();
  await conn.runAsync(
    `INSERT INTO playlist (
      id, name, description, thumbnail_url, author, is_local, source, browse_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.name.trim(),
      input.description ?? null,
      input.thumbnailUrl ?? null,
      input.author ?? null,
      input.isLocal === false ? 0 : 1,
      input.source ?? 'custom',
      input.browseId ?? null,
      now,
      now,
    ]
  );
  return {
    id,
    name: input.name.trim(),
    description: input.description ?? null,
    thumbnailUrl: input.thumbnailUrl ?? null,
    author: input.author ?? null,
    isLocal: input.isLocal !== false,
    source: input.source ?? 'custom',
    browseId: input.browseId ?? null,
    songCount: 0,
    createdAt: now,
    updatedAt: now,
    songs: [],
  };
}

export async function renamePlaylist(
  playlistId: string,
  name: string,
  db?: SQLiteDatabase
): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync('UPDATE playlist SET name = ?, updated_at = ? WHERE id = ?', [
    name.trim(),
    Date.now(),
    playlistId,
  ]);
}

export async function deletePlaylist(playlistId: string, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      await conn.runAsync('DELETE FROM playlist_song_map WHERE playlist_id = ?', [playlistId]);
      await conn.runAsync('DELETE FROM playlist WHERE id = ?', [playlistId]);
    })
  );
}

export async function addSongsToPlaylist(
  playlistId: string,
  songs: Track[],
  db?: SQLiteDatabase
): Promise<void> {
  if (songs.length === 0) return;
  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      const maxRow = await conn.getFirstAsync<{ maxPos: number | null }>(
        'SELECT MAX(position) AS maxPos FROM playlist_song_map WHERE playlist_id = ?',
        [playlistId]
      );
      let position = (maxRow?.maxPos ?? -1) + 1;

      for (const song of songs) {
        await upsertSong(song, conn);
        await conn.runAsync(
          `INSERT OR IGNORE INTO playlist_song_map (playlist_id, song_id, position)
           VALUES (?, ?, ?)`,
          [playlistId, song.id, position]
        );
        position += 1;
      }

      const firstThumb = songs.find((s) => s.thumbnailUrl)?.thumbnailUrl ?? null;
      await conn.runAsync(
        `UPDATE playlist
         SET updated_at = ?,
             thumbnail_url = COALESCE(thumbnail_url, ?)
         WHERE id = ?`,
        [Date.now(), firstThumb, playlistId]
      );
    })
  );
}

export async function removeSongFromPlaylist(
  playlistId: string,
  songId: string,
  db?: SQLiteDatabase
): Promise<void> {
  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      await conn.runAsync('DELETE FROM playlist_song_map WHERE playlist_id = ? AND song_id = ?', [
        playlistId,
        songId,
      ]);
      await conn.runAsync('UPDATE playlist SET updated_at = ? WHERE id = ?', [
        Date.now(),
        playlistId,
      ]);
    })
  );
}

export async function reorderPlaylistSongs(
  playlistId: string,
  orderedSongIds: string[],
  db?: SQLiteDatabase
): Promise<void> {
  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      for (let i = 0; i < orderedSongIds.length; i += 1) {
        await conn.runAsync(
          'UPDATE playlist_song_map SET position = ? WHERE playlist_id = ? AND song_id = ?',
          [i, playlistId, orderedSongIds[i]]
        );
      }
      await conn.runAsync('UPDATE playlist SET updated_at = ? WHERE id = ?', [
        Date.now(),
        playlistId,
      ]);
    })
  );
}

export async function getPlaylists(db?: SQLiteDatabase): Promise<Playlist[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<PlaylistRow>(
    `SELECT p.id,
            p.name,
            p.description,
            COALESCE(
              NULLIF(p.thumbnail_url, ''),
              (
                SELECT s.thumbnail_url
                FROM playlist_song_map m
                JOIN song s ON s.id = m.song_id
                WHERE m.playlist_id = p.id
                  AND s.thumbnail_url IS NOT NULL
                  AND s.thumbnail_url != ''
                ORDER BY m.position ASC
                LIMIT 1
              )
            ) AS thumbnail_url,
            p.author,
            p.is_local,
            p.source,
            p.browse_id,
            p.created_at,
            p.updated_at,
            (SELECT COUNT(1) FROM playlist_song_map m WHERE m.playlist_id = p.id) AS song_count
     FROM playlist p
     ORDER BY p.updated_at DESC, p.created_at DESC`
  );
  return rows.map(rowToPlaylist);
}

export async function getPlaylistById(
  playlistId: string,
  db?: SQLiteDatabase
): Promise<Playlist | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<PlaylistRow>(
    `SELECT p.*,
            (SELECT COUNT(1) FROM playlist_song_map m WHERE m.playlist_id = p.id) AS song_count
     FROM playlist p
     WHERE p.id = ?
     LIMIT 1`,
    [playlistId]
  );
  return row ? rowToPlaylist(row) : null;
}

export async function getPlaylistWithSongs(
  playlistId: string,
  db?: SQLiteDatabase
): Promise<Playlist | null> {
  const conn = await ensureDb(db);
  const playlist = await getPlaylistById(playlistId, conn);
  if (!playlist) return null;

  const songRows = await conn.getAllAsync<SongRow>(
    `SELECT s.*
     FROM playlist_song_map m
     JOIN song s ON s.id = m.song_id
     WHERE m.playlist_id = ?
     ORDER BY m.position ASC`,
    [playlistId]
  );
  const songs = songRows.map(rowToTrack);
  return {
    ...playlist,
    songCount: songs.length,
    songs,
  };
}

// ---------------------------------------------------------------------------
// Blocked Artists
// ---------------------------------------------------------------------------

export async function blockArtist(
  artist: ArtistRef,
  db?: SQLiteDatabase
): Promise<void> {
  const conn = await ensureDb(db);
  const id = artist.id || `name:${normalizeName(artist.name)}`;
  await conn.runAsync(
    `INSERT INTO artist (id, name, thumbnail_url, source, blocked_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       thumbnail_url = COALESCE(excluded.thumbnail_url, artist.thumbnail_url),
       blocked_at = excluded.blocked_at`,
    [id, artist.name.trim(), artist.thumbnailUrl ?? null, artist.source ?? 'youtube', Date.now()]
  );
  await refreshBlockedCache(conn);
  notifyBlockedListeners();
}

export async function unblockArtist(artistId: string, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync('UPDATE artist SET blocked_at = NULL WHERE id = ?', [artistId]);
  await refreshBlockedCache(conn);
  notifyBlockedListeners();
}

export async function getBlockedArtists(db?: SQLiteDatabase): Promise<ArtistRef[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<ArtistRow>(
    'SELECT * FROM artist WHERE blocked_at IS NOT NULL ORDER BY blocked_at DESC'
  );
  cachedBlockedIds = new Set(rows.map((r) => r.id));
  cachedBlockedNames = new Set(
    rows.map((r) => normalizeName(r.name)).filter((n) => n.length > 0)
  );
  return rows.map(rowToArtistRef);
}

export async function getBlockedArtistIds(db?: SQLiteDatabase): Promise<string[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<{ id: string }>(
    'SELECT id FROM artist WHERE blocked_at IS NOT NULL'
  );
  cachedBlockedIds = new Set(rows.map((r) => r.id));
  return rows.map((r) => r.id);
}

export async function getBlockedArtistNames(db?: SQLiteDatabase): Promise<string[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<{ name: string }>(
    'SELECT name FROM artist WHERE blocked_at IS NOT NULL'
  );
  const names = rows.map((r) => normalizeName(r.name)).filter((n) => n.length > 0);
  cachedBlockedNames = new Set(names);
  return names;
}

export async function isArtistBlocked(
  artistIdOrName: string,
  db?: SQLiteDatabase
): Promise<boolean> {
  const conn = await ensureDb(db);
  const norm = normalizeName(artistIdOrName);
  const row = await conn.getFirstAsync<{ id: string }>(
    `SELECT id FROM artist
     WHERE blocked_at IS NOT NULL
       AND (id = ? OR LOWER(TRIM(name)) = ?)
     LIMIT 1`,
    [artistIdOrName, norm]
  );
  return row !== null;
}

// ---------------------------------------------------------------------------
// Lyrics Cache
// ---------------------------------------------------------------------------

export async function saveLyrics(lyrics: LyricsData, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync(
    `INSERT INTO lyrics (
      track_id, provider, synced, word_synced, lines_json, plain_text, offset_ms, fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(track_id) DO UPDATE SET
      provider = excluded.provider,
      synced = excluded.synced,
      word_synced = excluded.word_synced,
      lines_json = excluded.lines_json,
      plain_text = excluded.plain_text,
      offset_ms = excluded.offset_ms,
      fetched_at = excluded.fetched_at`,
    [
      lyrics.trackId,
      lyrics.provider,
      lyrics.synced ? 1 : 0,
      lyrics.wordSynced ? 1 : 0,
      JSON.stringify(lyrics.lines),
      lyrics.plainText ?? null,
      Math.round(lyrics.offsetMs ?? 0),
      lyrics.fetchedAt || Date.now(),
    ]
  );
}

export async function getCachedLyrics(
  trackId: string,
  db?: SQLiteDatabase
): Promise<LyricsData | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<LyricsRow>(
    'SELECT * FROM lyrics WHERE track_id = ? LIMIT 1',
    [trackId]
  );
  return row ? rowToLyrics(row) : null;
}

export async function deleteCachedLyrics(trackId: string, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync('DELETE FROM lyrics WHERE track_id = ?', [trackId]);
}

export async function clearLyricsCache(db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync('DELETE FROM lyrics');
}

// ---------------------------------------------------------------------------
// Track Analysis (BPM / Energy / Key / Intro-Outro)
// ---------------------------------------------------------------------------

export async function saveTrackAnalysis(
  analysis: TrackAnalysis,
  db?: SQLiteDatabase
): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync(
    `INSERT INTO track_analysis (
      track_id, bpm, energy, key_name, intro_end_ms, outro_start_ms, analyzed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(track_id) DO UPDATE SET
      bpm = excluded.bpm,
      energy = excluded.energy,
      key_name = excluded.key_name,
      intro_end_ms = excluded.intro_end_ms,
      outro_start_ms = excluded.outro_start_ms,
      analyzed_at = excluded.analyzed_at`,
    [
      analysis.trackId,
      analysis.bpm,
      analysis.energy,
      analysis.keyName,
      analysis.introEndMs,
      analysis.outroStartMs,
      analysis.analyzedAt || Date.now(),
    ]
  );
}

export async function getTrackAnalysis(
  trackId: string,
  db?: SQLiteDatabase
): Promise<TrackAnalysis | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<TrackAnalysisRow>(
    'SELECT * FROM track_analysis WHERE track_id = ? LIMIT 1',
    [trackId]
  );
  return row ? rowToTrackAnalysis(row) : null;
}

// ---------------------------------------------------------------------------
// Search History
// ---------------------------------------------------------------------------

export async function addSearchQuery(
  query: string,
  timestampMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<void> {
  const trimmed = query.trim();
  if (!trimmed) return;
  const conn = await ensureDb(db);
  await conn.runAsync(
    `INSERT INTO search_history (query, timestamp)
     VALUES (?, ?)
     ON CONFLICT(query) DO UPDATE SET timestamp = excluded.timestamp`,
    [trimmed, timestampMs]
  );
}

export async function getSearchHistory(
  limit: number = 30,
  db?: SQLiteDatabase
): Promise<SearchHistoryRow[]> {
  const conn = await ensureDb(db);
  return conn.getAllAsync<SearchHistoryRow>(
    'SELECT query, timestamp FROM search_history ORDER BY timestamp DESC LIMIT ?',
    [limit]
  );
}

export async function removeSearchQuery(query: string, db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync('DELETE FROM search_history WHERE query = ?', [query.trim()]);
}

export async function clearSearchHistory(db?: SQLiteDatabase): Promise<void> {
  const conn = await ensureDb(db);
  await conn.runAsync('DELETE FROM search_history');
}

// ---------------------------------------------------------------------------
// Related-Song Graph
// ---------------------------------------------------------------------------

export async function relatedSongs(songId: string, db?: SQLiteDatabase): Promise<Track[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<SongRow>(
    `SELECT song.*
     FROM (
       SELECT related_song_id
       FROM related_song_map
       WHERE song_id = ?
       GROUP BY related_song_id
     ) map
     JOIN song ON song.id = map.related_song_id`,
    [songId]
  );
  return rows.map(rowToTrack);
}

export async function hasRelatedSongs(songId: string, db?: SQLiteDatabase): Promise<boolean> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(1) AS cnt FROM related_song_map WHERE song_id = ? LIMIT 1',
    [songId]
  );
  return (row?.cnt ?? 0) > 0;
}

export async function saveRelatedSongs(
  seedId: string,
  tracks: Track[],
  db?: SQLiteDatabase
): Promise<void> {
  if (tracks.length === 0) return;
  const conn = await ensureDb(db);
  await withWriteLock(() =>
    conn.withTransactionAsync(async () => {
      for (const track of tracks) {
        if (!track.id || track.id === seedId) continue;
        await upsertSong(track, conn);
        await conn.runAsync(
          'INSERT OR IGNORE INTO related_song_map (song_id, related_song_id) VALUES (?, ?)',
          [seedId, track.id]
        );
      }
    })
  );
}

// ---------------------------------------------------------------------------
// Exact YumaPlayer Recommendation SQL Queries (ported 1:1 from SongDao.kt)
// ---------------------------------------------------------------------------

/**
 * YumaPlayer `quickPicks(now)`:
 * Ranks candidate songs from `related_song_map` referred by the UNION of:
 *   1. Last 5 `event` songs (by ROWID/id DESC)
 *   2. Top 5 songs in the last 7 days by SUM(play_time_ms)
 *   3. Top 10 songs all-time by total_play_time_ms
 * Ordered by `referredCount DESC LIMIT 100`.
 */
export async function quickPicks(
  nowMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<Track[]> {
  const conn = await ensureDb(db);
  const sevenDaysAgo = nowMs - DAY_MS * 7;
  const rows = await conn.getAllAsync<SongRow>(
    `SELECT song.*
     FROM (
       SELECT related_song_id, COUNT(1) AS referredCount
       FROM related_song_map
       WHERE song_id IN (
         SELECT song_id FROM (
           SELECT song_id FROM event ORDER BY id DESC LIMIT 5
         )
         UNION
         SELECT song_id FROM (
           SELECT song_id FROM event
           WHERE timestamp > ?
           GROUP BY song_id
           ORDER BY SUM(play_time_ms) DESC
           LIMIT 5
         )
         UNION
         SELECT id FROM (
           SELECT id FROM song
           ORDER BY total_play_time_ms DESC
           LIMIT 10
         )
       )
       GROUP BY related_song_id
     ) map
     JOIN song ON song.id = map.related_song_id
     ORDER BY map.referredCount DESC
     LIMIT 100`,
    [sevenDaysAgo]
  );
  return rows.map(rowToTrack);
}

/**
 * YumaPlayer `forgottenFavorites(now)`:
 * Finds songs played >30 days ago where `0.2 * oldPlayTime > newPlayTime` (last 30 days),
 * LIMIT 100.
 */
export async function forgottenFavorites(
  nowMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<Track[]> {
  const conn = await ensureDb(db);
  const thirtyDaysAgo = nowMs - DAY_MS * 30;
  const rows = await conn.getAllAsync<SongRow>(
    `SELECT song.*
     FROM (
       SELECT n.song_id AS eid,
              SUM(event.play_time_ms) AS oldPlayTime,
              n.newPlayTime AS newPlayTime
       FROM event
       JOIN (
         SELECT song_id, SUM(play_time_ms) AS newPlayTime
         FROM event
         WHERE timestamp > ?
         GROUP BY song_id
       ) AS n ON event.song_id = n.song_id
       WHERE event.timestamp < ?
       GROUP BY n.song_id
       ORDER BY oldPlayTime
     ) AS t
     JOIN song ON song.id = t.eid
     WHERE 0.2 * t.oldPlayTime > t.newPlayTime
     LIMIT 100`,
    [thirtyDaysAgo, thirtyDaysAgo]
  );
  return rows.map(rowToTrack);
}

export async function mostPlayedSongs(
  fromTimeStampMs: number,
  limit: number = 15,
  offset: number = 0,
  toTimeStampMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<Track[]> {
  const conn = await ensureDb(db);
  const [rows, blockedIds, blockedNames] = await Promise.all([
    conn.getAllAsync<SongRow>(
      `SELECT song.*
       FROM song
       JOIN (
         SELECT song_id, SUM(play_time_ms) AS sum_play
         FROM event
         WHERE timestamp > ? AND timestamp <= ?
         GROUP BY song_id
         ORDER BY sum_play DESC
         LIMIT ? OFFSET ?
       ) e ON song.id = e.song_id
       ORDER BY e.sum_play DESC`,
      [fromTimeStampMs, toTimeStampMs, limit, offset]
    ),
    getBlockedArtistIds(conn),
    getBlockedArtistNames(conn),
  ]);
  const idSet = new Set(blockedIds);
  const nameSet = new Set(blockedNames);
  return rows.map(rowToTrack).filter((t) => !isTrackBlockedBySets(t, idSet, nameSet));
}

export async function mostPlayedAlbums(
  fromTimeStampMs: number,
  limit: number = 8,
  offset: number = 0,
  toTimeStampMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<Album[]> {
  const conn = await ensureDb(db);
  const [rows, blockedIds, blockedNames] = await Promise.all([
    conn.getAllAsync<AlbumRow & { time_listened: number }>(
      `SELECT COALESCE(a.id, s.album_id) AS id,
              COALESCE(a.title, s.album_name) AS title,
              COALESCE(a.artist, s.artist) AS artist,
              COALESCE(a.artists_json, s.artists_json) AS artists_json,
              COALESCE(a.year, s.year) AS year,
              COALESCE(a.song_count, 0) AS song_count,
              COALESCE(a.thumbnail_url, s.thumbnail_url) AS thumbnail_url,
              COALESCE(a.source, s.source) AS source,
              COALESCE(a.browse_id, s.album_id) AS browse_id,
              a.playlist_id AS playlist_id,
              SUM(e.play_time_ms) AS time_listened
       FROM event e
       JOIN song s ON s.id = e.song_id
       LEFT JOIN album a ON a.id = s.album_id
       WHERE e.timestamp > ? AND e.timestamp <= ?
         AND s.album_id IS NOT NULL
         AND s.album_id != ''
       GROUP BY s.album_id
       ORDER BY time_listened DESC
       LIMIT ? OFFSET ?`,
      [fromTimeStampMs, toTimeStampMs, limit, offset]
    ),
    getBlockedArtistIds(conn),
    getBlockedArtistNames(conn),
  ]);
  const idSet = new Set(blockedIds);
  const nameSet = new Set(blockedNames);
  return rows
    .map(rowToAlbum)
    .filter((album) => {
      if (idSet.size === 0 && nameSet.size === 0) return true;
      return !album.artists.some(
        (a) => idSet.has(a.id) || nameSet.has(normalizeName(a.name))
      );
    });
}

export async function mostPlayedArtists(
  fromTimeStampMs: number,
  limit: number = 10,
  offset: number = 0,
  toTimeStampMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<ArtistRef[]> {
  const conn = await ensureDb(db);
  const [eventRows, artistRows, blockedIds, blockedNames] = await Promise.all([
    conn.getAllAsync<{ artists_json: string; artist: string; source: string; play_time_ms: number }>(
      `SELECT s.artists_json, s.artist, s.source, SUM(e.play_time_ms) AS play_time_ms
       FROM event e
       JOIN song s ON s.id = e.song_id
       WHERE e.timestamp > ? AND e.timestamp <= ?
       GROUP BY e.song_id`,
      [fromTimeStampMs, toTimeStampMs]
    ),
    conn.getAllAsync<ArtistRow>('SELECT * FROM artist'),
    getBlockedArtistIds(conn),
    getBlockedArtistNames(conn),
  ]);

  const artistLookup = new Map(artistRows.map((a) => [a.id, a]));
  const idSet = new Set(blockedIds);
  const nameSet = new Set(blockedNames);
  const totals = new Map<string, { ref: ArtistRef; playTimeMs: number }>();

  for (const row of eventRows) {
    const tempTrack = rowToTrack({
      id: '',
      title: '',
      artist: row.artist,
      artists_json: row.artists_json,
      album_id: null,
      album_name: null,
      duration_sec: 0,
      thumbnail_url: null,
      explicit: 0,
      is_music_video: 0,
      is_local: 0,
      local_uri: null,
      source: row.source,
      youtube_id: null,
      saavn_id: null,
      isrc: null,
      year: null,
      liked: 0,
      disliked: 0,
      in_library: 0,
      liked_at: null,
      total_play_time_ms: 0,
    });
    for (const ref of tempTrack.artists) {
      const norm = normalizeName(ref.name);
      if (idSet.has(ref.id) || nameSet.has(norm)) continue;
      const dbArtist = artistLookup.get(ref.id);
      if (dbArtist && dbArtist.blocked_at !== null) continue;
      const key = ref.id || `name:${norm}`;
      const existing = totals.get(key);
      if (existing) {
        existing.playTimeMs += row.play_time_ms;
      } else {
        totals.set(key, {
          ref: dbArtist ? rowToArtistRef(dbArtist) : { ...ref, source: tempTrack.source },
          playTimeMs: row.play_time_ms,
        });
      }
    }
  }

  return Array.from(totals.values())
    .sort((a, b) => b.playTimeMs - a.playTimeMs)
    .slice(offset, offset + limit)
    .map((entry) => entry.ref);
}

export interface KeepListeningResult {
  songs: Track[];
  albums: Album[];
  artists: ArtistRef[];
}

/**
 * YumaPlayer `keepListening(now)`: last 14 days top songs (`LIMIT 15 OFFSET 5`),
 * top albums (`LIMIT 8 OFFSET 2`), and top artists.
 */
export async function keepListening(
  nowMs: number = Date.now(),
  db?: SQLiteDatabase
): Promise<KeepListeningResult> {
  const conn = await ensureDb(db);
  const fromTimeStamp = nowMs - DAY_MS * 14;
  const [songs, albums, artists] = await Promise.all([
    mostPlayedSongs(fromTimeStamp, 15, 5, nowMs, conn),
    mostPlayedAlbums(fromTimeStamp, 8, 2, nowMs, conn),
    mostPlayedArtists(fromTimeStamp, 15, 0, nowMs, conn),
  ]);
  return { songs, albums, artists };
}

export async function lastEventSongId(db?: SQLiteDatabase): Promise<string | null> {
  const conn = await ensureDb(db);
  const row = await conn.getFirstAsync<{ song_id: string }>(
    'SELECT song_id FROM event ORDER BY id DESC LIMIT 1'
  );
  return row?.song_id ?? null;
}

// ---------------------------------------------------------------------------
// Standard Library & History Queries
// ---------------------------------------------------------------------------

export async function recentSongs(limit: number = 60, db?: SQLiteDatabase): Promise<Track[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<SongRow>(
    `SELECT song.*
     FROM song
     JOIN (
       SELECT song_id, MAX(timestamp) AS last_played
       FROM event
       GROUP BY song_id
       ORDER BY last_played DESC
       LIMIT ?
     ) e ON song.id = e.song_id
     ORDER BY e.last_played DESC`,
    [limit]
  );
  return rows.map(rowToTrack);
}

export async function likedSongs(db?: SQLiteDatabase): Promise<Track[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<SongRow>(
    'SELECT * FROM song WHERE liked != 0 ORDER BY liked_at DESC, rowid DESC'
  );
  return rows.map(rowToTrack);
}

export async function allSongs(db?: SQLiteDatabase): Promise<Track[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<SongRow>('SELECT * FROM song ORDER BY rowid DESC');
  return rows.map(rowToTrack);
}

export async function localSongs(db?: SQLiteDatabase): Promise<Track[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<SongRow>(
    'SELECT * FROM song WHERE is_local != 0 ORDER BY title COLLATE NOCASE, id'
  );
  return rows.map(rowToTrack);
}

export interface HistoryEntry {
  eventId: number;
  timestamp: number;
  playTimeMs: number;
  track: Track;
}

export async function getHistory(
  limit: number = 100,
  db?: SQLiteDatabase
): Promise<HistoryEntry[]> {
  const conn = await ensureDb(db);
  const rows = await conn.getAllAsync<
    SongRow & { event_id: number; event_timestamp: number; event_play_time_ms: number }
  >(
    `SELECT s.*,
            e.id AS event_id,
            e.timestamp AS event_timestamp,
            e.play_time_ms AS event_play_time_ms
     FROM event e
     JOIN song s ON s.id = e.song_id
     WHERE e.id = (
       SELECT e2.id
       FROM event e2
       WHERE e2.song_id = e.song_id
       ORDER BY e2.timestamp DESC, e2.id DESC
       LIMIT 1
     )
     ORDER BY e.timestamp DESC, e.id DESC
     LIMIT ?`,
    [limit]
  );
  return rows.map((row) => ({
    eventId: row.event_id,
    timestamp: row.event_timestamp,
    playTimeMs: row.event_play_time_ms,
    track: rowToTrack(row),
  }));
}

function computePeriodProgressPct(periodDays: number, nowMs: number): number {
  const nowDate = new Date(nowMs);
  let pct = 100;
  if (periodDays === 30) {
    const start = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
    const end = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 1).getTime();
    pct = ((nowMs - start) / Math.max(1, end - start)) * 100;
  } else if (periodDays === 365) {
    const start = new Date(nowDate.getFullYear(), 0, 1).getTime();
    const end = new Date(nowDate.getFullYear() + 1, 0, 1).getTime();
    pct = ((nowMs - start) / Math.max(1, end - start)) * 100;
  }
  if (!Number.isFinite(pct)) return 100;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

export async function getRecapStats(
  periodDays: number = 30,
  db?: SQLiteDatabase
): Promise<RecapStats> {
  const conn = await ensureDb(db);
  const nowMs = Date.now();
  const fromMs = periodDays <= 0 ? 0 : nowMs - DAY_MS * periodDays;
  const periodLabel =
    periodDays <= 0
      ? 'All Time'
      : periodDays === 7
        ? 'Last 7 Days'
        : periodDays === 30
          ? 'Last 30 Days'
          : periodDays === 90
            ? 'Last 3 Months'
            : periodDays === 365
              ? 'This Year'
              : `Last ${periodDays} Days`;

  const [
    totalsRow,
    allTimeRow,
    firstTrackRow,
    topTrackRows,
    artistRows,
    albumRows,
    periodEvents,
    newTracksCountRow,
    newTrackRows,
  ] = await Promise.all([
    conn.getFirstAsync<{
      total_ms: number | null;
      total_plays: number;
      unique_tracks: number;
    }>(
      `SELECT SUM(play_time_ms) AS total_ms,
              COUNT(1) AS total_plays,
              COUNT(DISTINCT song_id) AS unique_tracks
       FROM event
       WHERE timestamp > ? AND timestamp <= ?`,
      [fromMs, nowMs]
    ),
    conn.getFirstAsync<{
      joined_at_ms: number | null;
      all_time_ms: number | null;
    }>(
      `SELECT MIN(CASE WHEN timestamp > 0 THEN timestamp END) AS joined_at_ms,
              SUM(play_time_ms) AS all_time_ms
       FROM event`
    ),
    conn.getFirstAsync<SongRow & { first_ts: number }>(
      `SELECT s.*, e.timestamp AS first_ts
       FROM event e
       JOIN song s ON s.id = e.song_id
       WHERE e.timestamp > ? AND e.timestamp <= ?
       ORDER BY e.timestamp ASC, e.id ASC
       LIMIT 1`,
      [fromMs, nowMs]
    ),
    conn.getAllAsync<SongRow & { play_time_ms: number; play_count: number }>(
      `SELECT s.*,
              SUM(e.play_time_ms) AS play_time_ms,
              COUNT(1) AS play_count
       FROM event e
       JOIN song s ON s.id = e.song_id
       WHERE e.timestamp > ? AND e.timestamp <= ?
       GROUP BY e.song_id
       ORDER BY play_time_ms DESC
       LIMIT 20`,
      [fromMs, nowMs]
    ),
    conn.getAllAsync<{
      artists_json: string;
      artist: string;
      source: string;
      play_time_ms: number;
      play_count: number;
    }>(
      `SELECT s.artists_json, s.artist, s.source,
              SUM(e.play_time_ms) AS play_time_ms,
              COUNT(1) AS play_count
       FROM event e
       JOIN song s ON s.id = e.song_id
       WHERE e.timestamp > ? AND e.timestamp <= ?
       GROUP BY e.song_id`,
      [fromMs, nowMs]
    ),
    conn.getAllAsync<{
      album_id: string;
      title: string;
      artist: string;
      thumbnail_url: string | null;
      play_time_ms: number;
      play_count: number;
      preview_song_id: string | null;
    }>(
      `SELECT s.album_id AS album_id,
              COALESCE(a.title, s.album_name, 'Unknown Album') AS title,
              COALESCE(a.artist, s.artist) AS artist,
              COALESCE(a.thumbnail_url, s.thumbnail_url) AS thumbnail_url,
              SUM(e.play_time_ms) AS play_time_ms,
              COUNT(1) AS play_count,
              MIN(s.id) AS preview_song_id
       FROM event e
       JOIN song s ON s.id = e.song_id
       LEFT JOIN album a ON a.id = s.album_id
       WHERE e.timestamp > ? AND e.timestamp <= ?
         AND s.album_id IS NOT NULL AND s.album_id != ''
       GROUP BY s.album_id
       ORDER BY play_time_ms DESC
       LIMIT 15`,
      [fromMs, nowMs]
    ),
    conn.getAllAsync<{
      song_id: string;
      timestamp: number;
      play_time_ms: number;
    }>(
      `SELECT song_id, timestamp, play_time_ms
       FROM event
       WHERE timestamp > ? AND timestamp <= ?`,
      [fromMs, nowMs]
    ),
    conn.getFirstAsync<{ cnt: number }>(
      `SELECT COUNT(1) AS cnt
       FROM (
         SELECT song_id, MIN(timestamp) AS first_ts
         FROM event
         WHERE timestamp > 0
         GROUP BY song_id
         HAVING first_ts > ? AND first_ts <= ?
       )`,
      [fromMs, nowMs]
    ),
    conn.getAllAsync<SongRow>(
      `SELECT s.*
       FROM (
         SELECT song_id, MIN(timestamp) AS first_ts
         FROM event
         WHERE timestamp > 0
         GROUP BY song_id
         HAVING first_ts > ? AND first_ts <= ?
         ORDER BY first_ts DESC
         LIMIT 12
       ) d
       JOIN song s ON s.id = d.song_id
       ORDER BY d.first_ts DESC`,
      [fromMs, nowMs]
    ),
  ]);

  const artistAgg = new Map<
    string,
    { artist: ArtistRef; playTimeMs: number; playCount: number }
  >();
  for (const row of artistRows) {
    const temp = rowToTrack({
      id: '',
      title: '',
      artist: row.artist,
      artists_json: row.artists_json,
      album_id: null,
      album_name: null,
      duration_sec: 0,
      thumbnail_url: null,
      explicit: 0,
      is_music_video: 0,
      is_local: 0,
      local_uri: null,
      source: row.source,
      youtube_id: null,
      saavn_id: null,
      isrc: null,
      year: null,
      liked: 0,
      disliked: 0,
      in_library: 0,
      liked_at: null,
      total_play_time_ms: 0,
    });
    for (const ref of temp.artists) {
      const key = ref.id || `name:${normalizeName(ref.name)}`;
      const existing = artistAgg.get(key);
      if (existing) {
        existing.playTimeMs += row.play_time_ms;
        existing.playCount += row.play_count;
      } else {
        artistAgg.set(key, {
          artist: ref,
          playTimeMs: row.play_time_ms,
          playCount: row.play_count,
        });
      }
    }
  }

  const weekdayMs = [0, 0, 0, 0, 0, 0, 0];
  const hourlyMs = new Array<number>(24).fill(0);
  const activeDayIndices = new Set<number>();
  const dailySongCounts = new Map<string, { songId: string; plays: number; dayStartMs: number }>();

  for (const ev of periodEvents) {
    const ts = ev.timestamp;
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const ms = Math.max(0, ev.play_time_ms || 0);
    const d = new Date(ts);
    const weekdayIdx = (d.getDay() + 6) % 7; // Monday=0 .. Sunday=6
    weekdayMs[weekdayIdx] += ms;
    hourlyMs[d.getHours()] += ms;

    const year = d.getFullYear();
    const month = d.getMonth();
    const date = d.getDate();
    const dayIndex = Math.floor(Date.UTC(year, month, date) / DAY_MS);
    activeDayIndices.add(dayIndex);

    if (ev.song_id) {
      const key = `${ev.song_id}:${dayIndex}`;
      const existing = dailySongCounts.get(key);
      if (existing) {
        existing.plays += 1;
      } else {
        dailySongCounts.set(key, {
          songId: ev.song_id,
          plays: 1,
          dayStartMs: new Date(year, month, date).getTime(),
        });
      }
    }
  }

  let longestStreakDays = 0;
  if (activeDayIndices.size > 0) {
    const sortedDays = Array.from(activeDayIndices).sort((a, b) => a - b);
    let currentRun = 1;
    longestStreakDays = 1;
    for (let i = 1; i < sortedDays.length; i += 1) {
      if (sortedDays[i] === sortedDays[i - 1] + 1) {
        currentRun += 1;
        if (currentRun > longestStreakDays) longestStreakDays = currentRun;
      } else {
        currentRun = 1;
      }
    }
  }

  let bestRepeat: { songId: string; plays: number; dayStartMs: number } | null = null;
  for (const entry of dailySongCounts.values()) {
    if (entry.plays < 2) continue;
    if (
      !bestRepeat ||
      entry.plays > bestRepeat.plays ||
      (entry.plays === bestRepeat.plays && entry.dayStartMs > bestRepeat.dayStartMs)
    ) {
      bestRepeat = entry;
    }
  }

  const topTracks = topTrackRows.map((row) => ({
    track: rowToTrack(row),
    playTimeMs: row.play_time_ms,
    playCount: row.play_count,
  }));

  const lookupTrackIds = new Set<string>();
  const topTrackById = new Map(topTracks.map((t) => [t.track.id, t.track]));
  for (const row of albumRows) {
    if (row.preview_song_id && !topTrackById.has(row.preview_song_id)) {
      lookupTrackIds.add(row.preview_song_id);
    }
  }
  if (bestRepeat && !topTrackById.has(bestRepeat.songId)) {
    lookupTrackIds.add(bestRepeat.songId);
  }

  const fetchedLookup = new Map<string, Track>();
  if (lookupTrackIds.size > 0) {
    const fetched = await getSongsByIds(Array.from(lookupTrackIds), conn);
    for (const track of fetched) {
      fetchedLookup.set(track.id, track);
    }
  }

  const resolveTrack = (id: string | null | undefined): Track | null => {
    if (!id) return null;
    return topTrackById.get(id) ?? fetchedLookup.get(id) ?? null;
  };

  const repeatResolved = bestRepeat ? resolveTrack(bestRepeat.songId) : null;
  const repeatTrack =
    bestRepeat && repeatResolved
      ? {
          track: repeatResolved,
          plays: bestRepeat.plays,
          dayStartMs: bestRepeat.dayStartMs,
        }
      : null;

  const topArtists = Array.from(artistAgg.values())
    .sort((a, b) => b.playTimeMs - a.playTimeMs)
    .slice(0, 20);

  const totalPlayTimeMs = totalsRow?.total_ms ?? 0;

  return {
    periodLabel,
    periodDays,
    totalListeningMinutes: Math.round(totalPlayTimeMs / 60_000),
    totalPlayTimeMs,
    totalPlays: totalsRow?.total_plays ?? 0,
    uniqueTracks: totalsRow?.unique_tracks ?? 0,
    uniqueArtists: artistAgg.size,
    joinedAtMs:
      allTimeRow?.joined_at_ms && allTimeRow.joined_at_ms > 0 ? allTimeRow.joined_at_ms : null,
    allTimePlayTimeMs: allTimeRow?.all_time_ms ?? 0,
    monthProgressPct: computePeriodProgressPct(periodDays, nowMs),
    firstTrack: firstTrackRow
      ? { track: rowToTrack(firstTrackRow), timestamp: firstTrackRow.first_ts }
      : null,
    weekdayMs,
    hourlyMs,
    longestStreakDays,
    repeatTrack,
    newTracksCount: newTracksCountRow?.cnt ?? 0,
    newTracks: newTrackRows.map(rowToTrack),
    topTracks,
    topArtists,
    topAlbums: albumRows.map((row) => ({
      albumId: row.album_id,
      title: row.title,
      artist: row.artist,
      thumbnailUrl: row.thumbnail_url,
      playTimeMs: row.play_time_ms,
      playCount: row.play_count,
      previewTrack: resolveTrack(row.preview_song_id),
    })),
    topGenres: [],
  };
}

/**
 * Ultra-lightweight single-query preview for the Home Recap entry card.
 * Avoids running the full 8-query `getRecapStats` scan when the user is just on Home.
 */
export async function getRecapQuickPreview(
  periodDays: number = 30,
  db?: SQLiteDatabase
): Promise<{ totalListeningMinutes: number; totalPlays: number }> {
  const conn = await ensureDb(db);
  const nowMs = Date.now();
  const fromMs = periodDays <= 0 ? 0 : nowMs - DAY_MS * periodDays;
  const row = await conn.getFirstAsync<{
    total_ms: number | null;
    total_plays: number;
  }>(
    `SELECT SUM(play_time_ms) AS total_ms, COUNT(1) AS total_plays
     FROM event
     WHERE timestamp > ? AND timestamp <= ?`,
    [fromMs, nowMs]
  );
  return {
    totalListeningMinutes: Math.round((row?.total_ms ?? 0) / 60_000),
    totalPlays: row?.total_plays ?? 0,
  };
}

/**
 * Convenience object grouping all DAO operations for dependency injection.
 */
export const songDao = {
  upsertSong,
  upsertSongs,
  getSongById,
  getSongsByIds,
  toggleLike,
  toggleDislike,
  setInLibrary,
  recordPlayEvent,
  upsertAlbum,
  getAlbumById,
  upsertArtist,
  getArtistById,
  createPlaylist,
  renamePlaylist,
  deletePlaylist,
  addSongsToPlaylist,
  removeSongFromPlaylist,
  reorderPlaylistSongs,
  getPlaylists,
  getPlaylistById,
  getPlaylistWithSongs,
  blockArtist,
  unblockArtist,
  getBlockedArtists,
  getBlockedArtistIds,
  getBlockedArtistNames,
  getBlockedArtistIdsCached,
  getBlockedArtistNamesCached,
  subscribeBlockedArtists,
  isArtistBlocked,
  saveLyrics,
  getCachedLyrics,
  deleteCachedLyrics,
  clearLyricsCache,
  saveTrackAnalysis,
  getTrackAnalysis,
  addSearchQuery,
  getSearchHistory,
  removeSearchQuery,
  clearSearchHistory,
  relatedSongs,
  hasRelatedSongs,
  saveRelatedSongs,
  quickPicks,
  forgottenFavorites,
  keepListening,
  mostPlayedSongs,
  mostPlayedAlbums,
  mostPlayedArtists,
  lastEventSongId,
  recentSongs,
  likedSongs,
  allSongs,
  localSongs,
  getHistory,
  getRecapQuickPreview,
  getRecapStats,
};
