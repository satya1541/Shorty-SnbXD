import { songDao } from '@/db/dao';
import { hasLoginCookie, InnerTube } from '@/services/api/innertube';
import { SafeStorage } from '@/services/storage';
import type { Playlist, Track } from '@/types/music';

export const LAST_YTM_SYNC_KEY = '@shorty_last_ytm_sync_v1';

export interface YtmSyncProgress {
  step: string;
  completed: number;
  total: number;
}

export interface YtmSyncResult {
  likedCount: number;
  playlistCount: number;
  tracksSynced: number;
  errors: string[];
  syncedAt: number;
}

export type YtmProgressListener = (progress: YtmSyncProgress) => void;

const LIKED_PLAYLIST_PRIMARY_ID = 'VLLM';
const LIKED_PLAYLIST_FALLBACK_ID = 'LM';
const SPECIAL_PLAYLIST_IDS = new Set(['LM', 'SE']);

let syncInFlight = false;

function normalizePlaylistBrowseId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.startsWith('VL') ? trimmed : `VL${trimmed}`;
}

function stripVlPrefix(raw: string): string {
  return raw.trim().replace(/^VL/, '');
}

function normalizeTitle(raw: string): string {
  return raw.trim().toLowerCase();
}

function isSpecialPlaylist(idOrBrowseId: string): boolean {
  const core = stripVlPrefix(idOrBrowseId);
  return !core || SPECIAL_PLAYLIST_IDS.has(core);
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err.trim();
  }
  return fallback;
}

function dedupeValidTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of tracks) {
    const id = track?.id?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      ...track,
      id,
      youtubeId: track.youtubeId ?? id,
      source: track.source || 'youtube',
    });
  }
  return out;
}

function stripUserFlagsForPlaylistSync(track: Track): Track {
  // Preserve existing local/liked/library flags on conflict in songDao.upsertSong
  return {
    ...track,
    liked: undefined,
    disliked: undefined,
    inLibrary: undefined,
    likedAt: undefined,
  };
}

function dedupeRemotePlaylists(playlists: Playlist[]): Playlist[] {
  const seen = new Set<string>();
  const out: Playlist[] = [];
  for (const playlist of playlists) {
    const rawId = playlist.browseId || playlist.id;
    if (!rawId || isSpecialPlaylist(rawId)) continue;
    const coreId = stripVlPrefix(rawId);
    if (seen.has(coreId)) continue;
    seen.add(coreId);
    out.push({
      ...playlist,
      id: coreId,
      browseId: normalizePlaylistBrowseId(rawId),
    });
  }
  return out;
}

function findMatchingLocalPlaylist(
  remote: Playlist,
  localPlaylists: Playlist[]
): Playlist | undefined {
  const remoteCoreId = stripVlPrefix(remote.browseId || remote.id);
  const byBrowseId = localPlaylists.find((local) => {
    if (local.browseId && stripVlPrefix(local.browseId) === remoteCoreId) {
      return true;
    }
    return stripVlPrefix(local.id) === remoteCoreId && local.source === 'youtube';
  });
  if (byBrowseId) return byBrowseId;

  const remoteTitle = normalizeTitle(remote.name);
  if (!remoteTitle) return undefined;
  return localPlaylists.find(
    (local) => local.source === 'youtube' && normalizeTitle(local.name) === remoteTitle
  );
}

/**
 * Loads the last persisted YouTube Music sync summary from SafeStorage.
 */
export async function getLastYtmSyncSummary(): Promise<YtmSyncResult | null> {
  const stored = await SafeStorage.getJson<Partial<YtmSyncResult> | null>(
    LAST_YTM_SYNC_KEY,
    null
  );
  if (!stored || typeof stored.syncedAt !== 'number' || !Number.isFinite(stored.syncedAt)) {
    return null;
  }
  return {
    likedCount: typeof stored.likedCount === 'number' ? stored.likedCount : 0,
    playlistCount: typeof stored.playlistCount === 'number' ? stored.playlistCount : 0,
    tracksSynced: typeof stored.tracksSynced === 'number' ? stored.tracksSynced : 0,
    errors: Array.isArray(stored.errors)
      ? stored.errors.filter((e): e is string => typeof e === 'string')
      : [],
    syncedAt: stored.syncedAt,
  };
}

