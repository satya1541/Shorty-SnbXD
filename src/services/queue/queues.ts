import type { Album, Track, WatchEndpoint } from '@/types/music';
import { getPlaylistWithSongs, relatedSongs as queryRelatedSongs } from '@/db/dao';

import type { Queue, QueueApiDeps, QueueStatus } from './types';

/**
 * Singleton empty queue (YumaPlayer `EmptyQueue`).
 */
export const EmptyQueue: Queue = {
  preloadItem: null,
  isContextQueue: false,
  isAutomaticStream: false,
  isNextPageAutomatic: false,

  async getInitialStatus(): Promise<QueueStatus> {
    return { title: null, items: [], mediaItemIndex: -1 };
  },

  hasNextPage(): boolean {
    return false;
  },

  async nextPage(): Promise<Track[]> {
    return [];
  },
};

/**
 * Fixed in-memory list queue (YumaPlayer `ListQueue`).
 */
export class ListQueue implements Queue {
  public readonly title: string | null;
  public readonly items: Track[];
  public readonly startIndex: number;
  public readonly positionMs: number;
  public readonly originRoute: string | null;
  public readonly isContextQueue: boolean = false;
  public readonly isAutomaticStream: boolean = false;
  public readonly isNextPageAutomatic: boolean = false;

  constructor(options: {
    title?: string | null;
    items: Track[];
    startIndex?: number;
    positionMs?: number;
    originRoute?: string | null;
    isContextQueue?: boolean;
  }) {
    this.title = options.title ?? null;
    this.items = options.items.slice();
    this.startIndex = options.startIndex ?? 0;
    this.positionMs = options.positionMs ?? 0;
    this.originRoute = options.originRoute ?? null;
    if (options.isContextQueue !== undefined) {
      this.isContextQueue = options.isContextQueue;
    }
  }

  get preloadItem(): Track | null {
    return this.items[this.startIndex] ?? null;
  }

  async getInitialStatus(): Promise<QueueStatus> {
    const safeIndex =
      this.items.length === 0
        ? 0
        : Math.max(0, Math.min(this.startIndex, this.items.length - 1));
    return {
      title: this.title,
      items: this.items.slice(),
      mediaItemIndex: safeIndex,
      positionMs: this.positionMs,
      originRoute: this.originRoute,
    };
  }

  hasNextPage(): boolean {
    return false;
  }

  async nextPage(): Promise<Track[]> {
    return [];
  }
}

/**
 * Local album radio queue (YumaPlayer `LocalAlbumRadio`).
 * Plays the album songs starting at `startIndex` and continues seamlessly
 * with YouTube radio recommendations when `playlistId` or seed song is available.
 */
export class LocalAlbumRadio implements Queue {
  public readonly album: Album;
  public readonly songs: Track[];
  public readonly startIndex: number;
  public readonly isContextQueue: boolean = false;
  public readonly isAutomaticStream: boolean = false;
  public readonly isNextPageAutomatic: boolean = true;

  private endpoint: WatchEndpoint | null;
  private continuation: string | null = null;
  private pagingInFlight: Promise<Track[]> | null = null;
  private deps: QueueApiDeps;

  constructor(options: {
    album: Album;
    songs?: Track[];
    startIndex?: number;
    deps?: QueueApiDeps;
  }) {
    this.album = options.album;
    this.songs = (options.songs ?? options.album.songs ?? []).slice();
    this.startIndex = options.startIndex ?? 0;
    this.deps = options.deps ?? {};
    const seedId = this.songs[this.startIndex]?.youtubeId ?? this.songs[this.startIndex]?.id;
    this.endpoint = options.album.playlistId
      ? { playlistId: options.album.playlistId }
      : seedId
        ? { videoId: seedId }
        : null;
  }

  get preloadItem(): Track | null {
    return this.songs[this.startIndex] ?? null;
  }

  async getInitialStatus(): Promise<QueueStatus> {
    const safeIndex =
      this.songs.length === 0
        ? 0
        : Math.max(0, Math.min(this.startIndex, this.songs.length - 1));

    // Fetch continuation lazily when next API is wired so album radio can paginate.
    if (this.endpoint && this.deps.fetchNext) {
      try {
        const res = await this.deps.fetchNext(this.endpoint, undefined, true);
        if (res) {
          this.endpoint = res.endpoint;
          this.continuation = res.continuation ?? null;
        }
      } catch {
        this.continuation = null;
      }
    }

    return {
      title: this.album.title,
      items: this.songs.slice(),
      mediaItemIndex: safeIndex,
      originRoute: `album/${this.album.id}`,
    };
  }

