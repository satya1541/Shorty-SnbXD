import { getDocumentAsync } from 'expo-document-picker';
import {
  AssetField,
  MediaType,
  PermissionStatus,
  Query,
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-media-library';
import { Platform } from 'react-native';

import type { ArtistRef, Track } from '@/types/music';

export interface MediaPermissionState {
  granted: boolean;
  status: PermissionStatus;
  canAskAgain: boolean;
  accessPrivileges: 'all' | 'limited' | 'none';
}

export interface ScanLocalAudioOptions {
  filterShortTracks?: boolean;
  minDurationSec?: number;
  maxTracks?: number;
}

export interface LocalAudioFolder {
  folderName: string;
  folderPath: string;
  tracks: Track[];
}

export interface ParsedTrackMetadata {
  artist: string;
  title: string;
}

const EXCLUDED_EXTENSIONS = new Set(['.opus', '.amr']);

const EXCLUDED_FILENAME_PATTERNS: readonly RegExp[] = [
  /^PTT-/i,
  /^AUD-.*-WA/i,
  /^REC_/i,
  /^VOICE_/i,
  /^CALL_/i,
];

const EXCLUDED_PATH_SEGMENTS: readonly string[] = [
  '/notifications',
  '/ringtones',
  '/alarms',
];

const AUDIO_EXTENSION_REGEX = /\.(mp3|m4a|aac|flac|wav|ogg|opus|amr|wma|alac|aiff|webm|3gp|3gpp)$/i;
const LEADING_TRACK_NUMBER_REGEX = /^\d{1,3}\s*[-._)]\s+(?=\S)/;
const ARTIST_TITLE_SPLIT_REGEX = /\s+[-–—]\s+/;
const PAGE_SIZE = 200;
const ASSET_INFO_BATCH_SIZE = 25;

function safeDecodeUri(uri: string): string {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

function getFileExtension(fileNameOrUri: string): string {
  const clean = fileNameOrUri.split('?')[0]?.split('#')[0] ?? fileNameOrUri;
  const dotIndex = clean.lastIndexOf('.');
  if (dotIndex < 0) return '';
  return clean.slice(dotIndex).toLowerCase();
}

function getBaseName(fileNameOrUri: string): string {
  const decoded = safeDecodeUri(fileNameOrUri).split('?')[0]?.split('#')[0] ?? fileNameOrUri;
  const normalized = decoded.replace(/\\/g, '/');
  const slashIndex = normalized.lastIndexOf('/');
  return slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
}

function slugifyId(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown';
}

function normalizePermissionResponse(response: {
  granted: boolean;
  status: PermissionStatus;
  canAskAgain: boolean;
  accessPrivileges?: 'all' | 'limited' | 'none';
}): MediaPermissionState {
  return {
    granted: response.granted,
    status: response.status,
    canAskAgain: response.canAskAgain,
    accessPrivileges: response.accessPrivileges ?? (response.granted ? 'all' : 'none'),
  };
}

/**
 * Checks current audio media library permission state without prompting.
 */
export async function checkMediaPermissions(): Promise<MediaPermissionState> {
  if (Platform.OS === 'web') {
    return {
      granted: false,
      status: PermissionStatus.UNDETERMINED,
      canAskAgain: false,
      accessPrivileges: 'none',
    };
  }

  const response = await getPermissionsAsync(false, ['audio']);
  return normalizePermissionResponse(response);
}

/**
 * Requests read access to local audio files.
 * On Android 13+, uses the granular `'audio'` permission only.
 */
export async function requestMediaPermissions(): Promise<MediaPermissionState> {
  if (Platform.OS === 'web') {
    return {
      granted: false,
      status: PermissionStatus.UNDETERMINED,
      canAskAgain: false,
      accessPrivileges: 'none',
    };
  }

  const response = await requestPermissionsAsync(false, ['audio']);
  return normalizePermissionResponse(response);
}

/**
 * Returns true if the file looks like a voice note, call recording, ringtone,
 * notification sound, or alarm clip that should be excluded from music scans.
 */
export function isExcludedAudioFile(filename: string, uri: string): boolean {
  const baseName = getBaseName(filename || uri);
  const extension = getFileExtension(baseName) || getFileExtension(uri);
  if (EXCLUDED_EXTENSIONS.has(extension)) {
    return true;
  }

  if (EXCLUDED_FILENAME_PATTERNS.some((pattern) => pattern.test(baseName))) {
    return true;
  }

  const normalizedPath = safeDecodeUri(uri).replace(/\\/g, '/').toLowerCase();
  for (const segment of EXCLUDED_PATH_SEGMENTS) {
    if (normalizedPath.includes(`${segment}/`) || normalizedPath.endsWith(segment)) {
      return true;
    }
  }

  return false;
}

/**
 * Parses a clean `{ artist, title }` pair from a local audio filename.
 */
export function parseArtistAndTitle(filename: string): ParsedTrackMetadata {
  const baseName = getBaseName(filename).replace(AUDIO_EXTENSION_REGEX, '');
  const cleaned = baseName
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(LEADING_TRACK_NUMBER_REGEX, '')
    .trim();

  if (!cleaned) {
    return { artist: 'Unknown Artist', title: 'Untitled Track' };
  }

  const parts = cleaned.split(ARTIST_TITLE_SPLIT_REGEX).map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const artist = parts[0] ?? 'Unknown Artist';
    const title = parts.slice(1).join(' - ').trim();
    if (artist && title) {
      return { artist, title };
    }
  }

  return { artist: 'Unknown Artist', title: cleaned };
}

/**
 * Extracts a human-readable folder name and canonical folder path from a track URI.
 */
