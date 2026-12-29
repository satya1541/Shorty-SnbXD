import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { getDisplayAppVersion } from '@/constants/version';
import { songDao, type SearchHistoryRow } from '@/db';
import { getInnerTubeAuth, setInnerTubeAuth } from '@/services/api';
import { saveYouTubeLoginContext } from '@/services/auth';
import {
  SECURE_KEYS,
  STORAGE_KEYS,
  SafeStorage,
  SecureVault,
  getAiConfig,
  getAudioLabSettings,
  getPlaybackSettings,
  getSavedAccounts,
  getScrobbleConfig,
  getSpeedDialPins,
  getYouTubeCookie,
  getYouTubePoToken,
  setAiConfig,
  setPlaybackSettings,
  setSavedAccounts,
  setScrobbleConfig,
  setSpeedDialPins,
  setYouTubeCookie,
  type SpeedDialPin,
} from '@/services/storage';
import type {
  AiConfig,
  AppearanceSettings,
  ArtistRef,
  AudioLabSettings,
  PlaybackSettings,
  Playlist,
  SavedAccount,
  ScrobbleConfig,
  ShazamMatch,
  Track,
} from '@/types/music';

export const BACKUP_FORMAT_ID = 'shorty-backup' as const;
export const BACKUP_FORMAT_VERSION = 1 as const;
export const BACKUP_FILE_EXTENSION = '.shorty-backup.json';

const APPEARANCE_STORAGE_KEY = '@shorty_appearance_v1';
const YOUTUBE_VISITOR_DATA_KEY = '@shorty_youtube_visitor_data_v1';
const YOUTUBE_DATA_SYNC_ID_KEY = '@shorty_youtube_data_sync_id_v1';
const ACTIVE_ACCOUNT_ID_KEY = '@shorty_active_account_id_v1';
const GUEST_MODE_KEY = '@shorty_guest_mode_v1';

export type BackupCategory = 'library' | 'settings' | 'account';

/**
 * Mirrors YumaPlayer's `ACCOUNT_PREF_KEYS` separation so credentials, cookies,
 * session keys, and API keys are strictly excluded whenever `account` is unchecked.
 */
export const ACCOUNT_SECRET_KEYS = [
  'innerTubeCookie',
  'youtubeCookie',
  'visitorData',
  'dataSyncId',
  'poToken',
  'poTokenGvs',
  'poTokenPlayer',
  'poTokenSourceUrl',
  'webClientPoTokenEnabled',
  'savedAccounts',
  'accountName',
  'accountEmail',
  'accountChannelHandle',
  'useLoginForBrowse',
  'lastFmApiKey',
  'lastFmSecret',
  'lastFmSessionKey',
  'lastFmUsername',
  'lastfmSession',
  'lastfmUsername',
  'lastfmProvider',
  'lastfmCustomEndpoint',
  'lastfmApiKeyOverride',
  'lastfmSecretOverride',
  'libreFmSessionKey',
  'libreFmUsername',
  'listenBrainzToken',
  'listenBrainzUsername',
  'listenbrainz_token',
  'scrobbleConfig',
  'aiApiKey',
  'aiConfig',
  'qobuzAppSecret',
  'qobuzAuthToken',
  'discordToken',
  'proxyUsername',
  'proxyPassword',
  'spotify_connected',
  'spotify_sp_dc',
  'spotify_sp_key',
  'spotify_access_token',
  'spotify_access_token_expires_at',
  SECURE_KEYS.youtubeCookie,
  SECURE_KEYS.poToken,
  SECURE_KEYS.lastFmApiKey,
  SECURE_KEYS.lastFmSecret,
  SECURE_KEYS.lastFmSessionKey,
  SECURE_KEYS.libreFmSessionKey,
  SECURE_KEYS.listenBrainzToken,
  SECURE_KEYS.aiApiKey,
  SECURE_KEYS.qobuzAppSecret,
  SECURE_KEYS.qobuzAuthToken,
  STORAGE_KEYS.savedAccounts,
  STORAGE_KEYS.scrobbleConfig,
  STORAGE_KEYS.aiConfig,
  YOUTUBE_VISITOR_DATA_KEY,
  YOUTUBE_DATA_SYNC_ID_KEY,
] as const;

