import type {
  Album,
  ArtistRef,
  LyricLine,
  LyricsData,
  LyricsProviderId,
  MusicSource,
  Playlist,
  ShazamMatch,
  Track,
} from '@/types/music';

export const DB_NAME = 'shorty_yuma.db';
export const SCHEMA_VERSION = 39;

/**
 * Replicates YumaPlayer Room v39 schema in SQLite.
 */
export const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS song (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  artists_json TEXT NOT NULL DEFAULT '[]',
  album_id TEXT,
  album_name TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  thumbnail_url TEXT,
  explicit INTEGER NOT NULL DEFAULT 0,
  is_music_video INTEGER NOT NULL DEFAULT 0,
  is_local INTEGER NOT NULL DEFAULT 0,
  local_uri TEXT,
  source TEXT NOT NULL DEFAULT 'youtube',
  youtube_id TEXT,
  saavn_id TEXT,
  isrc TEXT,
  year INTEGER,
  liked INTEGER NOT NULL DEFAULT 0,
  disliked INTEGER NOT NULL DEFAULT 0,
  in_library INTEGER NOT NULL DEFAULT 0,
  liked_at INTEGER,
  total_play_time_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS album (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  artists_json TEXT NOT NULL DEFAULT '[]',
  year INTEGER,
  song_count INTEGER NOT NULL DEFAULT 0,
  thumbnail_url TEXT,
  source TEXT NOT NULL DEFAULT 'youtube',
  browse_id TEXT,
  playlist_id TEXT
);

CREATE TABLE IF NOT EXISTS artist (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  thumbnail_url TEXT,
  source TEXT NOT NULL DEFAULT 'youtube',
  blocked_at INTEGER
);

CREATE TABLE IF NOT EXISTS playlist (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  thumbnail_url TEXT,
  author TEXT,
  is_local INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'custom',
  browse_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS playlist_song_map (
  playlist_id TEXT NOT NULL,
  song_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, song_id),
  FOREIGN KEY (playlist_id) REFERENCES playlist(id) ON DELETE CASCADE,
  FOREIGN KEY (song_id) REFERENCES song(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  play_time_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS related_song_map (
  song_id TEXT NOT NULL,
  related_song_id TEXT NOT NULL,
  PRIMARY KEY (song_id, related_song_id)
);

CREATE TABLE IF NOT EXISTS lyrics (
  track_id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0,
  word_synced INTEGER NOT NULL DEFAULT 0,
  lines_json TEXT NOT NULL DEFAULT '[]',
  plain_text TEXT,
  offset_ms INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS search_history (
  query TEXT PRIMARY KEY NOT NULL,
  timestamp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS track_analysis (
  track_id TEXT PRIMARY KEY NOT NULL,
  bpm REAL,
  energy REAL,
  key_name TEXT,
  intro_end_ms INTEGER,
  outro_start_ms INTEGER,
  analyzed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS shazam_history (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT,
  thumbnail_url TEXT,
  youtube_id TEXT,
  matched_at INTEGER NOT NULL
);
`;

export const CREATE_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_song_album_id ON song(album_id);
CREATE INDEX IF NOT EXISTS idx_song_liked ON song(liked);
CREATE INDEX IF NOT EXISTS idx_song_total_play_time ON song(total_play_time_ms DESC);
CREATE INDEX IF NOT EXISTS idx_song_is_local ON song(is_local);
CREATE INDEX IF NOT EXISTS idx_event_song_id ON event(song_id);
CREATE INDEX IF NOT EXISTS idx_event_timestamp ON event(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_related_song_map_song_id ON related_song_map(song_id);
CREATE INDEX IF NOT EXISTS idx_related_song_map_related_id ON related_song_map(related_song_id);
CREATE INDEX IF NOT EXISTS idx_playlist_song_map_playlist_pos ON playlist_song_map(playlist_id, position);
CREATE INDEX IF NOT EXISTS idx_artist_blocked_at ON artist(blocked_at);
CREATE INDEX IF NOT EXISTS idx_search_history_timestamp ON search_history(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_shazam_history_matched_at ON shazam_history(matched_at DESC);
`;

// ---------------------------------------------------------------------------
// Raw SQLite row interfaces
// ---------------------------------------------------------------------------

export interface SongRow {
  id: string;
  title: string;
  artist: string;
  artists_json: string;
  album_id: string | null;
  album_name: string | null;
  duration_sec: number;
  thumbnail_url: string | null;
  explicit: number;
  is_music_video: number;
  is_local: number;
  local_uri: string | null;
  source: string;
  youtube_id: string | null;
  saavn_id: string | null;
  isrc: string | null;
  year: number | null;
  liked: number;
  disliked: number;
  in_library: number;
  liked_at: number | null;
  total_play_time_ms: number;
}

export interface AlbumRow {
  id: string;
  title: string;
  artist: string;
  artists_json: string;
  year: number | null;
  song_count: number;
  thumbnail_url: string | null;
  source: string;
  browse_id: string | null;
  playlist_id: string | null;
}

export interface ArtistRow {
  id: string;
  name: string;
  thumbnail_url: string | null;
  source: string;
  blocked_at: number | null;
}

export interface PlaylistRow {
  id: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  author: string | null;
  is_local: number;
  source: string;
  browse_id: string | null;
  created_at: number;
  updated_at: number;
  song_count?: number;
}

export interface EventRow {
  id: number;
  song_id: string;
  timestamp: number;
  play_time_ms: number;
}

export interface LyricsRow {
  track_id: string;
  provider: string;
  synced: number;
  word_synced: number;
  lines_json: string;
  plain_text: string | null;
  offset_ms: number;
  fetched_at: number;
}

export interface SearchHistoryRow {
  query: string;
  timestamp: number;
}

export interface TrackAnalysisRow {
  track_id: string;
  bpm: number | null;
  energy: number | null;
  key_name: string | null;
  intro_end_ms: number | null;
  outro_start_ms: number | null;
  analyzed_at: number;
}

export interface TrackAnalysis {
  trackId: string;
  bpm: number | null;
  energy: number | null;
  keyName: string | null;
  introEndMs: number | null;
  outroStartMs: number | null;
  analyzedAt: number;
}

export interface ShazamHistoryRow {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  thumbnail_url: string | null;
  youtube_id: string | null;
  matched_at: number;
}

// ---------------------------------------------------------------------------
// Safe JSON & Domain Mappers
// ---------------------------------------------------------------------------

function normalizeSource(value: string): MusicSource {
  if (value === 'jiosaavn' || value === 'flac' || value === 'local' || value === 'youtube') {
    return value;
  }
  return 'youtube';
}

function normalizePlaylistSource(value: string): MusicSource | 'custom' {
  if (value === 'custom') return 'custom';
  return normalizeSource(value);
}

function normalizeLyricsProvider(value: string): LyricsProviderId {
  switch (value) {
    case 'lrcred':
    case 'betterlyrics':
    case 'youlyplus':
    case 'lrclib':
    case 'kugou':
    case 'simpmusic':
    case 'unison':
    case 'youtube':
    case 'custom':
      return value;
    default:
      return 'lrclib';
  }
}

export function parseArtistsJson(raw: string, fallbackArtist: string): ArtistRef[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const refs: ArtistRef[] = [];
      for (const entry of parsed) {
        if (typeof entry === 'object' && entry !== null && 'name' in entry) {
          const item = entry as Record<string, unknown>;
          const name = typeof item.name === 'string' ? item.name.trim() : '';
          if (!name) continue;
          const id = typeof item.id === 'string' && item.id.length > 0 ? item.id : `name:${name.toLowerCase()}`;
          refs.push({
            id,
            name,
            source: typeof item.source === 'string' ? normalizeSource(item.source) : undefined,
            thumbnailUrl: typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : null,
          });
        }
      }
      if (refs.length > 0) return refs;
    }
  } catch {
    // Fall back to display artist name.
  }

  const trimmed = fallbackArtist.trim();
  if (!trimmed) return [];
  return [{ id: `name:${trimmed.toLowerCase()}`, name: trimmed }];
}

export function serializeArtists(artists: ArtistRef[] | undefined, fallbackArtist: string): string {
  if (Array.isArray(artists) && artists.length > 0) {
    return JSON.stringify(
      artists.map((a) => ({
        id: a.id,
        name: a.name,
        ...(a.source ? { source: a.source } : {}),
        ...(a.thumbnailUrl ? { thumbnailUrl: a.thumbnailUrl } : {}),
      }))
    );
  }
  const trimmed = fallbackArtist.trim();
  if (!trimmed) return '[]';
  return JSON.stringify([{ id: `name:${trimmed.toLowerCase()}`, name: trimmed }]);
}

export function rowToTrack(row: SongRow): Track {
  const source = normalizeSource(row.source);
  const artists = parseArtistsJson(row.artists_json, row.artist);
  return {
    id: row.id,
    title: row.title,
    artist: row.artist || artists.map((a) => a.name).join(', '),
    artists,
    albumId: row.album_id,
    albumName: row.album_name,
    durationSec: row.duration_sec,
    thumbnailUrl: row.thumbnail_url,
    explicit: row.explicit !== 0,
    isMusicVideo: row.is_music_video !== 0,
    isLocal: row.is_local !== 0,
    localUri: row.local_uri,
    source,
    youtubeId: row.youtube_id,
    saavnId: row.saavn_id,
    isrc: row.isrc,
    year: row.year,
    liked: row.liked !== 0,
    disliked: row.disliked !== 0,
    inLibrary: row.in_library !== 0,
    likedAt: row.liked_at,
    totalPlayTimeMs: row.total_play_time_ms,
  };
}

export function rowToAlbum(row: AlbumRow): Album {
  const source = normalizeSource(row.source);
  const artists = parseArtistsJson(row.artists_json, row.artist);
  return {
    id: row.id,
    title: row.title,
    artist: row.artist || artists.map((a) => a.name).join(', '),
    artists,
    year: row.year,
    songCount: row.song_count,
    thumbnailUrl: row.thumbnail_url,
    source,
    browseId: row.browse_id,
    playlistId: row.playlist_id,
  };
}

export function rowToArtistRef(row: ArtistRow): ArtistRef {
  return {
    id: row.id,
    name: row.name,
    source: normalizeSource(row.source),
    thumbnailUrl: row.thumbnail_url,
  };
}

export function rowToPlaylist(row: PlaylistRow): Playlist {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    thumbnailUrl: row.thumbnail_url,
    author: row.author,
    isLocal: row.is_local !== 0,
    source: normalizePlaylistSource(row.source),
    browseId: row.browse_id,
    songCount: row.song_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function rowToLyrics(row: LyricsRow): LyricsData {
  let lines: LyricLine[] = [];
  try {
    const parsed: unknown = JSON.parse(row.lines_json);
    if (Array.isArray(parsed)) {
      lines = parsed as LyricLine[];
    }
  } catch {
    lines = [];
  }
  return {
    trackId: row.track_id,
    provider: normalizeLyricsProvider(row.provider),
    synced: row.synced !== 0,
    wordSynced: row.word_synced !== 0,
    lines,
    plainText: row.plain_text ?? undefined,
    offsetMs: row.offset_ms,
    fetchedAt: row.fetched_at,
  };
}

export function rowToTrackAnalysis(row: TrackAnalysisRow): TrackAnalysis {
  return {
    trackId: row.track_id,
    bpm: row.bpm,
    energy: row.energy,
    keyName: row.key_name,
    introEndMs: row.intro_end_ms,
    outroStartMs: row.outro_start_ms,
    analyzedAt: row.analyzed_at,
  };
}

export function rowToShazamMatch(row: ShazamHistoryRow): ShazamMatch {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    thumbnailUrl: row.thumbnail_url,
    youtubeId: row.youtube_id,
    matchedAt: row.matched_at,
  };
}
