import type {
  Artist,
  BrowseEndpoint,
  NextResult,
  RelatedPage,
  RepeatMode,
  Track,
  WatchEndpoint,
} from '@/types/music';

/**
 * Result returned by Queue.getInitialStatus().
 */
export interface QueueStatus {
  title: string | null;
  items: Track[];
  mediaItemIndex: number;
  positionMs?: number;
  originRoute?: string | null;
}

/**
 * Content filter policy applied whenever queues load or expand.
 * Mirrors YumaPlayer's HideExplicit / HideVideo / BlockedArtists / AI filter.
 */
export interface QueueFilterPolicy {
  hideExplicit?: boolean;
  hideVideo?: boolean;
  blockedArtistIds?: Set<string>;
  blockedArtistNames?: Set<string>;
  aiFilter?: (track: Track) => boolean;
}

/**
 * Base Queue interface matching YumaPlayer's `Queue.kt`.
 */
export interface Queue {
  readonly preloadItem: Track | null;
  readonly isContextQueue: boolean;
  readonly isAutomaticStream: boolean;
  readonly isNextPageAutomatic: boolean;
  readonly isFullyLoaded?: boolean;
  readonly isLoadFailed?: boolean;
  readonly isContextLoading?: boolean;
  readonly hasPendingContextItems?: boolean;

  getInitialStatus(): Promise<QueueStatus>;
  hasNextPage(): boolean;
  nextPage(): Promise<Track[]>;
  shouldExpandToFullQueueWhenAutoLoadMoreDisabled?(): boolean;
}

/**
 * Injectable API dependencies so queue & recommendation engines decouple from
 * `src/services/api` and remain cleanly testable.
 */
export interface QueueApiDeps {
  fetchNext?: (
    endpoint: WatchEndpoint,
    continuation?: string,
    followAutomixPreview?: boolean
  ) => Promise<NextResult | null>;
  fetchRelated?: (endpoint: BrowseEndpoint) => Promise<RelatedPage | null>;
  fetchArtist?: (browseId: string) => Promise<Artist | null>;
  searchFallback?: (query: string) => Promise<Track[]>;
  fetchSaavnReco?: (songId: string) => Promise<Track[]>;
  createSaavnStation?: (songId: string) => Promise<string | null>;
  fetchSaavnStationSongs?: (stationId: string, count?: number) => Promise<Track[]>;
}

/**
 * Observable snapshot emitted by QueueManager.
 */
export interface QueueManagerState {
  items: Track[];
  currentIndex: number;
  playOrder: number[];
  title: string | null;
  originRoute: string | null;
  shuffle: boolean;
  repeatMode: RepeatMode;
  autoLoadMore: boolean;
  skipDisliked: boolean;
  permanentShuffle: boolean;
  isInitializing: boolean;
  isLoadingMore: boolean;
  isInfiniteQueueLoading: boolean;
  hasNextPage: boolean;
  isContextQueue: boolean;
  isAutomaticStream: boolean;
  autoAddedIds: string[];
  positionMs: number;
  currentTrack: Track | null;
}

export function normalizeArtistName(name: string): string {
  return name.trim().toLowerCase();
}

export function hasBlockedArtist(
  track: Track,
  blockedArtistIds?: Set<string>,
  blockedArtistNames?: Set<string>
): boolean {
  const hasIds = blockedArtistIds && blockedArtistIds.size > 0;
  const hasNames = blockedArtistNames && blockedArtistNames.size > 0;
  if (!hasIds && !hasNames) return false;

  if (Array.isArray(track.artists) && track.artists.length > 0) {
    for (const artist of track.artists) {
      if (hasIds && artist.id && blockedArtistIds.has(artist.id)) {
        return true;
      }
      if (hasNames) {
        const norm = normalizeArtistName(artist.name);
        if (norm && blockedArtistNames.has(norm)) return true;
      }
    }
  }

  if (hasNames && track.artist) {
    const fallback = normalizeArtistName(track.artist);
    if (fallback && blockedArtistNames.has(fallback)) return true;
  }

  return false;
}

export function filterTracksByPolicy(
  tracks: Track[],
  policy?: QueueFilterPolicy
): Track[] {
  if (!policy || tracks.length === 0) return tracks;

  return tracks.filter((track) => {
    if (policy.hideExplicit && track.explicit) return false;
    if (policy.hideVideo && track.isMusicVideo) return false;
    if (
      hasBlockedArtist(track, policy.blockedArtistIds, policy.blockedArtistNames)
    ) {
      return false;
    }
    if (policy.aiFilter && policy.aiFilter(track)) return false;
    return true;
  });
}

export function filterQueueStatus(
  status: QueueStatus,
  policy?: QueueFilterPolicy
): QueueStatus {
  if (!policy || status.items.length === 0) return status;

  const safeCurrentIndex = Math.max(
    0,
    Math.min(status.mediaItemIndex, status.items.length - 1)
  );
  let filteredIndex = 0;
  const filteredItems: Track[] = [];

  for (let i = 0; i < status.items.length; i += 1) {
    const item = status.items[i];
    const keep =
      !(policy.hideExplicit && item.explicit) &&
      !(policy.hideVideo && item.isMusicVideo) &&
      !hasBlockedArtist(item, policy.blockedArtistIds, policy.blockedArtistNames) &&
      !(policy.aiFilter && policy.aiFilter(item));

    if (keep) {
      if (i < safeCurrentIndex) {
        filteredIndex += 1;
      }
      filteredItems.push(item);
    }
  }

  if (filteredItems.length === 0) {
    return { ...status, items: [], mediaItemIndex: 0 };
  }

  return {
    ...status,
    items: filteredItems,
    mediaItemIndex: Math.max(0, Math.min(filteredIndex, filteredItems.length - 1)),
  };
}

export function isLocalTrack(track: Track | null | undefined): boolean {
  if (!track) return false;
  return Boolean(track.isLocal || track.source === 'local' || track.id.startsWith('local:'));
}

export function getSeedVideoId(track: Track): string {
  if (track.youtubeId && track.youtubeId.trim().length > 0) {
    return track.youtubeId.trim();
  }
  if (track.source === 'youtube' && track.id) {
    return track.id;
  }
  return track.id;
}