const ACCOUNT_SECRET_KEY_SET = new Set<string>(ACCOUNT_SECRET_KEYS);

export interface BackupPlaylistEntry {
  playlist: Playlist;
  songIds: string[];
}

export interface BackupLibraryData {
  songs: Track[];
  playlists: BackupPlaylistEntry[];
  blockedArtistIds: string[];
  blockedArtists?: ArtistRef[];
  searchHistory: SearchHistoryRow[];
  /** Deprecated legacy field retained as optional so older backups still validate & restore. */
  shazamHistory?: ShazamMatch[];
}

export interface BackupSettingsData {
  appearance?: AppearanceSettings;
  playback?: PlaybackSettings;
  audioLab?: Omit<AudioLabSettings, 'qobuzAuthToken' | 'qobuzAppSecret'>;
  speedDialPins?: SpeedDialPin[];
}

export interface BackupAccountData {
  savedAccounts?: SavedAccount[];
  activeAccountId?: string | null;
  youtubeCookie?: string;
  visitorData?: string | null;
  dataSyncId?: string | null;
  poToken?: string | null;
  scrobbleConfig?: ScrobbleConfig;
  aiConfig?: AiConfig;
  qobuzAppSecret?: string;
  qobuzAuthToken?: string;
}

export interface ShortyBackupPayload {
  format: typeof BACKUP_FORMAT_ID;
  version: typeof BACKUP_FORMAT_VERSION;
  createdAt: number;
  appVersion: string;
  categories: BackupCategory[];
  library?: BackupLibraryData;
  settings?: BackupSettingsData;
  account?: BackupAccountData;
}

export interface BackupSummary {
  songCount: number;
  playlistCount: number;
  blockedArtistCount: number;
  searchHistoryCount: number;
  shazamHistoryCount: number;
  hasAppearance: boolean;
  hasPlayback: boolean;
  hasAudioLab: boolean;
  speedDialPinCount: number;
  accountCount: number;
  hasYouTubeCookie: boolean;
  hasScrobbleConfig: boolean;
  hasAiConfig: boolean;
  hasQobuzToken: boolean;
}

export interface BackupValidationResult {
  valid: boolean;
  availableCategories: BackupCategory[];
  summary: BackupSummary;
  error?: string;
  payload?: ShortyBackupPayload;
}

export interface ExportBackupResult {
  exported: boolean;
  fileName?: string;
  reason?: string;
}

export interface RestoreBackupResult {
  restoredSongs: number;
  restoredPlaylists: number;
  restoredSettings: boolean;
  restoredAccount: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function emptySummary(): BackupSummary {
  return {
    songCount: 0,
    playlistCount: 0,
    blockedArtistCount: 0,
    searchHistoryCount: 0,
    shazamHistoryCount: 0,
    hasAppearance: false,
    hasPlayback: false,
    hasAudioLab: false,
    speedDialPinCount: 0,
    accountCount: 0,
    hasYouTubeCookie: false,
    hasScrobbleConfig: false,
    hasAiConfig: false,
    hasQobuzToken: false,
  };
}

function getAppVersion(): string {
  return getDisplayAppVersion();
}

function formatTimestampForFileName(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function stripSecretKeys<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!ACCOUNT_SECRET_KEY_SET.has(key)) {
      cleaned[key] = value;
    }
  }
  return cleaned as Partial<T>;
}

function isValidTrack(value: unknown): value is Track {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.title === 'string'
  );
}

function isValidPlaylistEntry(value: unknown): value is BackupPlaylistEntry {
  return (
    isRecord(value) &&
    isRecord(value.playlist) &&
    typeof value.playlist.id === 'string' &&
    value.playlist.id.length > 0 &&
    typeof value.playlist.name === 'string' &&
    Array.isArray(value.songIds)
  );
}