  hasNextPage(): boolean {
    return this.continuation !== null && Boolean(this.deps.fetchNext);
  }

  async nextPage(): Promise<Track[]> {
    if (!this.continuation || !this.endpoint || !this.deps.fetchNext) return [];
    if (this.pagingInFlight) return this.pagingInFlight;

    this.pagingInFlight = (async () => {
      try {
        const res = await this.deps.fetchNext!(this.endpoint!, this.continuation ?? undefined, true);
        if (!res) {
          this.continuation = null;
          return [];
        }
        this.endpoint = res.endpoint;
        this.continuation = res.continuation ?? null;
        const existingIds = new Set(this.songs.map((s) => s.id));
        return res.items.filter((item) => !existingIds.has(item.id));
      } finally {
        this.pagingInFlight = null;
      }
    })();

    return this.pagingInFlight;
  }
}

/**
 * Local playlist mix queue (YumaPlayer `LocalMixQueue`).
 * Queries `related_song_map` across all playlist songs (up to `maxMixSize = 500`),
 * falling back to YouTube `next` + `related` seeded from the first track.
 */
export class LocalMixQueue implements Queue {
  public readonly preloadItem: Track | null = null;
  public readonly isContextQueue: boolean = false;
  public readonly isAutomaticStream: boolean = true;
  public readonly isNextPageAutomatic: boolean = true;

  private readonly playlistId: string;
  private readonly queueTitle: string;
  private readonly maxMixSize: number;
  private readonly deps: QueueApiDeps;
  private readonly loadPlaylistSongs: (playlistId: string) => Promise<Track[]>;
  private readonly loadRelatedSongs: (songId: string) => Promise<Track[]>;

  constructor(options: {
    playlistId: string;
    queueTitle: string;
    maxMixSize?: number;
    deps?: QueueApiDeps;
    loadPlaylistSongs?: (playlistId: string) => Promise<Track[]>;
    loadRelatedSongs?: (songId: string) => Promise<Track[]>;
  }) {
    this.playlistId = options.playlistId;
    this.queueTitle = options.queueTitle;
    this.maxMixSize = options.maxMixSize ?? 500;
    this.deps = options.deps ?? {};
    this.loadPlaylistSongs =
      options.loadPlaylistSongs ??
      (async (id) => {
        const playlist = await getPlaylistWithSongs(id);
        return playlist?.songs ?? [];
      });
    this.loadRelatedSongs =
      options.loadRelatedSongs ?? ((songId) => queryRelatedSongs(songId));
  }

  async getInitialStatus(): Promise<QueueStatus> {
    const playlistTracks = await this.loadPlaylistSongs(this.playlistId);
    const playlistIds = new Set(playlistTracks.map((t) => t.id));

    const relatedPool: Track[] = [];
    for (const track of playlistTracks) {
      const related = await this.loadRelatedSongs(track.id);
      relatedPool.push(...related);
    }

    const seen = new Set<string>();
    const uniqueLocalMix: Track[] = [];
    for (const song of relatedPool) {
      if (playlistIds.has(song.id) || seen.has(song.id)) continue;
      seen.add(song.id);
      uniqueLocalMix.push(song);
      if (uniqueLocalMix.length >= this.maxMixSize) break;
    }

    if (uniqueLocalMix.length > 0) {
      return {
        title: this.queueTitle,
        items: uniqueLocalMix,
        mediaItemIndex: 0,
      };
    }

    // Fallback to YouTube `next` + `related` on the first track of the playlist.
    const seedTrack = playlistTracks[0];
    if (!seedTrack) {
      return { title: this.queueTitle, items: [], mediaItemIndex: 0 };
    }
    const seedId = seedTrack.youtubeId ?? seedTrack.id;

    const fromNext: Track[] = [];
    let relatedEndpoint = null;

    if (this.deps.fetchNext) {
      try {
        const nextResult = await this.deps.fetchNext({ videoId: seedId }, undefined, true);
        if (nextResult) {
          for (const item of nextResult.items) {
            if (!playlistIds.has(item.id)) fromNext.push(item);
          }
          relatedEndpoint = nextResult.relatedEndpoint ?? null;
        }
      } catch {
        // Continue to empty/fallback result.
      }
    }

    const fromRelated: Track[] = [];
    if (relatedEndpoint && this.deps.fetchRelated) {
      try {
        const relatedPage = await this.deps.fetchRelated(relatedEndpoint);
        if (relatedPage) {
          for (const item of relatedPage.songs) {
            if (!playlistIds.has(item.id)) fromRelated.push(item);
          }
        }
      } catch {
        // Keep items from `next`.
      }
    }

    const onlineMix: Track[] = [];
    const onlineSeen = new Set<string>();
    for (const song of [...fromNext, ...fromRelated]) {
      if (onlineSeen.has(song.id)) continue;
      onlineSeen.add(song.id);
      onlineMix.push(song);
      if (onlineMix.length >= this.maxMixSize) break;
    }

    return {
      title: this.queueTitle,
      items: onlineMix,
      mediaItemIndex: 0,
    };
  }