export function extractFolderInfo(uri: string | null | undefined): {
  folderName: string;
  folderPath: string;
} {
  if (!uri) {
    return { folderName: 'Device Audio', folderPath: 'local://device-audio' };
  }

  const decoded = safeDecodeUri(uri).split('?')[0]?.split('#')[0] ?? uri;
  const normalized = decoded.replace(/\\/g, '/');

  // Android MediaStore opaque IDs (e.g. content://media/external/audio/media/1234)
  if (/^content:\/\/media\/[^/]+\/audio\/media\/\d+$/i.test(normalized)) {
    return { folderName: 'Device Audio', folderPath: 'content://media/audio' };
  }

  // Strip file:// prefix for display path while preserving original scheme-less folder path
  const withoutScheme = normalized.replace(/^file:\/\//i, '');
  const lastSlash = withoutScheme.lastIndexOf('/');
  if (lastSlash <= 0) {
    return { folderName: 'Device Audio', folderPath: '/' };
  }

  const folderPath = withoutScheme.slice(0, lastSlash);
  const segments = folderPath.split('/').filter(Boolean);
  const folderName = segments[segments.length - 1] ?? 'Device Audio';

  return { folderName, folderPath };
}

function buildLocalTrack(params: {
  id: string;
  uri: string;
  filename: string;
  durationSec: number;
}): Track {
  const { artist, title } = parseArtistAndTitle(params.filename || params.uri);
  const artistRef: ArtistRef = {
    id: `local-artist:${slugifyId(artist)}`,
    name: artist,
    source: 'local',
  };

  return {
    id: `local:${params.id}`,
    title,
    artists: [artistRef],
    artist,
    albumId: null,
    albumName: null,
    durationSec: params.durationSec,
    thumbnailUrl: null,
    isLocal: true,
    localUri: params.uri,
    source: 'local',
  };
}

/**
 * Scans device audio via Expo SDK 58's `expo-media-library` Query API.
 * Filters out junk/voice notes and optionally tracks shorter than `minDurationSec`.
 */
export async function scanLocalAudioTracks(
  options: ScanLocalAudioOptions = {}
): Promise<Track[]> {
  if (Platform.OS === 'web') {
    return [];
  }

  const {
    filterShortTracks = true,
    minDurationSec = 30,
    maxTracks = 5000,
  } = options;

  const permissions = await checkMediaPermissions();
  if (!permissions.granted) {
    throw new Error('Media library audio permission has not been granted.');
  }

  const tracks: Track[] = [];
  let offset = 0;

  while (offset < maxTracks) {
    const remaining = maxTracks - offset;
    const limit = Math.min(PAGE_SIZE, remaining);

    const assets = await new Query()
      .eq(AssetField.MEDIA_TYPE, MediaType.AUDIO)
      .orderBy(AssetField.CREATION_TIME)
      .limit(limit)
      .offset(offset)
      .exe();

    if (assets.length === 0) {
      break;
    }

    for (let i = 0; i < assets.length; i += ASSET_INFO_BATCH_SIZE) {
      const batch = assets.slice(i, i + ASSET_INFO_BATCH_SIZE);
      const infos = await Promise.all(
        batch.map(async (asset) => {
          try {
            return await asset.getInfo();
          } catch {
            return null;
          }
        })
      );

      for (const info of infos) {
        if (!info) continue;

        const hasDuration = typeof info.duration === 'number' && Number.isFinite(info.duration);
        const durationSec = hasDuration ? Math.max(0, Math.round(info.duration ?? 0)) : 0;

        if (filterShortTracks && hasDuration && durationSec < minDurationSec) {
          continue;
        }

        if (isExcludedAudioFile(info.filename, info.uri)) {
          continue;
        }

        tracks.push(
          buildLocalTrack({
            id: info.id,
            uri: info.uri,
            filename: info.filename,
            durationSec,
          })
        );
      }
    }

    offset += assets.length;
    if (assets.length < limit) {
      break;
    }
  }

  tracks.sort((a, b) => a.title.localeCompare(b.title));
  return tracks;
}

/**
 * Groups local tracks by their parent directory path.
 */
export function groupTracksByFolder(tracks: readonly Track[]): LocalAudioFolder[] {
  const folderMap = new Map<string, LocalAudioFolder>();

  for (const track of tracks) {
    const { folderName, folderPath } = extractFolderInfo(track.localUri);
    const existing = folderMap.get(folderPath);
    if (existing) {
      existing.tracks.push(track);
    } else {
      folderMap.set(folderPath, {
        folderName,
        folderPath,
        tracks: [track],
      });
    }
  }

  const folders = Array.from(folderMap.values());
  for (const folder of folders) {
    folder.tracks.sort((a, b) => a.title.localeCompare(b.title));
  }
  folders.sort((a, b) => a.folderName.localeCompare(b.folderName));
  return folders;
}

/**
 * Opens the system document picker for selective local audio import (iOS, web, or Android fallback).
 */
export async function pickLocalAudioFiles(
  options: { multiple?: boolean } = {}
): Promise<Track[]> {
  const result = await getDocumentAsync({
    type: ['audio/*'],
    multiple: options.multiple ?? true,
    copyToCacheDirectory: Platform.OS !== 'web',
  });

  if (result.canceled) {
    return [];
  }

  return result.assets.map((asset, index) => {
    const stableId = `${asset.lastModified}-${slugifyId(asset.name)}-${index}`;
    return buildLocalTrack({
      id: stableId,
      uri: asset.uri,
      filename: asset.name,
      durationSec: 0,
    });
  });
}