function isValidSearchHistoryRow(value: unknown): value is SearchHistoryRow {
  return (
    isRecord(value) &&
    typeof value.query === 'string' &&
    value.query.trim().length > 0 &&
    typeof value.timestamp === 'number' &&
    Number.isFinite(value.timestamp)
  );
}

function isValidShazamMatch(value: unknown): value is ShazamMatch {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.title === 'string' &&
    typeof value.artist === 'string'
  );
}

function isValidSpeedDialPin(value: unknown): value is SpeedDialPin {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    (value.type === 'song' ||
      value.type === 'album' ||
      value.type === 'artist' ||
      value.type === 'playlist')
  );
}

function isValidSavedAccount(value: unknown): value is SavedAccount {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string'
  );
}

function normalizeCategories(categories: BackupCategory[]): BackupCategory[] {
  const unique = new Set<BackupCategory>();
  for (const cat of categories) {
    if (cat === 'library' || cat === 'settings' || cat === 'account') {
      unique.add(cat);
    }
  }
  return Array.from(unique);
}

/**
 * Validates a raw JSON string as a portable Shorty backup file and computes
 * detected categories and item counts for the confirmation prompt.
 */
export function validateBackupJson(rawText: string): BackupValidationResult {
  const trimmed = stripBom(rawText).trim();
  if (!trimmed) {
    return {
      valid: false,
      availableCategories: [],
      summary: emptySummary(),
      error: 'The selected backup file is empty.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      valid: false,
      availableCategories: [],
      summary: emptySummary(),
      error: 'The selected file is not valid JSON.',
    };
  }

  if (!isRecord(parsed)) {
    return {
      valid: false,
      availableCategories: [],
      summary: emptySummary(),
      error: 'Invalid backup structure.',
    };
  }

  if (parsed.format !== BACKUP_FORMAT_ID) {
    return {
      valid: false,
      availableCategories: [],
      summary: emptySummary(),
      error: 'Unrecognized backup format. Expected a Shorty backup file.',
    };
  }

  if (parsed.version !== BACKUP_FORMAT_VERSION) {
    return {
      valid: false,
      availableCategories: [],
      summary: emptySummary(),
      error: `Unsupported backup version (${String(parsed.version)}). Expected v${BACKUP_FORMAT_VERSION}.`,
    };
  }

  const summary = emptySummary();
  const availableCategories: BackupCategory[] = [];
  let library: BackupLibraryData | undefined;
  let settings: BackupSettingsData | undefined;
  let account: BackupAccountData | undefined;

  if (isRecord(parsed.library)) {
    const songs = Array.isArray(parsed.library.songs)
      ? parsed.library.songs.filter(isValidTrack)
      : [];
    const playlists = Array.isArray(parsed.library.playlists)
      ? parsed.library.playlists.filter(isValidPlaylistEntry).map((entry) => ({
          playlist: entry.playlist,
          songIds: entry.songIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
        }))
      : [];
    const blockedArtistIds = Array.isArray(parsed.library.blockedArtistIds)
      ? parsed.library.blockedArtistIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        )
      : [];
    const blockedArtists = Array.isArray(parsed.library.blockedArtists)
      ? parsed.library.blockedArtists.filter(
          (artist): artist is ArtistRef =>
            isRecord(artist) &&
            typeof artist.id === 'string' &&
            artist.id.length > 0 &&
            typeof artist.name === 'string'
        )
      : undefined;
    const searchHistory = Array.isArray(parsed.library.searchHistory)
      ? parsed.library.searchHistory.filter(isValidSearchHistoryRow)
      : [];
    const shazamHistory = Array.isArray(parsed.library.shazamHistory)
      ? parsed.library.shazamHistory.filter(isValidShazamMatch)
      : [];

    library = {
      songs,
      playlists,
      blockedArtistIds,
      ...(blockedArtists ? { blockedArtists } : {}),
      searchHistory,
      shazamHistory,
    };

    summary.songCount = songs.length;
    summary.playlistCount = playlists.length;
    summary.blockedArtistCount = blockedArtistIds.length;
    summary.searchHistoryCount = searchHistory.length;
    summary.shazamHistoryCount = shazamHistory.length;
    availableCategories.push('library');
  }

  if (isRecord(parsed.settings)) {
    const appearance = isRecord(parsed.settings.appearance)
      ? (parsed.settings.appearance as unknown as AppearanceSettings)
      : undefined;
    const playback = isRecord(parsed.settings.playback)
      ? (parsed.settings.playback as unknown as PlaybackSettings)
      : undefined;
    const audioLab = isRecord(parsed.settings.audioLab)
      ? (stripSecretKeys(parsed.settings.audioLab) as Omit<
          AudioLabSettings,
          'qobuzAuthToken' | 'qobuzAppSecret'
        >)
      : undefined;
    const speedDialPins = Array.isArray(parsed.settings.speedDialPins)
      ? parsed.settings.speedDialPins.filter(isValidSpeedDialPin)
      : undefined;

    if (appearance || playback || audioLab || speedDialPins) {
      settings = {
        ...(appearance ? { appearance } : {}),
        ...(playback ? { playback } : {}),
        ...(audioLab ? { audioLab } : {}),
        ...(speedDialPins ? { speedDialPins } : {}),
      };
      summary.hasAppearance = Boolean(appearance);
      summary.hasPlayback = Boolean(playback);
      summary.hasAudioLab = Boolean(audioLab);
      summary.speedDialPinCount = speedDialPins?.length ?? 0;
      availableCategories.push('settings');
    }
  }

  if (isRecord(parsed.account)) {
    const savedAccounts = Array.isArray(parsed.account.savedAccounts)
      ? parsed.account.savedAccounts.filter(isValidSavedAccount)
      : undefined;
    const activeAccountId =
      typeof parsed.account.activeAccountId === 'string' ||
      parsed.account.activeAccountId === null
        ? parsed.account.activeAccountId
        : undefined;
    const youtubeCookie =
      typeof parsed.account.youtubeCookie === 'string' ? parsed.account.youtubeCookie : undefined;
    const visitorData =
      typeof parsed.account.visitorData === 'string' || parsed.account.visitorData === null
        ? parsed.account.visitorData
        : undefined;
    const dataSyncId =
      typeof parsed.account.dataSyncId === 'string' || parsed.account.dataSyncId === null
        ? parsed.account.dataSyncId
        : undefined;
    const poToken =
      typeof parsed.account.poToken === 'string' || parsed.account.poToken === null
        ? parsed.account.poToken
        : undefined;
    const scrobbleConfig = isRecord(parsed.account.scrobbleConfig)
      ? (parsed.account.scrobbleConfig as unknown as ScrobbleConfig)
      : undefined;
    const aiConfig = isRecord(parsed.account.aiConfig)
      ? (parsed.account.aiConfig as unknown as AiConfig)
      : undefined;
    const qobuzAppSecret =
      typeof parsed.account.qobuzAppSecret === 'string'
        ? parsed.account.qobuzAppSecret
        : undefined;
    const qobuzAuthToken =
      typeof parsed.account.qobuzAuthToken === 'string'
        ? parsed.account.qobuzAuthToken
        : undefined;

    account = {
      ...(savedAccounts ? { savedAccounts } : {}),
      ...(activeAccountId !== undefined ? { activeAccountId } : {}),
      ...(youtubeCookie !== undefined ? { youtubeCookie } : {}),
      ...(visitorData !== undefined ? { visitorData } : {}),
      ...(dataSyncId !== undefined ? { dataSyncId } : {}),
      ...(poToken !== undefined ? { poToken } : {}),
      ...(scrobbleConfig ? { scrobbleConfig } : {}),
      ...(aiConfig ? { aiConfig } : {}),
      ...(qobuzAppSecret !== undefined ? { qobuzAppSecret } : {}),
      ...(qobuzAuthToken !== undefined ? { qobuzAuthToken } : {}),
    };

    summary.accountCount = savedAccounts?.length ?? 0;
    summary.hasYouTubeCookie = Boolean(youtubeCookie && youtubeCookie.trim().length > 0);
    summary.hasScrobbleConfig = Boolean(scrobbleConfig);
    summary.hasAiConfig = Boolean(aiConfig);
    summary.hasQobuzToken = Boolean(qobuzAuthToken && qobuzAuthToken.trim().length > 0);
    availableCategories.push('account');
  }

  if (availableCategories.length === 0) {
    return {
      valid: false,
      availableCategories: [],
      summary,
      error: 'The backup file does not contain any restorable categories.',
    };
  }

  const createdAt =
    typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)
      ? parsed.createdAt
      : Date.now();
  const appVersion =
    typeof parsed.appVersion === 'string' && parsed.appVersion.trim().length > 0
      ? parsed.appVersion.trim()
      : '1.0.0';

  const payload: ShortyBackupPayload = {
    format: BACKUP_FORMAT_ID,
    version: BACKUP_FORMAT_VERSION,
    createdAt,
    appVersion,
    categories: availableCategories,
    ...(library ? { library } : {}),
    ...(settings ? { settings } : {}),
    ...(account ? { account } : {}),
  };

  return {
    valid: true,
    availableCategories,
    summary,
    payload,
  };
}