  hasNextPage(): boolean {
    return false;
  }

  async nextPage(): Promise<Track[]> {
    return [];
  }
}

/**
 * YouTube InnerTube Queue (YumaPlayer `YouTubeQueue`).
 * Supports `followAutomixPreview`, `preloadItem` fast-path, and a serialized
 * `pagingInFlight` promise lock so near-end pagination and shuffle expansion
 * never double-fetch the same continuation token.
 */
export class YouTubeQueue implements Queue {
  public endpoint: WatchEndpoint;
  public readonly preloadItem: Track | null;
  public readonly followAutomixPreview: boolean;
  public readonly isContextQueue: boolean = false;
  private readonly expandWhenAutoLoadMoreDisabled: boolean;
  private readonly deps: QueueApiDeps;

  private continuation: string | null = null;
  private pagingInFlight: Promise<Track[]> | null = null;

  constructor(
    endpoint: WatchEndpoint,
    preloadItem: Track | null = null,
    followAutomixPreview: boolean = false,
    deps: QueueApiDeps = {},
    expandToFullQueueWhenAutoLoadMoreDisabled: boolean = false
  ) {
    this.endpoint = { ...endpoint };
    this.preloadItem = preloadItem;
    this.followAutomixPreview = followAutomixPreview;
    this.deps = deps;
    this.expandWhenAutoLoadMoreDisabled = expandToFullQueueWhenAutoLoadMoreDisabled;
  }

  get isAutomaticStream(): boolean {
    return (
      this.followAutomixPreview ||
      Boolean(this.endpoint.playlistId?.startsWith('RD'))
    );
  }

  get isNextPageAutomatic(): boolean {
    return this.isAutomaticStream;
  }

  shouldExpandToFullQueueWhenAutoLoadMoreDisabled(): boolean {
    return this.expandWhenAutoLoadMoreDisabled;
  }

  async getInitialStatus(): Promise<QueueStatus> {
    if (!this.deps.fetchNext) {
      return {
        title: null,
        items: this.preloadItem ? [this.preloadItem] : [],
        mediaItemIndex: 0,
        originRoute: this.endpoint.playlistId
          ? `online_playlist/${this.endpoint.playlistId}`
          : null,
      };
    }

    const nextResult = await this.deps.fetchNext(
      this.endpoint,
      this.continuation ?? undefined,
      this.followAutomixPreview
    );

    if (!nextResult) {
      this.continuation = null;
      return {
        title: null,
        items: this.preloadItem ? [this.preloadItem] : [],
        mediaItemIndex: 0,
        originRoute: this.endpoint.playlistId
          ? `online_playlist/${this.endpoint.playlistId}`
          : null,
      };
    }

    this.endpoint = nextResult.endpoint;
    this.continuation = nextResult.continuation ?? null;

    return {
      title: nextResult.title ?? null,
      items: nextResult.items.slice(),
      mediaItemIndex: nextResult.currentIndex ?? 0,
      originRoute: this.endpoint.playlistId
        ? `online_playlist/${this.endpoint.playlistId}`
        : null,
    };
  }

  hasNextPage(): boolean {
    return this.continuation !== null && Boolean(this.deps.fetchNext);
  }

  /**
   * Serialized next-page fetch: concurrent callers await the same in-flight
   * promise instead of double-fetching with the same continuation token.
   */
  async nextPage(): Promise<Track[]> {
    if (!this.deps.fetchNext || this.continuation === null) return [];
    if (this.pagingInFlight) return this.pagingInFlight;

    const currentContinuation = this.continuation;
    const promise = (async () => {
      try {
        const nextResult = await this.deps.fetchNext!(
          this.endpoint,
          currentContinuation,
          this.followAutomixPreview
        );
        if (!nextResult) {
          this.continuation = null;
          return [];
        }
        this.endpoint = nextResult.endpoint;
        this.continuation = nextResult.continuation ?? null;
        return nextResult.items.slice();
      } finally {
        this.pagingInFlight = null;
      }
    })();

    this.pagingInFlight = promise;
    return promise;
  }

