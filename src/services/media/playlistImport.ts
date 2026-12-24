import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import type { Playlist, Track } from '@/types/music';

export type ImportSourceType =
  | 'youtube'
  | 'jiosaavn_playlist'
  | 'jiosaavn_album'
  | 'csv'
  | 'm3u'
  | 'unknown';

export interface DetectedImportSource {
  type: ImportSourceType;
  id?: string;
  normalizedUrl?: string;
}

export interface ImportedTrackItem {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  url?: string;
}

export interface ParsedPlaylist {
  name: string;
  tracks: ImportedTrackItem[];
}

export interface PlaylistImportResolvers {
  resolveYouTubePlaylist?: (playlistId: string, url: string) => Promise<Playlist>;
  resolveJioSaavnPlaylist?: (playlistId: string, url: string) => Promise<Playlist>;
  resolveJioSaavnAlbum?: (albumId: string, url: string) => Promise<Playlist>;
}

export type PlaylistExportFormat = 'm3u' | 'json';

export interface PlaylistExportResult {
  uri: string;
  fileName: string;
  mimeType: string;
  shared: boolean;
}

const YOUTUBE_BARE_ID_REGEX = /^(PL|OLAK5uy_|RD|UU|FL)[A-Za-z0-9_-]{8,}$/;
const YOUTUBE_URL_LIST_REGEX =
  /(?:https?:\/\/)?(?:music\.|www\.|m\.)?(?:youtube\.com|youtu\.be)\/.*[?&]list=([A-Za-z0-9_-]+)/i;
const JIOSAAVN_PLAYLIST_PREFIX_REGEX = /^jiosaavn:playlist:([A-Za-z0-9_-]+)$/i;
const JIOSAAVN_ALBUM_PREFIX_REGEX = /^jiosaavn:album:([A-Za-z0-9_-]+)$/i;
const JIOSAAVN_PLAYLIST_URL_REGEX =
  /(?:https?:\/\/)?(?:www\.)?(?:jio)?saavn\.com\/(?:s\/playlist|featured|playlist)\/[^?\s#]+\/([A-Za-z0-9_-]+)(?:[?#].*)?$/i;
const JIOSAAVN_ALBUM_URL_REGEX =
  /(?:https?:\/\/)?(?:www\.)?(?:jio)?saavn\.com\/(?:s\/album|album)\/[^?\s#]+\/([A-Za-z0-9_-]+)(?:[?#].*)?$/i;

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function sanitizeFileName(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64) || 'shorty-playlist'
  );
}