/**
 * Builds a portable backup payload containing only the requested categories.
 * Secrets/tokens/cookies are strictly excluded when `'account'` is omitted.
 */
export async function createBackupPayload(
  categories: BackupCategory[]
): Promise<ShortyBackupPayload> {
  const selected = normalizeCategories(categories);
  const createdAt = Date.now();

  const payload: ShortyBackupPayload = {
    format: BACKUP_FORMAT_ID,
    version: BACKUP_FORMAT_VERSION,
    createdAt,
    appVersion: getAppVersion(),
    categories: selected,
  };

  if (selected.includes('library')) {
    const [songs, playlists, blockedArtistIds, blockedArtists, searchHistory] =
      await Promise.all([
        songDao.allSongs(),
        songDao.getPlaylists(),
        songDao.getBlockedArtistIds(),
        songDao.getBlockedArtists(),
        songDao.getSearchHistory(500),
      ]);

    const playlistEntries: BackupPlaylistEntry[] = [];
    for (const playlist of playlists) {
      const full = await songDao.getPlaylistWithSongs(playlist.id);
      const songIds = (full?.songs ?? []).map((song) => song.id);
      playlistEntries.push({
        playlist: {
          ...playlist,
          songCount: songIds.length,
        },
        songIds,
      });
    }

    payload.library = {
      songs,
      playlists: playlistEntries,
      blockedArtistIds,
      blockedArtists,
      searchHistory,
    };
  }

  if (selected.includes('settings')) {
    const [rawAppearance, playback, fullAudioLab, speedDialPins] = await Promise.all([
      SafeStorage.getJson<AppearanceSettings | null>(APPEARANCE_STORAGE_KEY, null),
      getPlaybackSettings(),
      getAudioLabSettings(),
      getSpeedDialPins(),
    ]);

    // Strictly separate account secrets (e.g. qobuzAuthToken, qobuzAppSecret) from non-secret settings.
    const audioLab = stripSecretKeys(
      fullAudioLab as unknown as Record<string, unknown>
    ) as Omit<AudioLabSettings, 'qobuzAuthToken' | 'qobuzAppSecret'>;

    payload.settings = {
      ...(rawAppearance ? { appearance: rawAppearance } : {}),
      playback,
      audioLab,
      speedDialPins,
    };
  }

  if (selected.includes('account')) {
    const [
      savedAccounts,
      storedActiveAccountId,
      youtubeCookie,
      poToken,
      storedVisitorData,
      storedDataSyncId,
      scrobbleConfig,
      aiConfig,
      qobuzAppSecret,
      qobuzAuthToken,
    ] = await Promise.all([
      getSavedAccounts(),
      SafeStorage.getItem(ACTIVE_ACCOUNT_ID_KEY),
      getYouTubeCookie(),
      getYouTubePoToken(),
      SafeStorage.getItem(YOUTUBE_VISITOR_DATA_KEY),
      SafeStorage.getItem(YOUTUBE_DATA_SYNC_ID_KEY),
      getScrobbleConfig(),
      getAiConfig(),
      SecureVault.getItem(SECURE_KEYS.qobuzAppSecret),
      SecureVault.getItem(SECURE_KEYS.qobuzAuthToken),
    ]);
    const innerTubeAuth = getInnerTubeAuth();

    payload.account = {
      savedAccounts,
      activeAccountId: storedActiveAccountId ?? null,
      youtubeCookie,
      visitorData: innerTubeAuth.visitorData ?? storedVisitorData ?? null,
      dataSyncId: innerTubeAuth.dataSyncId ?? storedDataSyncId ?? null,
      poToken: poToken || null,
      scrobbleConfig,
      aiConfig,
      qobuzAppSecret: qobuzAppSecret ?? '',
      qobuzAuthToken: qobuzAuthToken ?? '',
    };
  }

  return payload;
}