  static playlist(
    endpoint: WatchEndpoint,
    preloadItem: Track | null = null,
    deps: QueueApiDeps = {}
  ): YouTubeQueue {
    return new YouTubeQueue(endpoint, preloadItem, false, deps, true);
  }

  static radio(song: Track, deps: QueueApiDeps = {}): YouTubeQueue {
    const videoId = song.youtubeId ?? song.id;
    return new YouTubeQueue({ videoId }, song, true, deps, false);
  }
}

/**
 * Native JioSaavn Radio Queue using `reco.getreco` (instant similar songs)
 * and `webradio.createEntityStation` / `webradio.getSong` (infinite radio pagination).
 * Never sends a JioSaavn ID to YouTube's `next` endpoint.
 */
export class JioSaavnQueue implements Queue {
  public readonly preloadItem: Track;
  public readonly isContextQueue: boolean = false;
  public readonly isAutomaticStream: boolean = true;
  public readonly isNextPageAutomatic: boolean = true;

  private readonly seedSongId: string;
  private readonly deps: QueueApiDeps;
  private stationId: string | null = null;
  private pagingInFlight: Promise<Track[]> | null = null;
  private seenIds = new Set<string>();
  private exhausted = false;

  constructor(seedTrack: Track, deps: QueueApiDeps = {}) {
    this.preloadItem = seedTrack;
    this.seedSongId = seedTrack.saavnId ?? seedTrack.id;
    this.deps = deps;
    this.seenIds.add(seedTrack.id);
  }

  async getInitialStatus(): Promise<QueueStatus> {
    const collected: Track[] = [this.preloadItem];

    // 1. Fast native recommendations (`reco.getreco`) + create radio station in parallel
    const [recoTracks, createdStation] = await Promise.all([
      this.deps.fetchSaavnReco
        ? this.deps.fetchSaavnReco(this.seedSongId).catch(() => [])
        : Promise.resolve([]),
      this.deps.createSaavnStation
        ? this.deps.createSaavnStation(this.seedSongId).catch(() => null)
        : Promise.resolve(null),
    ]);

    this.stationId = createdStation;

    for (const track of recoTracks) {
      if (this.seenIds.has(track.id)) continue;
      this.seenIds.add(track.id);
      collected.push(track);
    }

    // 2. If reco was sparse and station exists, pull first station batch immediately
    if (collected.length < 6 && this.stationId && this.deps.fetchSaavnStationSongs) {
      const stationSongs = await this.deps
        .fetchSaavnStationSongs(this.stationId, 15)
        .catch(() => []);
      for (const track of stationSongs) {
        if (this.seenIds.has(track.id)) continue;
        this.seenIds.add(track.id);
        collected.push(track);
      }
    }

    // 3. Last-resort cross-engine search fallback (artist + title) if JioSaavn gave nothing
    if (collected.length <= 1 && this.deps.searchFallback) {
      const q = `${this.preloadItem.artist.split(',')[0]?.trim() || ''} ${this.preloadItem.title}`.trim();
      const fallback = q ? await this.deps.searchFallback(q).catch(() => []) : [];
      for (const track of fallback) {
        if (this.seenIds.has(track.id)) continue;
        this.seenIds.add(track.id);
        collected.push(track);
      }
    }

    if (!this.stationId) {
      this.exhausted = true;
    }

    return {
      title: `${this.preloadItem.title} Radio`,
      items: collected,
      mediaItemIndex: 0,
    };
  }

  hasNextPage(): boolean {
    return !this.exhausted && Boolean(this.stationId && this.deps.fetchSaavnStationSongs);
  }

  async nextPage(): Promise<Track[]> {
    if (!this.stationId || !this.deps.fetchSaavnStationSongs || this.exhausted) return [];
    if (this.pagingInFlight) return this.pagingInFlight;

    const currentStation = this.stationId;
    this.pagingInFlight = (async () => {
      try {
        const nextSongs = await this.deps
          .fetchSaavnStationSongs!(currentStation, 20)
          .catch(() => []);
        const fresh: Track[] = [];
        for (const track of nextSongs) {
          if (this.seenIds.has(track.id)) continue;
          this.seenIds.add(track.id);
          fresh.push(track);
        }
        if (fresh.length === 0) {
          this.exhausted = true;
        }
        return fresh;
      } finally {
        this.pagingInFlight = null;
      }
    })();

    return this.pagingInFlight;
  }

  static radio(song: Track, deps: QueueApiDeps = {}): JioSaavnQueue {
    return new JioSaavnQueue(song, deps);
  }
}