async function saveLastYtmSyncSummary(result: YtmSyncResult): Promise<void> {
  await SafeStorage.setJson(LAST_YTM_SYNC_KEY, result);
}

/**
 * Fetches YouTube Music Liked Music (`VLLM` with `LM` fallback), upserts all tracks
 * into SQLite via `songDao.upsertSongs`, and marks them `liked` + `inLibrary`
 * without removing or wiping offline/local tracks.
 */
export async function syncLikedSongs(
  onProgress?: YtmProgressListener
): Promise<{ likedCount: number; tracksSynced: number; errors: string[] }> {
  if (!hasLoginCookie()) {
    return {
      likedCount: 0,
      tracksSynced: 0,
      errors: ['Sign in to YouTube Music to sync liked songs.'],
    };
  }

  const errors: string[] = [];
  onProgress?.({ step: 'Fetching Liked Music...', completed: 0, total: 1 });

  let likedPlaylist: Playlist | null = null;
  try {
    likedPlaylist = await InnerTube.playlist(LIKED_PLAYLIST_PRIMARY_ID);
    if (!likedPlaylist || !Array.isArray(likedPlaylist.songs) || likedPlaylist.songs.length === 0) {
      const fallback = await InnerTube.playlist(LIKED_PLAYLIST_FALLBACK_ID);
      if (fallback && Array.isArray(fallback.songs) && fallback.songs.length > 0) {
        likedPlaylist = fallback;
      } else if (!likedPlaylist) {
        likedPlaylist = fallback;
      }
    }
  } catch (err) {
    errors.push(`Failed to fetch Liked Music: ${errorMessage(err, 'Unknown error')}`);
    return { likedCount: 0, tracksSynced: 0, errors };
  }

  if (!likedPlaylist) {
    errors.push('Could not load Liked Music from YouTube Music.');
    return { likedCount: 0, tracksSynced: 0, errors };
  }

  const uniqueTracks = dedupeValidTracks(likedPlaylist.songs ?? []);
  if (uniqueTracks.length === 0) {
    onProgress?.({ step: 'Liked Music is up to date', completed: 0, total: 0 });
    return { likedCount: 0, tracksSynced: 0, errors };
  }

  // Assign descending timestamps so local Liked Songs preserves YouTube Music's order
  const baseTimestamp = Date.now();
  const likedTracks: Track[] = uniqueTracks.map((track, index) => ({
    ...track,
    liked: true,
    disliked: false,
    inLibrary: true,
    likedAt: baseTimestamp - index * 1000,
  }));

  onProgress?.({
    step: `Saving ${likedTracks.length} liked songs...`,
    completed: 0,
    total: likedTracks.length,
  });

  try {
    await songDao.upsertSongs(likedTracks);
    onProgress?.({
      step: 'Liked Music synced',
      completed: likedTracks.length,
      total: likedTracks.length,
    });
    return {
      likedCount: likedTracks.length,
      tracksSynced: likedTracks.length,
      errors,
    };
  } catch (err) {
    errors.push(`Failed to save liked songs: ${errorMessage(err, 'Database error')}`);
    return { likedCount: 0, tracksSynced: 0, errors };
  }
}

/**
 * Fetches saved YouTube Music library playlists, matches/creates local playlists
 * idempotently (by `browseId` or `title` + `source === 'youtube'`), upserts their
 * tracks into SQLite, and attaches them via `songDao.addSongsToPlaylist`.
 */