/**
 * Exports a portable `.shorty-backup.json` file to cache and opens the share sheet
 * (with automatic browser download fallback on Web).
 */
export async function exportBackupToFile(
  categories: BackupCategory[]
): Promise<ExportBackupResult> {
  const selected = normalizeCategories(categories);
  if (selected.length === 0) {
    return {
      exported: false,
      reason: 'Select at least one category to export.',
    };
  }

  const payload = await createBackupPayload(selected);
  const fileName = `shorty-backup-${formatTimestampForFileName(payload.createdAt)}${BACKUP_FILE_EXTENSION}`;
  const json = JSON.stringify(payload, null, 2);

  if (Platform.OS === 'web') {
    if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([json], { type: 'application/json' });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = fileName;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      return { exported: true, fileName };
    }
    return {
      exported: false,
      fileName,
      reason: 'Browser download is unavailable in this environment.',
    };
  }

  const file = new File(Paths.cache, fileName);
  if (file.exists) {
    file.delete();
  }
  file.create({ overwrite: true });
  await file.write(json);

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    return {
      exported: false,
      fileName,
      reason: 'System share sheet is unavailable on this device.',
    };
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    dialogTitle: 'Export Shorty Backup',
    UTI: 'public.json',
  });

  return {
    exported: true,
    fileName,
  };
}

