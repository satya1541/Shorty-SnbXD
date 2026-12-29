import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import type { Track } from '@/types/music';

export const MAX_CACHE_BYTES = 200 * 1024 * 1024;
export const OFFLINE_DOWNLOADS_STORAGE_KEY = '@shorty_offline_downloads_v1';
export const LRU_CACHE_STORAGE_KEY = '@shorty_lru_cache_v1';

const CACHE_DIR_NAME = 'shorty-audio-cache';
const OFFLINE_DIR_NAME = 'shorty-offline-audio';

export interface CacheEntry {
  trackId: string;
  localUri: string;
  fileName: string;
  sizeBytes: number;
  cachedAt: number;
  lastAccessedAt: number;
  mimeType?: string;
}

export interface CacheStats {
  totalBytes: number;
  maxBytes: number;
  entryCount: number;
  utilizationRatio: number;
  entries: CacheEntry[];
}

export interface OfflineDownloadEntry {
  trackId: string;
  track: Track;
  localUri: string;
  fileName: string;
  sizeBytes: number;
  downloadedAt: number;
  mimeType?: string;
  sourceUrl?: string;
}

export interface DownloadProgressInfo {
  bytesWritten: number;
  totalBytes: number;
  progress: number;
}

export interface ExportTrackResult {
  exported: boolean;
  method: 'saf' | 'share' | 'unavailable';
  destinationUri?: string;
  reason?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hashString(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function sanitizeFileKey(input: string): string {
  const cleaned = input
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${cleaned || 'track'}_${hashString(input)}`;
}

function sanitizeExportFileName(title: string, artist: string, extension: string): string {
  const raw = artist && artist !== 'Unknown Artist' ? `${artist} - ${title}` : title;
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  return `${cleaned || 'shorty_track'}${ext}`;
}

function inferAudioExtension(url: string, mimeType?: string): string {
  const normalizedMime = mimeType?.toLowerCase().split(';')[0]?.trim();
  switch (normalizedMime) {
    case 'audio/flac':
    case 'audio/x-flac':
      return '.flac';
    case 'audio/mpeg':
    case 'audio/mp3':
      return '.mp3';
    case 'audio/ogg':
    case 'application/ogg':
      return '.ogg';
    case 'audio/opus':
      return '.opus';
    case 'audio/wav':
    case 'audio/x-wav':
      return '.wav';
    case 'audio/aac':
      return '.aac';
    case 'audio/webm':
      return '.webm';
    case 'audio/mp4':
    case 'audio/m4a':
    case 'audio/x-m4a':
      return '.m4a';
    default:
      break;
  }

  const cleanUrl = url.split('?')[0]?.split('#')[0] ?? url;
  const match = cleanUrl.match(/\.(m4a|mp3|flac|ogg|opus|wav|aac|webm)$/i);
  if (match && match[1]) {
    return `.${match[1].toLowerCase()}`;
  }
  return '.m4a';
}

function inferMimeTypeFromExtension(fileName: string, fallback?: string): string {
  if (fallback) return fallback;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.opus')) return 'audio/opus';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'audio/mp4';
}

function getCacheDirectory(): Directory {
  const dir = new Directory(Paths.cache, CACHE_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function getOfflineDirectory(): Directory {
  const dir = new Directory(Paths.document, OFFLINE_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function getFileSize(file: File): number {
  try {
    if (typeof file.size === 'number' && file.size > 0) {
      return file.size;
    }
    const info = file.info();
    return typeof info.size === 'number' && info.size > 0 ? info.size : 0;
  } catch {
    return 0;
  }
}

function safeDeleteFile(fileOrUri: File | string): void {
  try {
    const file = typeof fileOrUri === 'string' ? new File(fileOrUri) : fileOrUri;
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors for missing/inaccessible temp files.
  }
}

function isValidCacheEntry(value: unknown): value is CacheEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.trackId === 'string' &&
    typeof value.localUri === 'string' &&
    typeof value.fileName === 'string' &&
    typeof value.sizeBytes === 'number' &&
    typeof value.cachedAt === 'number' &&
    typeof value.lastAccessedAt === 'number'
  );
}

function isValidOfflineEntry(value: unknown): value is OfflineDownloadEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.trackId === 'string' &&
    isRecord(value.track) &&
    typeof value.track.id === 'string' &&
    typeof value.track.title === 'string' &&
    typeof value.localUri === 'string' &&
    typeof value.fileName === 'string' &&
    typeof value.sizeBytes === 'number' &&
    typeof value.downloadedAt === 'number'
  );
}

let cacheIndexMem: Record<string, CacheEntry> | null = null;
let offlineIndexMem: Record<string, OfflineDownloadEntry> | null = null;
let cacheIndexLoadPromise: Promise<Record<string, CacheEntry>> | null = null;
let offlineIndexLoadPromise: Promise<Record<string, OfflineDownloadEntry>> | null = null;
let cacheIndexLock: Promise<void> = Promise.resolve();
let offlineIndexLock: Promise<void> = Promise.resolve();

function withCacheIndexLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = cacheIndexLock.then(fn, fn);
  cacheIndexLock = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

function withOfflineIndexLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = offlineIndexLock.then(fn, fn);
  offlineIndexLock = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

async function readCacheIndex(): Promise<Record<string, CacheEntry>> {
  if (cacheIndexMem) return cacheIndexMem;
  if (cacheIndexLoadPromise) return cacheIndexLoadPromise;

  cacheIndexLoadPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(LRU_CACHE_STORAGE_KEY);
      if (!raw) {
        cacheIndexMem = {};
        return cacheIndexMem;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) {
        cacheIndexMem = {};
        return cacheIndexMem;
      }

      const result: Record<string, CacheEntry> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (isValidCacheEntry(value)) {
          result[key] = value;
        }
      }
      cacheIndexMem = result;
      return result;
    } catch {
      return {};
    } finally {
      cacheIndexLoadPromise = null;
    }
  })();

  return cacheIndexLoadPromise;
}

async function writeCacheIndex(index: Record<string, CacheEntry>): Promise<void> {
  cacheIndexMem = index;
  await AsyncStorage.setItem(LRU_CACHE_STORAGE_KEY, JSON.stringify(index));
}

async function readOfflineIndex(): Promise<Record<string, OfflineDownloadEntry>> {
  if (offlineIndexMem) return offlineIndexMem;
  if (offlineIndexLoadPromise) return offlineIndexLoadPromise;

  offlineIndexLoadPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(OFFLINE_DOWNLOADS_STORAGE_KEY);
      if (!raw) {
        offlineIndexMem = {};
        return offlineIndexMem;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) {
        offlineIndexMem = {};
        return offlineIndexMem;
      }

      const result: Record<string, OfflineDownloadEntry> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (isValidOfflineEntry(value)) {
          result[key] = value;
        }
      }
      offlineIndexMem = result;
      return result;
    } catch {
      return {};
    } finally {
      offlineIndexLoadPromise = null;
    }
  })();

  return offlineIndexLoadPromise;
}

async function writeOfflineIndex(index: Record<string, OfflineDownloadEntry>): Promise<void> {
  offlineIndexMem = index;
  await AsyncStorage.setItem(OFFLINE_DOWNLOADS_STORAGE_KEY, JSON.stringify(index));
}

async function pruneAndEvictCacheIndex(
  index: Record<string, CacheEntry>,
  maxBytes: number = MAX_CACHE_BYTES
): Promise<Record<string, CacheEntry>> {
  const validEntries: CacheEntry[] = [];

  for (const entry of Object.values(index)) {
    const file = new File(entry.localUri);
    if (file.exists) {
      validEntries.push(entry);
    }
  }

  let totalBytes = validEntries.reduce((sum, entry) => sum + entry.sizeBytes, 0);

  if (totalBytes > maxBytes) {
    // Evict least-recently-used entries first.
    validEntries.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    while (totalBytes > maxBytes && validEntries.length > 0) {
      const oldest = validEntries.shift();
      if (!oldest) break;
      safeDeleteFile(oldest.localUri);
      totalBytes -= oldest.sizeBytes;
    }
  }

  const nextIndex: Record<string, CacheEntry> = {};
  for (const entry of validEntries) {
    nextIndex[entry.trackId] = entry;
  }
  await writeCacheIndex(nextIndex);
  return nextIndex;
}

/**
 * Returns the cached local audio URI for `trackId` and bumps its LRU timestamp,
 * or `null` if not cached or evicted/missing.
 */
export async function getCachedAudioUri(trackId: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  return withCacheIndexLock(async () => {
    const index = await readCacheIndex();
    const entry = index[trackId];
    if (!entry) return null;

    const file = new File(entry.localUri);
    if (!file.exists) {
      delete index[trackId];
      await writeCacheIndex(index);
      return null;
    }

    entry.lastAccessedAt = Date.now();
    await writeCacheIndex(index).catch(() => {});
    return entry.localUri;
  });
}

/**
 * Downloads and caches a stream URL inside the 200 MB LRU audio cache.
 * Automatically evicts least-recently-used entries when exceeding `MAX_CACHE_BYTES`.
 */
export async function cacheAudioFromUrl(
  trackId: string,
  url: string,
  headers?: Record<string, string>,
  mimeType?: string
): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  const existingUri = await getCachedAudioUri(trackId);
  if (existingUri) {
    return existingUri;
  }

  const extension = inferAudioExtension(url, mimeType);
  const fileName = `${sanitizeFileKey(trackId)}${extension}`;
  const cacheDir = getCacheDirectory();
  const destination = new File(cacheDir, fileName);
  const tempFile = new File(
    cacheDir,
    `${fileName}.${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`
  );

  try {
    const downloaded = await File.downloadFileAsync(url, tempFile, {
      headers,
      idempotent: true,
    });

    const sizeBytes = getFileSize(downloaded);
    if (sizeBytes <= 0) {
      safeDeleteFile(downloaded);
      return null;
    }

    await downloaded.move(destination, { overwrite: true });

    const now = Date.now();
    const entry: CacheEntry = {
      trackId,
      localUri: destination.uri,
      fileName,
      sizeBytes,
      cachedAt: now,
      lastAccessedAt: now,
      mimeType: inferMimeTypeFromExtension(fileName, mimeType),
    };

    await withCacheIndexLock(async () => {
      const index = await readCacheIndex();
      index[trackId] = entry;
      await pruneAndEvictCacheIndex(index, MAX_CACHE_BYTES);
    });
    return destination.uri;
  } catch {
    safeDeleteFile(tempFile);
    return null;
  }
}

/**
 * Computes current 200 MB LRU cache usage stats after pruning missing files.
 */
export async function getCacheStats(): Promise<CacheStats> {
  if (Platform.OS === 'web') {
    return {
      totalBytes: 0,
      maxBytes: MAX_CACHE_BYTES,
      entryCount: 0,
      utilizationRatio: 0,
      entries: [],
    };
  }

  return withCacheIndexLock(async () => {
    const index = await readCacheIndex();
    const pruned = await pruneAndEvictCacheIndex(index, MAX_CACHE_BYTES);
    const entries = Object.values(pruned).sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
    const totalBytes = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);

    return {
      totalBytes,
      maxBytes: MAX_CACHE_BYTES,
      entryCount: entries.length,
      utilizationRatio: MAX_CACHE_BYTES > 0 ? Math.min(1, totalBytes / MAX_CACHE_BYTES) : 0,
      entries,
    };
  });
}

/**
 * Deletes every cached audio file and clears the LRU cache metadata index.
 */
export async function clearAudioCache(): Promise<void> {
  await withCacheIndexLock(async () => {
    if (Platform.OS !== 'web') {
      try {
        const dir = new Directory(Paths.cache, CACHE_DIR_NAME);
        if (dir.exists) {
          dir.delete();
        }
      } catch {
        // Fall back to deleting indexed entries individually.
        const index = await readCacheIndex();
        for (const entry of Object.values(index)) {
          safeDeleteFile(entry.localUri);
        }
      }
    }

    cacheIndexMem = {};
    cacheIndexLoadPromise = null;
    await AsyncStorage.removeItem(LRU_CACHE_STORAGE_KEY);
  });
}

/**
 * Permanently downloads a track into app document storage for offline playback.
 */
export async function downloadTrackOffline(
  track: Track,
  url: string,
  onProgress?: (progress: DownloadProgressInfo) => void,
  headers?: Record<string, string>,
  mimeType?: string
): Promise<OfflineDownloadEntry> {
  if (Platform.OS === 'web') {
    throw new Error('Offline track downloads are not supported on web.');
  }

  const extension = inferAudioExtension(url, mimeType);
  const fileName = `${sanitizeFileKey(track.id)}${extension}`;
  const offlineDir = getOfflineDirectory();
  const destination = new File(offlineDir, fileName);
  const tempFile = new File(
    offlineDir,
    `${fileName}.${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`
  );

  const task = File.createDownloadTask(url, tempFile, {
    headers,
    onProgress: onProgress
      ? ({ bytesWritten, totalBytes }) => {
          const progress =
            totalBytes > 0 ? Math.min(1, Math.max(0, bytesWritten / totalBytes)) : 0;
          onProgress({ bytesWritten, totalBytes, progress });
        }
      : undefined,
  });

  try {
    const file = await task.downloadAsync();
    if (!file) {
      safeDeleteFile(tempFile);
      throw new Error(`Offline download paused unexpectedly for track "${track.title}".`);
    }

    const sizeBytes = getFileSize(file);
    if (sizeBytes <= 0) {
      safeDeleteFile(file);
      throw new Error(`Offline download produced an empty file for track "${track.title}".`);
    }

    // Only replace an existing working offline file after the new download succeeds.
    await file.move(destination, { overwrite: true });

    const entry: OfflineDownloadEntry = {
      trackId: track.id,
      track: {
        ...track,
        isLocal: true,
        localUri: destination.uri,
      },
      localUri: destination.uri,
      fileName,
      sizeBytes,
      downloadedAt: Date.now(),
      mimeType: inferMimeTypeFromExtension(fileName, mimeType),
      sourceUrl: url,
    };

    await withOfflineIndexLock(async () => {
      const index = await readOfflineIndex();
      index[track.id] = entry;
      await writeOfflineIndex(index);
    });

    return entry;
  } catch (error) {
    safeDeleteFile(tempFile);
    throw error;
  } finally {
    task.release();
  }
}

/**
 * Returns the local offline URI for `trackId` if downloaded and still present on disk.
 */
export async function getOfflineUri(trackId: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  return withOfflineIndexLock(async () => {
    const index = await readOfflineIndex();
    const entry = index[trackId];
    if (!entry) return null;

    const file = new File(entry.localUri);
    if (!file.exists) {
      delete index[trackId];
      await writeOfflineIndex(index);
      return null;
    }

    return entry.localUri;
  });
}

/**
 * Deletes an offline download from disk and removes it from the persisted index.
 */
export async function deleteOfflineDownload(trackId: string): Promise<boolean> {
  return withOfflineIndexLock(async () => {
    const index = await readOfflineIndex();
    const entry = index[trackId];
    if (!entry) return false;

    if (Platform.OS !== 'web') {
      safeDeleteFile(entry.localUri);
    }

    delete index[trackId];
    await writeOfflineIndex(index);
    return true;
  });
}

/**
 * Lists all valid offline downloads sorted newest-first, pruning entries missing on disk.
 */
export async function listOfflineDownloads(): Promise<OfflineDownloadEntry[]> {
  return withOfflineIndexLock(async () => {
    const index = await readOfflineIndex();
    if (Platform.OS === 'web') {
      return Object.values(index).sort((a, b) => b.downloadedAt - a.downloadedAt);
    }

    let dirty = false;
    const entries: OfflineDownloadEntry[] = [];

    for (const [trackId, entry] of Object.entries(index)) {
      const file = new File(entry.localUri);
      if (file.exists) {
        entries.push(entry);
      } else {
        delete index[trackId];
        dirty = true;
      }
    }

    if (dirty) {
      await writeOfflineIndex(index);
    }

    entries.sort((a, b) => b.downloadedAt - a.downloadedAt);
    return entries;
  });
}

/**
 * Exports an offline downloaded track via Android SAF directory picker,
 * falling back gracefully to `expo-sharing` on iOS or when SAF writing is unavailable.
 */
export async function exportOfflineTrackToSaf(trackId: string): Promise<ExportTrackResult> {
  if (Platform.OS === 'web') {
    return {
      exported: false,
      method: 'unavailable',
      reason: 'Offline track export is not supported on web.',
    };
  }

  const entryResult = await withOfflineIndexLock<
    { ok: true; entry: OfflineDownloadEntry } | { ok: false; result: ExportTrackResult }
  >(async () => {
    const index = await readOfflineIndex();
    const entry = index[trackId];
    if (!entry) {
      return {
        ok: false,
        result: {
          exported: false,
          method: 'unavailable',
          reason: 'Track is not downloaded offline.',
        },
      };
    }

    const sourceFile = new File(entry.localUri);
    if (!sourceFile.exists) {
      delete index[trackId];
      await writeOfflineIndex(index);
      return {
        ok: false,
        result: {
          exported: false,
          method: 'unavailable',
          reason: 'Offline audio file is missing on disk.',
        },
      };
    }

    return { ok: true, entry };
  });

  if (!entryResult.ok) {
    return entryResult.result;
  }

  const { entry } = entryResult;
  const sourceFile = new File(entry.localUri);

  const extension = inferAudioExtension(entry.fileName, entry.mimeType);
  const mimeType = inferMimeTypeFromExtension(entry.fileName, entry.mimeType);
  const exportFileName = sanitizeExportFileName(entry.track.title, entry.track.artist, extension);

  if (Platform.OS === 'android') {
    try {
      const targetDirectory = await Directory.pickDirectoryAsync();
      const targetFile = targetDirectory.createFile(exportFileName, mimeType);
      const bytes = await sourceFile.bytes();
      await targetFile.write(bytes);

      return {
        exported: true,
        method: 'saf',
        destinationUri: targetFile.uri,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/cancel/i.test(message)) {
        return {
          exported: false,
          method: 'saf',
          reason: 'canceled',
        };
      }
      // Fall through to expo-sharing when SAF folder write fails.
    }
  }

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    return {
      exported: false,
      method: 'unavailable',
      reason: 'System share sheet is unavailable on this device.',
    };
  }

  await Sharing.shareAsync(entry.localUri, {
    mimeType,
    dialogTitle: `Export ${exportFileName}`,
  });

  return {
    exported: true,
    method: 'share',
    destinationUri: entry.localUri,
  };
}