export async function syncLibraryPlaylists(
  onProgress?: YtmProgressListener
): Promise<{ playlistCount: number; tracksSynced: number; errors: string[] }> {
  if (!hasLoginCookie()) {
    return {
      playlistCount: 0,
      tracksSynced: 0,
      errors: ['Sign in to YouTube Music to sync playlists.'],
    };
  }

  const errors: string[] = [];
  onProgress?.({ step: 'Fetching library playlists...', completed: 0, total: 1 });

  let remoteRaw: Playlist[] = [];
  try {
    remoteRaw = await InnerTube.libraryPlaylists();
  } catch (err) {
    errors.push(`Failed to fetch library playlists: ${errorMessage(err, 'Unknown error')}`);
    return { playlistCount: 0, tracksSynced: 0, errors };
  }

  const remotePlaylists = dedupeRemotePlaylists(remoteRaw);
  if (remotePlaylists.length === 0) {
    onProgress?.({ step: 'No YouTube Music playlists found', completed: 0, total: 0 });
    return { playlistCount: 0, tracksSynced: 0, errors };
  }

  let localPlaylists: Playlist[] = [];
  try {
    localPlaylists = [...(await songDao.getPlaylists())];
  } catch (err) {
    errors.push(`Failed to read local playlists: ${errorMessage(err, 'Database error')}`);
    return { playlistCount: 0, tracksSynced: 0, errors };
  }

  let playlistCount = 0;
  let tracksSynced = 0;
  const total = remotePlaylists.length;

  for (let i = 0; i < total; i += 1) {
    const remote = remotePlaylists[i];
    const browseId = normalizePlaylistBrowseId(remote.browseId || remote.id);
    onProgress?.({
      step: `Syncing playlist ${i + 1}/${total}: ${remote.name}`,
      completed: i,
      total,
    });

    try {
      let target = findMatchingLocalPlaylist(remote, localPlaylists);
      if (!target) {
        target = await songDao.createPlaylist({
          name: remote.name,
          description: remote.description ?? null,
          thumbnailUrl: remote.thumbnailUrl ?? null,
          author: remote.author ?? null,
          isLocal: false,
          source: 'youtube',
          browseId,
        });
        localPlaylists.push(target);
      }

      const fullPlaylist = await InnerTube.playlist(browseId);
      if (!fullPlaylist) {
        errors.push(`Could not load playlist "${remote.name}".`);
        continue;
      }

      const tracks = dedupeValidTracks(fullPlaylist.songs ?? []).map(
        stripUserFlagsForPlaylistSync
      );

      if (tracks.length > 0) {
        await songDao.upsertSongs(tracks);
        await songDao.addSongsToPlaylist(target.id, tracks);
        tracksSynced += tracks.length;
      }

      playlistCount += 1;
    } catch (err) {
      errors.push(
        `Playlist "${remote.name}" failed: ${errorMessage(err, 'Unknown error')}`
      );
    }
  }

  onProgress?.({
    step: `Synced ${playlistCount}/${total} playlists`,
    completed: total,
    total,
  });

  return { playlistCount, tracksSynced, errors };
}

/**
 * Refreshes a single synced YouTube Music playlist into an existing local playlist.
 */