/**
 * Prompts the user to pick a `.shorty-backup.json` file and validates its contents.
 * Returns `null` if the user cancels the picker.
 */
export async function pickAndValidateBackup(): Promise<BackupValidationResult | null> {
  const result = await getDocumentAsync({
    type: ['application/json', 'text/plain', 'application/octet-stream', '*/*'],
    copyToCacheDirectory: true,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  let rawText = '';
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    rawText = await response.text();
  } else {
    const file = new File(asset.uri);
    rawText = await file.text();
  }

  return validateBackupJson(rawText);
}

/**
 * Performs non-destructive upsert restoration of the selected backup categories
 * into SQLite (`songDao`), `SafeStorage`, and `SecureVault`.
 * When `'account'` is omitted, credentials and secret vault keys are never modified.
 */
export async function restoreBackup(
  payload: ShortyBackupPayload,
  categories: BackupCategory[]
): Promise<RestoreBackupResult> {
  const selected = normalizeCategories(categories);
  let restoredSongs = 0;
  let restoredPlaylists = 0;
  let restoredSettings = false;
  let restoredAccount = false;

  if (selected.includes('library') && payload.library) {
    const {
      songs = [],
      playlists = [],
      blockedArtistIds = [],
      blockedArtists = [],
      searchHistory = [],
    } = payload.library;

    const validSongs = songs.filter(isValidTrack);
    if (validSongs.length > 0) {
      await songDao.upsertSongs(validSongs);
      restoredSongs = validSongs.length;
    }

    const songMap = new Map<string, Track>();
    for (const song of validSongs) {
      songMap.set(song.id, song);
    }

    for (const entry of playlists) {
      if (!isValidPlaylistEntry(entry)) continue;
      const { playlist, songIds } = entry;
      const existing = await songDao.getPlaylistById(playlist.id);
      if (!existing) {
        await songDao.createPlaylist({
          id: playlist.id,
          name: playlist.name,
          description: playlist.description ?? null,
          thumbnailUrl: playlist.thumbnailUrl ?? null,
          author: playlist.author ?? null,
          isLocal: playlist.isLocal !== false,
          source: playlist.source ?? 'custom',
          browseId: playlist.browseId ?? null,
        });
      } else if (playlist.name.trim() && existing.name !== playlist.name.trim()) {
        await songDao.renamePlaylist(playlist.id, playlist.name);
      }

      if (songIds.length > 0) {
        const missingIds = songIds.filter((id) => !songMap.has(id));
        if (missingIds.length > 0) {
          const fromDb = await songDao.getSongsByIds(missingIds);
          for (const track of fromDb) {
            songMap.set(track.id, track);
          }
        }
        const resolvedSongs = songIds
          .map((id) => songMap.get(id))
          .filter((track): track is Track => track !== undefined);
        if (resolvedSongs.length > 0) {
          await songDao.addSongsToPlaylist(playlist.id, resolvedSongs);
        }
      }

      restoredPlaylists += 1;
    }

    const artistLookup = new Map<string, ArtistRef>();
    for (const artist of blockedArtists) {
      if (artist.id) {
        artistLookup.set(artist.id, artist);
      }
    }

    for (const artistId of blockedArtistIds) {
      if (!artistId) continue;
      const fromBackup = artistLookup.get(artistId);
      const fromDb = fromBackup ? null : await songDao.getArtistById(artistId);
      const fallbackName = artistId.startsWith('name:') ? artistId.slice(5) : artistId;
      await songDao.blockArtist(
        fromBackup ?? fromDb ?? { id: artistId, name: fallbackName || artistId }
      );
    }

    for (const row of searchHistory) {
      if (!isValidSearchHistoryRow(row)) continue;
      await songDao.addSearchQuery(row.query, row.timestamp);
    }
    // Legacy `shazamHistory` entries from older backups are intentionally ignored on restore.
  }

  if (selected.includes('settings') && payload.settings) {
    const { appearance, playback, audioLab, speedDialPins } = payload.settings;

    if (appearance && isRecord(appearance)) {
      const currentAppearance = await SafeStorage.getJson<Partial<AppearanceSettings>>(
        APPEARANCE_STORAGE_KEY,
        {}
      );
      await SafeStorage.setJson(APPEARANCE_STORAGE_KEY, {
        ...currentAppearance,
        ...appearance,
      });
      restoredSettings = true;
    }

    if (playback && isRecord(playback)) {
      const currentPlayback = await getPlaybackSettings();
      await setPlaybackSettings({
        ...currentPlayback,
        ...playback,
      });
      restoredSettings = true;
    }

    if (audioLab && isRecord(audioLab)) {
      // Strictly strip any secret keys so SecureVault tokens remain untouched.
      const sanitizedAudioLab = stripSecretKeys(audioLab as unknown as Record<string, unknown>);
      const existingPublicAudioLab = await SafeStorage.getJson<Partial<AudioLabSettings>>(
        STORAGE_KEYS.audioLabSettings,
        {}
      );
      await SafeStorage.setJson(STORAGE_KEYS.audioLabSettings, {
        ...existingPublicAudioLab,
        ...sanitizedAudioLab,
        qobuzAuthToken: '',
        qobuzAppSecret: '',
      });
      restoredSettings = true;
    }

    if (Array.isArray(speedDialPins)) {
      const existingPins = await getSpeedDialPins();
      const mergedPins = new Map<string, SpeedDialPin>();
      for (const pin of existingPins) {
        mergedPins.set(`${pin.type}:${pin.id}`, pin);
      }
      for (const pin of speedDialPins) {
        if (!isValidSpeedDialPin(pin)) continue;
        mergedPins.set(`${pin.type}:${pin.id}`, pin);
      }
      await setSpeedDialPins(Array.from(mergedPins.values()));
      restoredSettings = true;
    }
  }

  if (selected.includes('account') && payload.account) {
    const {
      savedAccounts,
      activeAccountId,
      youtubeCookie,
      visitorData,
      dataSyncId,
      poToken,
      scrobbleConfig,
      aiConfig,
      qobuzAppSecret,
      qobuzAuthToken,
    } = payload.account;

    if (Array.isArray(savedAccounts) && savedAccounts.length > 0) {
      const existingAccounts = await getSavedAccounts();
      const accountMap = new Map<string, SavedAccount>();
      for (const acc of existingAccounts) {
        accountMap.set(acc.id, acc);
      }
      for (const acc of savedAccounts) {
        if (!isValidSavedAccount(acc)) continue;
        accountMap.set(acc.id, acc);
      }
      await setSavedAccounts(Array.from(accountMap.values()));
      restoredAccount = true;
    }

    const resolvedActiveAccountId =
      typeof activeAccountId === 'string' && activeAccountId.trim().length > 0
        ? activeAccountId.trim()
        : Array.isArray(savedAccounts)
          ? savedAccounts.find(
              (acc) =>
                isValidSavedAccount(acc) &&
                typeof acc.innerTubeCookie === 'string' &&
                acc.innerTubeCookie.trim().length > 0
            )?.id ?? null
          : null;

    if (resolvedActiveAccountId) {
      await SafeStorage.setItem(ACTIVE_ACCOUNT_ID_KEY, resolvedActiveAccountId);
      await SafeStorage.setItem(GUEST_MODE_KEY, 'false');
      restoredAccount = true;
    } else if (typeof youtubeCookie === 'string' && youtubeCookie.trim().length > 0) {
      await SafeStorage.setItem(GUEST_MODE_KEY, 'false');
    }

    if (typeof youtubeCookie === 'string' && youtubeCookie.trim().length > 0) {
      await setYouTubeCookie(youtubeCookie);
      restoredAccount = true;
    }

    if (
      visitorData !== undefined ||
      dataSyncId !== undefined ||
      (typeof poToken === 'string' && poToken.trim().length > 0)
    ) {
      await saveYouTubeLoginContext({
        ...(visitorData !== undefined ? { visitorData } : {}),
        ...(dataSyncId !== undefined ? { dataSyncId } : {}),
        ...(typeof poToken === 'string' && poToken.trim().length > 0 ? { poToken } : {}),
      });
      restoredAccount = true;
    }

    if (typeof youtubeCookie === 'string' && youtubeCookie.trim().length > 0) {
      setInnerTubeAuth({ cookie: youtubeCookie });
      restoredAccount = true;
    }

    if (scrobbleConfig && isRecord(scrobbleConfig)) {
      const currentScrobble = await getScrobbleConfig();
      await setScrobbleConfig({
        ...currentScrobble,
        ...scrobbleConfig,
      });
      restoredAccount = true;
    }

    if (aiConfig && isRecord(aiConfig)) {
      const currentAi = await getAiConfig();
      await setAiConfig({
        ...currentAi,
        ...aiConfig,
      });
      restoredAccount = true;
    }

    if (typeof qobuzAppSecret === 'string' && qobuzAppSecret.trim().length > 0) {
      await SecureVault.setItem(SECURE_KEYS.qobuzAppSecret, qobuzAppSecret);
      restoredAccount = true;
    }

    if (typeof qobuzAuthToken === 'string' && qobuzAuthToken.trim().length > 0) {
      await SecureVault.setItem(SECURE_KEYS.qobuzAuthToken, qobuzAuthToken);
      restoredAccount = true;
    }
  }

  return {
    restoredSongs,
    restoredPlaylists,
    restoredSettings,
    restoredAccount,
  };
}