function ensureHttpUrl(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

/**
 * Detects whether user input is a YouTube playlist URL/ID, JioSaavn playlist/album URL/ID,
 * CSV content/file reference, or M3U/M3U8 playlist content/file reference.
 */
export function detectImportSource(input: string): DetectedImportSource {
  const trimmed = stripBom(input).trim();
  if (!trimmed) {
    return { type: 'unknown' };
  }

  // M3U / M3U8 text or filename
  if (
    /^#EXTM3U\b/i.test(trimmed) ||
    /#EXTINF:/i.test(trimmed) ||
    /\.m3u8?(?:[?#].*)?$/i.test(trimmed)
  ) {
    return { type: 'm3u' };
  }

  // Explicit JioSaavn shorthand prefixes
  const saavnPlaylistPrefix = trimmed.match(JIOSAAVN_PLAYLIST_PREFIX_REGEX);
  if (saavnPlaylistPrefix?.[1]) {
    const id = saavnPlaylistPrefix[1];
    return {
      type: 'jiosaavn_playlist',
      id,
      normalizedUrl: `https://www.jiosaavn.com/featured/playlist/${id}`,
    };
  }

  const saavnAlbumPrefix = trimmed.match(JIOSAAVN_ALBUM_PREFIX_REGEX);
  if (saavnAlbumPrefix?.[1]) {
    const id = saavnAlbumPrefix[1];
    return {
      type: 'jiosaavn_album',
      id,
      normalizedUrl: `https://www.jiosaavn.com/album/album/${id}`,
    };
  }

  // JioSaavn URLs (playlist & album)
  const saavnPlaylistMatch = trimmed.match(JIOSAAVN_PLAYLIST_URL_REGEX);
  if (saavnPlaylistMatch?.[1]) {
    return {
      type: 'jiosaavn_playlist',
      id: saavnPlaylistMatch[1],
      normalizedUrl: ensureHttpUrl(trimmed),
    };
  }

  const saavnAlbumMatch = trimmed.match(JIOSAAVN_ALBUM_URL_REGEX);
  if (saavnAlbumMatch?.[1]) {
    return {
      type: 'jiosaavn_album',
      id: saavnAlbumMatch[1],
      normalizedUrl: ensureHttpUrl(trimmed),
    };
  }

  // YouTube playlist URLs or bare IDs
  const ytUrlMatch = trimmed.match(YOUTUBE_URL_LIST_REGEX);
  if (ytUrlMatch?.[1]) {
    const id = ytUrlMatch[1];
    return {
      type: 'youtube',
      id,
      normalizedUrl: `https://music.youtube.com/playlist?list=${encodeURIComponent(id)}`,
    };
  }

  if (YOUTUBE_BARE_ID_REGEX.test(trimmed)) {
    return {
      type: 'youtube',
      id: trimmed,
      normalizedUrl: `https://music.youtube.com/playlist?list=${encodeURIComponent(trimmed)}`,
    };
  }

  // CSV filename or multiline text with comma-delimited header
  if (/\.csv(?:[?#].*)?$/i.test(trimmed)) {
    return { type: 'csv' };
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  if (
    trimmed.includes('\n') &&
    firstLine.includes(',') &&
    /(title|track|song|artist|album|name)/i.test(firstLine)
  ) {
    return { type: 'csv' };
  }

  return { type: 'unknown' };
}

function parseCsvRows(csvText: string): string[][] {
  const text = stripBom(csvText);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field.trim());
      field = '';
    } else if (char === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
      i += 1;
    } else if (char === '\n' || char === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function parseDurationToSeconds(raw: string | undefined, headerName: string): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (trimmed.includes(':')) {
    const segments = trimmed.split(':').map((s) => Number(s));
    if (segments.some((n) => !Number.isFinite(n) || n < 0)) return undefined;
    if (segments.length === 2) {
      return Math.round((segments[0] ?? 0) * 60 + (segments[1] ?? 0));
    }
    if (segments.length === 3) {
      return Math.round((segments[0] ?? 0) * 3600 + (segments[1] ?? 0) * 60 + (segments[2] ?? 0));
    }
    return undefined;
  }

  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const isMilliseconds = /\bms\b|millis/i.test(headerName) || numeric > 10_000;
  return Math.round(isMilliseconds ? numeric / 1000 : numeric);
}

function findColumnIndex(headers: readonly string[], patterns: readonly RegExp[]): number {
  for (const pattern of patterns) {
    const idx = headers.findIndex((header) => pattern.test(header));
    if (idx >= 0) return idx;
  }
  return -1;
}

/**
 * Parses CSV playlist exports (Spotify Exportify, TuneMyMusic, Soundiiz, or generic CSV).
 */
export function parseCsvPlaylist(
  csvText: string,
  defaultName = 'Imported CSV Playlist'
): ParsedPlaylist {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { name: defaultName, tracks: [] };
  }

  const headers = (rows[0] ?? []).map((header) => header.trim());
  const titleIdx = findColumnIndex(headers, [
    /^track\s*name$/i,
    /^title$/i,
    /^song(\s*name)?$/i,
    /^name$/i,
    /track|title|song/i,
  ]);
  const artistIdx = findColumnIndex(headers, [
    /^artist\s*name(\(s\)|s)?$/i,
    /^artists?$/i,
    /^channel$/i,
    /^author$/i,
    /artist/i,
  ]);
  const albumIdx = findColumnIndex(headers, [/^album\s*name$/i, /^album$/i, /album/i]);
  const durationIdx = findColumnIndex(headers, [
    /^duration\s*\(ms\)$/i,
    /^duration(\s*sec(onds)?)?$/i,
    /^length$/i,
    /duration|length/i,
  ]);
  const urlIdx = findColumnIndex(headers, [
    /^track\s*uri$/i,
    /^spotify\s*uri$/i,
    /^url$/i,
    /^link$/i,
    /url|uri|link/i,
  ]);

  const effectiveTitleIdx = titleIdx >= 0 ? titleIdx : 0;
  const effectiveArtistIdx = artistIdx >= 0 ? artistIdx : headers.length > 1 ? 1 : -1;
  const durationHeader = durationIdx >= 0 ? (headers[durationIdx] ?? '') : '';

  const tracks: ImportedTrackItem[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const title = row[effectiveTitleIdx]?.trim();
    if (!title) continue;

    const artist =
      effectiveArtistIdx >= 0 && row[effectiveArtistIdx]?.trim()
        ? row[effectiveArtistIdx].trim()
        : 'Unknown Artist';
    const album = albumIdx >= 0 ? row[albumIdx]?.trim() || undefined : undefined;
    const durationSec =
      durationIdx >= 0 ? parseDurationToSeconds(row[durationIdx], durationHeader) : undefined;
    const url = urlIdx >= 0 ? row[urlIdx]?.trim() || undefined : undefined;

    tracks.push({
      title,
      artist,
      ...(album ? { album } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      ...(url ? { url } : {}),
    });
  }

  return { name: defaultName, tracks };
}

function splitArtistTitleDisplay(display: string): { artist: string; title: string } {
  const cleaned = display.trim();
  if (!cleaned) {
    return { artist: 'Unknown Artist', title: 'Untitled Track' };
  }

  const parts = cleaned
    .split(/\s+[-–—]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return {
      artist: parts[0] ?? 'Unknown Artist',
      title: parts.slice(1).join(' - '),
    };
  }

  return { artist: 'Unknown Artist', title: cleaned };
}

function deriveTitleFromPath(target: string): string {
  const clean = target.split('?')[0]?.split('#')[0] ?? target;
  const lastSlash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  const fileName = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  try {
    return decodeURIComponent(fileName).replace(/\.[a-z0-9]{2,5}$/i, '').trim() || fileName;
  } catch {
    return fileName.replace(/\.[a-z0-9]{2,5}$/i, '').trim() || fileName;
  }
}

/**
 * Parses M3U / M3U8 playlists (supports `#PLAYLIST:`, `#EXTINF:`, `#EXTALB:`).
 */
export function parseM3uPlaylist(
  m3uText: string,
  defaultName = 'Imported M3U Playlist'
): ParsedPlaylist {
  const lines = stripBom(m3uText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let name = defaultName;
  let pendingInfo: { durationSec?: number; artist: string; title: string } | null = null;
  let pendingAlbum: string | undefined;
  const tracks: ImportedTrackItem[] = [];

  for (const line of lines) {
    if (/^#EXTM3U\b/i.test(line)) {
      continue;
    }

    if (/^#PLAYLIST:/i.test(line)) {
      const playlistName = line.slice('#PLAYLIST:'.length).trim();
      if (playlistName) name = playlistName;
      continue;
    }

    if (/^#EXTALB:/i.test(line)) {
      const albumName = line.slice('#EXTALB:'.length).trim();
      if (albumName) pendingAlbum = albumName;
      continue;
    }

    if (/^#EXTINF:/i.test(line)) {
      const body = line.slice('#EXTINF:'.length);
      const commaIndex = body.indexOf(',');
      const durationRaw = commaIndex >= 0 ? body.slice(0, commaIndex).trim() : body.trim();
      const displayRaw = commaIndex >= 0 ? body.slice(commaIndex + 1).trim() : '';
      const parsedDuration = Number(durationRaw.split(/\s+/)[0]);
      const durationSec =
        Number.isFinite(parsedDuration) && parsedDuration > 0
          ? Math.round(parsedDuration)
          : undefined;
      const { artist, title } = splitArtistTitleDisplay(displayRaw);
      pendingInfo = { durationSec, artist, title };
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (pendingInfo) {
      tracks.push({
        title: pendingInfo.title,
        artist: pendingInfo.artist,
        ...(pendingAlbum ? { album: pendingAlbum } : {}),
        ...(pendingInfo.durationSec !== undefined ? { durationSec: pendingInfo.durationSec } : {}),
        url: line,
      });
    } else {
      const derived = splitArtistTitleDisplay(deriveTitleFromPath(line));
      tracks.push({
        title: derived.title,
        artist: derived.artist,
        ...(pendingAlbum ? { album: pendingAlbum } : {}),
        url: line,
      });
    }

    pendingInfo = null;
    pendingAlbum = undefined;
  }

  return { name, tracks };
}

function resolveTrackExportUrl(track: Track): string {
  if (track.localUri) return track.localUri;
  if (track.youtubeId) return `https://music.youtube.com/watch?v=${encodeURIComponent(track.youtubeId)}`;
  if (track.source === 'youtube') {
    return `https://music.youtube.com/watch?v=${encodeURIComponent(track.id)}`;
  }
  if (track.saavnId) {
    return `jiosaavn:song:${track.saavnId}`;
  }
  return track.id;
}

/**
 * Serializes a playlist into extended M3U8 format.
 */
export function exportPlaylistToM3u(playlist: Playlist): string {
  const lines: string[] = ['#EXTM3U', `#PLAYLIST:${playlist.name}`];
  const songs = playlist.songs ?? [];

  for (const track of songs) {
    const duration = Number.isFinite(track.durationSec) && track.durationSec > 0
      ? Math.round(track.durationSec)
      : -1;
    const displayArtist = track.artist || 'Unknown Artist';
    if (track.albumName) {
      lines.push(`#EXTALB:${track.albumName}`);
    }
    lines.push(`#EXTINF:${duration},${displayArtist} - ${track.title}`);
    lines.push(resolveTrackExportUrl(track));
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Serializes a playlist into a versioned JSON document.
 */
export function exportPlaylistToJson(playlist: Playlist): string {
  return JSON.stringify(
    {
      schema: 'shorty.playlist.v1',
      exportedAt: new Date().toISOString(),
      playlist,
    },
    null,
    2
  );
}

/**
 * Writes a playlist export to cache (or triggers a browser download on web)
 * and opens the native share sheet via `expo-sharing`.
 */
export async function sharePlaylistExport(
  playlist: Playlist,
  format: PlaylistExportFormat
): Promise<PlaylistExportResult> {
  const isM3u = format === 'm3u';
  const content = isM3u ? exportPlaylistToM3u(playlist) : exportPlaylistToJson(playlist);
  const extension = isM3u ? 'm3u8' : 'json';
  const mimeType = isM3u ? 'audio/x-mpegurl' : 'application/json';
  const fileName = `${sanitizeFileName(playlist.name)}.${extension}`;

  if (Platform.OS === 'web') {
    if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([content], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = fileName;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      return { uri: blobUrl, fileName, mimeType, shared: true };
    }
    return { uri: '', fileName, mimeType, shared: false };
  }

  const file = new File(Paths.cache, fileName);
  if (file.exists) {
    file.delete();
  }
  file.create({ overwrite: true });
  await file.write(content);

  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(file.uri, {
      mimeType,
      dialogTitle: `Export ${playlist.name}`,
      UTI: isM3u ? 'public.m3u-playlist' : 'public.json',
    });
  }

  return {
    uri: file.uri,
    fileName,
    mimeType,
    shared: canShare,
  };
}

/**
 * Imports a remote playlist or album URL/ID across both YouTube and JioSaavn.
 */
export async function importFromUrl(
  url: string,
  resolvers: PlaylistImportResolvers
): Promise<Playlist> {
  const detected = detectImportSource(url);

  switch (detected.type) {
    case 'youtube': {
      if (!detected.id || !detected.normalizedUrl) {
        throw new Error('Could not extract a valid YouTube playlist ID from the URL.');
      }
      if (!resolvers.resolveYouTubePlaylist) {
        throw new Error('YouTube playlist resolver is not configured.');
      }
      return resolvers.resolveYouTubePlaylist(detected.id, detected.normalizedUrl);
    }

    case 'jiosaavn_playlist': {
      if (!detected.id || !detected.normalizedUrl) {
        throw new Error('Could not extract a valid JioSaavn playlist ID from the URL.');
      }
      if (!resolvers.resolveJioSaavnPlaylist) {
        throw new Error('JioSaavn playlist resolver is not configured.');
      }
      return resolvers.resolveJioSaavnPlaylist(detected.id, detected.normalizedUrl);
    }

    case 'jiosaavn_album': {
      if (!detected.id || !detected.normalizedUrl) {
        throw new Error('Could not extract a valid JioSaavn album ID from the URL.');
      }
      if (!resolvers.resolveJioSaavnAlbum) {
        throw new Error('JioSaavn album resolver is not configured.');
      }
      return resolvers.resolveJioSaavnAlbum(detected.id, detected.normalizedUrl);
    }

    case 'csv':
    case 'm3u':
      throw new Error(
        `Detected ${detected.type.toUpperCase()} content. Use parse${detected.type === 'csv' ? 'Csv' : 'M3u'}Playlist() for file/text imports.`
      );

    default:
      throw new Error(
        'Unsupported playlist URL. Paste a YouTube playlist URL/ID or a JioSaavn playlist/album URL.'
      );
  }
}