export async function syncPlaylistNow(
  browseId: string,
  localPlaylistId: string,
  onProgress?: YtmProgressListener
): Promise<{ tracksSynced: number; errors: string[] }> {
  if (!hasLoginCookie()) {
    return {
      tracksSynced: 0,
      errors: ['Sign in to YouTube Music to refresh this playlist.'],
    };
  }

  const normalizedBrowseId = normalizePlaylistBrowseId(browseId);
  if (!normalizedBrowseId || !localPlaylistId.trim()) {
    return {
      tracksSynced: 0,
      errors: ['Invalid playlist identifiers.'],
    };
  }

  const localPlaylist = await songDao.getPlaylistById(localPlaylistId);
  if (!localPlaylist) {
    return {
      tracksSynced: 0,
      errors: ['Local playlist not found.'],
    };
  }

  onProgress?.({
    step: `Refreshing ${localPlaylist.name}...`,
    completed: 0,
    total: 1,
  });

  try {
    const remotePlaylist = await InnerTube.playlist(normalizedBrowseId);
    if (!remotePlaylist) {
      return {
        tracksSynced: 0,
        errors: [`Could not load playlist "${localPlaylist.name}" from YouTube Music.`],
      };
    }

    const tracks = dedupeValidTracks(remotePlaylist.songs ?? []).map(
      stripUserFlagsForPlaylistSync
    );

    if (tracks.length > 0) {
      await songDao.upsertSongs(tracks);
      await songDao.addSongsToPlaylist(localPlaylist.id, tracks);
    }

    onProgress?.({
      step: `Refreshed ${localPlaylist.name}`,
      completed: tracks.length,
      total: tracks.length,
    });

    return { tracksSynced: tracks.length, errors: [] };
  } catch (err) {
    return {
      tracksSynced: 0,
      errors: [`Failed to refresh "${localPlaylist.name}": ${errorMessage(err, 'Unknown error')}`],
    };
  }
}

/**
 * Runs a full direct YouTube Music sync (Liked Songs + Library Playlists),
 * persists the timestamp and summary to SafeStorage (`LAST_YTM_SYNC_KEY`),
 * and returns the aggregated `YtmSyncResult`.
 */
export async function performFullYtmSync(
  onProgress?: YtmProgressListener
): Promise<YtmSyncResult> {
  if (!hasLoginCookie()) {
    return {
      likedCount: 0,
      playlistCount: 0,
      tracksSynced: 0,
      errors: ['Sign in to YouTube Music to sync your library.'],
      syncedAt: Date.now(),
    };
  }

  if (syncInFlight) {
    const previous = await getLastYtmSyncSummary();
    return (
      previous ?? {
        likedCount: 0,
        playlistCount: 0,
        tracksSynced: 0,
        errors: ['A YouTube Music sync is already in progress.'],
        syncedAt: Date.now(),
      }
    );
  }

  syncInFlight = true;
  try {
    const likedResult = await syncLikedSongs((p) => {
      onProgress?.({
        step: `Likes: ${p.step}`,
        completed: p.completed,
        total: p.total,
      });
    });

    const playlistResult = await syncLibraryPlaylists((p) => {
      onProgress?.({
        step: `Playlists: ${p.step}`,
        completed: p.completed,
        total: p.total,
      });
    });

    const result: YtmSyncResult = {
      likedCount: likedResult.likedCount,
      playlistCount: playlistResult.playlistCount,
      tracksSynced: likedResult.tracksSynced + playlistResult.tracksSynced,
      errors: [...likedResult.errors, ...playlistResult.errors],
      syncedAt: Date.now(),
    };

    await saveLastYtmSyncSummary(result);
    onProgress?.({
      step:
        result.errors.length > 0
          ? `Sync finished with ${result.errors.length} warning${result.errors.length === 1 ? '' : 's'}`
          : 'YouTube Music sync complete',
      completed: 1,
      total: 1,
    });

    return result;
  } finally {
    syncInFlight = false;
  }
}

/**
 * Updates the persisted sync summary after a partial sync (likes only or playlists only).
 */
export async function recordPartialYtmSync(patch: {
  likedCount?: number;
  playlistCount?: number;
  tracksSynced?: number;
  errors?: string[];
}): Promise<YtmSyncResult> {
  const prev = await getLastYtmSyncSummary();
  const next: YtmSyncResult = {
    likedCount: patch.likedCount ?? prev?.likedCount ?? 0,
    playlistCount: patch.playlistCount ?? prev?.playlistCount ?? 0,
    tracksSynced: patch.tracksSynced ?? prev?.tracksSynced ?? 0,
    errors: patch.errors ?? [],
    syncedAt: Date.now(),
  };
  await saveLastYtmSyncSummary(next);
  return next;
}
