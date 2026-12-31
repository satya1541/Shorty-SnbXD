import type { QueueSnapshot, RepeatMode, Track } from '@/types/music';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import {
  getBlockedArtistIdsCached,
  getBlockedArtistNamesCached,
} from '@/db/dao';
import {
  clearQueueSnapshot,
  getQueueSnapshot,
  setQueueSnapshot,
} from '@/services/storage';

import { EmptyQueue, ListQueue, YouTubeQueue } from './queues';
import {
  applyCurrentFirstShuffleOrder,
  buildAppendShuffleOrder,
  buildMovedShuffleOrder,
  buildPlayNextShuffleOrder,
  buildRemovedShuffleOrder,
  buildSequentialOrder,
  findNextNonDislikedIndex,
  findPreviousNonDislikedIndex,
  songsLeftInPlayOrder,
} from './shuffleOrder';
import {
  filterQueueStatus,
  filterTracksByPolicy,
  getSeedVideoId,
  hasBlockedArtist,
  isLocalTrack,
  type Queue,
  type QueueApiDeps,
  type QueueFilterPolicy,
  type QueueManagerState,
} from './types';

export type QueueStateListener = (state: QueueManagerState) => void;

const MAX_EMPTY_SHUFFLE_EXPANSION_BATCHES = 3;
const NEAR_END_PAGINATION_THRESHOLD = 5;
const AUTOMIX_PREFETCH_THRESHOLD = 3;

type QueueSnapshotWithOrder = QueueSnapshot & { playOrder?: number[] };

function isValidPlayOrderPermutation(order: unknown, length: number): order is number[] {
  if (!Array.isArray(order) || order.length !== length) return false;
  const seen = new Set<number>();
  for (const idx of order) {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= length) {
      return false;
    }
    if (seen.has(idx)) return false;
    seen.add(idx);
  }
  return seen.size === length;
}

export interface QueueManagerOptions {
  apiDeps?: QueueApiDeps;
  filterPolicy?: QueueFilterPolicy;
  autoLoadMore?: boolean;
  skipDisliked?: boolean;
  permanentShuffle?: boolean;
}

/**
 * Pure TypeScript observable QueueManager replicating YumaPlayer's:
 * - PlaybackQueueManager
 * - QueuePlayOrchestrator (preload fast-path + background shuffle expansion)
 * - QueueAutomixController (infinite automix + seamless radio + autoAddedIds tracking)
 * - QueueMutationCommands (playNext, addToQueue, moveItem, removeItem, clearQueue)
 * - BlockedArtistEvictor
 * - DislikedQueueSkip
 */
export class QueueManager {
  private items: Track[] = [];
  private currentIndex: number = -1;
  private playOrder: number[] = [];
  private currentQueue: Queue = EmptyQueue;
  private title: string | null = null;
  private originRoute: string | null = null;
  private shuffle: boolean = false;
  private repeatMode: RepeatMode = 'off';
  private autoLoadMore: boolean;
  private skipDisliked: boolean;
  private permanentShuffle: boolean;
  private isInitializing: boolean = false;
  private isLoadingMore: boolean = false;
  private isInfiniteQueueLoading: boolean = false;
  private autoAddedIds = new Set<string>();
  private positionMs: number = 0;

  private apiDeps: QueueApiDeps;
  private baseFilterPolicy: QueueFilterPolicy;
  private listeners = new Set<QueueStateListener>();

  // Generation guards cancel stale async loads/pagination/automix cleanly.
  private playGeneration = 0;
  private initInFlight: Promise<void> | null = null;
  private paginationInFlight: Promise<void> | null = null;
  private infiniteQueueInFlight: Promise<void> | null = null;
  private shuffleExpansionActive = false;
  private suppressAutoPlayback = false;

  constructor(options: QueueManagerOptions = {}) {
    this.apiDeps = options.apiDeps ?? {};
    this.baseFilterPolicy = options.filterPolicy ?? {};
    this.autoLoadMore = options.autoLoadMore ?? true;
    this.skipDisliked = options.skipDisliked ?? true;
    this.permanentShuffle = options.permanentShuffle ?? false;
  }

  // -------------------------------------------------------------------------
  // Configuration & Subscription
  // -------------------------------------------------------------------------

  setApiDeps(deps: QueueApiDeps): void {
    this.apiDeps = { ...this.apiDeps, ...deps };
  }

  setFilterPolicy(policy: Partial<QueueFilterPolicy>): void {
    this.baseFilterPolicy = { ...this.baseFilterPolicy, ...policy };
  }

  setPermanentShuffle(enabled: boolean): void {
    this.permanentShuffle = enabled;
    this.emit();
  }

  setSkipDisliked(enabled: boolean): void {
    this.skipDisliked = enabled;
    this.emit();
  }

  setPositionMs(positionMs: number): void {
    this.positionMs = Math.max(0, positionMs);
  }

  subscribe(listener: QueueStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): QueueManagerState {
    const currentTrack =
      this.currentIndex >= 0 && this.currentIndex < this.items.length
        ? this.items[this.currentIndex]
        : null;
    return {
      items: this.items.slice(),
      currentIndex: this.currentIndex,
      playOrder: this.playOrder.slice(),
      title: this.title,
      originRoute: this.originRoute,
      shuffle: this.shuffle,
      repeatMode: this.repeatMode,
      autoLoadMore: this.autoLoadMore,
      skipDisliked: this.skipDisliked,
      permanentShuffle: this.permanentShuffle,
      isInitializing: this.isInitializing,
      isLoadingMore: this.isLoadingMore,
      isInfiniteQueueLoading: this.isInfiniteQueueLoading,
      hasNextPage: this.currentQueue.hasNextPage(),
      isContextQueue: this.currentQueue.isContextQueue,
      isAutomaticStream: this.currentQueue.isAutomaticStream,
      autoAddedIds: Array.from(this.autoAddedIds),
      positionMs: this.positionMs,
      currentTrack,
    };
  }

  getCurrentQueue(): Queue {
    return this.currentQueue;
  }

  getCurrentTrack(): Track | null {
    return this.currentIndex >= 0 && this.currentIndex < this.items.length
      ? this.items[this.currentIndex]
      : null;
  }

  getPlayOrder(): number[] {
    return this.playOrder.slice();
  }

  private getEffectiveFilterPolicy(): QueueFilterPolicy {
    const blockedIds =
      this.baseFilterPolicy.blockedArtistIds ?? getBlockedArtistIdsCached();
    const blockedNames =
      this.baseFilterPolicy.blockedArtistNames ?? getBlockedArtistNamesCached();
    return {
      ...this.baseFilterPolicy,
      blockedArtistIds: blockedIds,
      blockedArtistNames: blockedNames,
    };
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate listener failures.
      }
    }
  }

  private rebuildSequentialOrder(): void {
    this.playOrder = buildSequentialOrder(this.items.length);
  }

  // -------------------------------------------------------------------------
  // Queue Playback Orchestrator (Preload Fast-Path + Shuffle Expansion)
  // -------------------------------------------------------------------------

  async playQueue(queue: Queue, options?: { resetPosition?: boolean }): Promise<void> {
    const generation = ++this.playGeneration;
    this.suppressAutoPlayback = false;
    this.shuffleExpansionActive = false;
    this.infiniteQueueInFlight = null;
    this.isInfiniteQueueLoading = false;
    this.paginationInFlight = null;
    this.isLoadingMore = false;
    this.isInitializing = true;
    this.currentQueue = queue;
    this.title = null;
    this.originRoute = null;
    this.autoAddedIds.clear();

    if (!this.permanentShuffle) {
      this.shuffle = false;
    }
    if (options?.resetPosition !== false) {
      this.positionMs = 0;
    }

    const policy = this.getEffectiveFilterPolicy();
    const preload = queue.preloadItem;
    const isPreloadBlocked =
      preload !== null &&
      hasBlockedArtist(preload, policy.blockedArtistIds, policy.blockedArtistNames);

    // Preload fast-path: emit immediately so audio starts before Watch Next resolves.
    if (preload && !isPreloadBlocked) {
      this.items = [preload];
      this.currentIndex = 0;
      this.playOrder = [0];
      this.emit();
    }

    let resolveInit!: () => void;
    const initPromise = new Promise<void>((resolve) => {
      resolveInit = resolve;
    });
    this.initInFlight = initPromise;

    try {
      const rawStatus = await queue.getInitialStatus();
      if (generation !== this.playGeneration || this.currentQueue !== queue) return;

      const filtered = filterQueueStatus(rawStatus, this.getEffectiveFilterPolicy());
      if (filtered.title !== null) this.title = filtered.title;
      this.originRoute = filtered.originRoute ?? null;

      if (filtered.items.length === 0) {
        logPlaybackDebug(
          'QUEUE',
          'Initial radio/queue returned empty',
          preload ? `kept preload "${preload.title}"` : 'no preload'
        );
        // NEVER wipe a valid playing/preloaded track just because remote radio returned empty
        // (e.g. JioSaavn ID sent to YouTube or temporary network drop) — keeps mini-player visible!
        if (preload && !isPreloadBlocked) {
          this.items = [preload];
          this.currentIndex = 0;
          this.playOrder = [0];
        }
        return;
      }

      if (preload && !isPreloadBlocked) {
        const candidateIdx = filtered.mediaItemIndex;
        let preloadIdx = -1;
        if (
          candidateIdx >= 0 &&
          candidateIdx < filtered.items.length &&
          filtered.items[candidateIdx].id === preload.id
        ) {
          preloadIdx = candidateIdx;
        } else {
          let bestDist = Number.POSITIVE_INFINITY;
          for (let i = 0; i < filtered.items.length; i += 1) {
            if (filtered.items[i].id === preload.id) {
              const dist = Math.abs(i - candidateIdx);
              if (dist < bestDist) {
                bestDist = dist;
                preloadIdx = i;
              }
            }
          }
        }

        if (preloadIdx >= 0) {
          // Splice `before` and `after` around the currently playing preload track.
          const before = filtered.items.slice(0, preloadIdx);
          const after = filtered.items.slice(preloadIdx + 1);
          const currentItem = this.items[this.currentIndex] ?? filtered.items[preloadIdx];
          this.items = [...before, currentItem, ...after];
          this.currentIndex = before.length;
        } else {
          // Keep the currently playing preload track at index 0 even when radio omits
          // or re-IDs the seed track, so UI metadata never diverges from playing audio.
          const currentItem = this.items[this.currentIndex] ?? preload;
          this.items = [
            currentItem,
            ...filtered.items.filter((item) => item.id !== currentItem.id),
          ];
          this.currentIndex = 0;
        }
      } else {
        this.items = filtered.items;
        this.currentIndex = Math.max(
          0,
          Math.min(filtered.mediaItemIndex, filtered.items.length - 1)
        );
        this.positionMs = filtered.positionMs ?? 0;
      }

      if (this.shuffle) {
        this.playOrder = applyCurrentFirstShuffleOrder(this.items.length, this.currentIndex);
      } else {
        this.rebuildSequentialOrder();
      }
    } finally {
      if (this.initInFlight === initPromise) {
        this.initInFlight = null;
      }
      resolveInit();
      if (generation === this.playGeneration) {
        this.isInitializing = false;
        this.emit();
      }
    }

    if (generation !== this.playGeneration || this.currentQueue !== queue) return;

    if (this.shuffle) {
      void this.expandQueueForShuffle(generation);
    }

    const remaining = songsLeftInPlayOrder(
      this.playOrder,
      this.currentIndex,
      NEAR_END_PAGINATION_THRESHOLD + 1
    );

    if (remaining > 0 && remaining <= NEAR_END_PAGINATION_THRESHOLD && queue.hasNextPage()) {
      void this.triggerPagination();
    } else if (
      !queue.isContextQueue &&
      remaining > 0 &&
      remaining <= AUTOMIX_PREFETCH_THRESHOLD &&
      !queue.hasNextPage() &&
      this.autoLoadMore
    ) {
      void this.onInfiniteQueueEnabled();
    }
  }

  /**
   * Background full-playlist shuffle expansion (mirrors `QueuePlayOrchestrator.expandQueueForShuffle`).
   * Skips automatic/radio streams so pagination always terminates.
   */
  async expandQueueForShuffle(expectedGeneration: number = this.playGeneration): Promise<void> {
    const queue = this.currentQueue;
    if (queue.isAutomaticStream || queue.isNextPageAutomatic) return;
    if (!queue.hasNextPage()) return;
    if (this.shuffleExpansionActive) return;

    this.shuffleExpansionActive = true;
    let emptyBatches = 0;

    try {
      while (
        expectedGeneration === this.playGeneration &&
        this.currentQueue === queue &&
        this.shuffle &&
        queue.hasNextPage()
      ) {
        let rawBatch: Track[];
        try {
          rawBatch = await queue.nextPage();
        } catch (error) {
          logPlaybackDebug(
            'ERROR',
            'Shuffle expansion nextPage failed',
            error instanceof Error ? error.message : String(error)
          );
          return;
        }
        if (expectedGeneration !== this.playGeneration || this.currentQueue !== queue) {
          return;
        }
        if (rawBatch.length === 0) {
          emptyBatches += 1;
          if (emptyBatches >= MAX_EMPTY_SHUFFLE_EXPANSION_BATCHES) return;
          continue;
        }
        emptyBatches = 0;
        const filtered = this.deduplicateAndFilter(rawBatch);
        if (filtered.length === 0) continue;

        const existingCount = this.items.length;
        this.items.push(...filtered);
        this.playOrder = this.shuffle
          ? buildAppendShuffleOrder(
              this.playOrder,
              existingCount,
              filtered.length,
              this.currentIndex
            )
          : buildSequentialOrder(this.items.length);
        this.emit();
      }
    } finally {
      this.shuffleExpansionActive = false;
    }
  }

  // -------------------------------------------------------------------------
  // Queue Mutation Commands
  // -------------------------------------------------------------------------

  playNext(tracks: Track[]): void {
    if (tracks.length === 0) return;
    this.suppressAutoPlayback = false;
    const tagged = tracks.map((t) => ({ ...t, userQueued: true, autoAdded: false }));

    if (this.items.length === 0 || this.currentIndex < 0) {
      this.items = tagged;
      this.currentIndex = 0;
      this.playOrder = this.shuffle
        ? applyCurrentFirstShuffleOrder(this.items.length, 0)
        : buildSequentialOrder(this.items.length);
      this.emit();
      return;
    }

    const insertionIndex = Math.min(this.currentIndex + 1, this.items.length);
    const nextOrder = this.shuffle
      ? buildPlayNextShuffleOrder(
          this.playOrder,
          this.currentIndex,
          insertionIndex,
          tagged.length
        )
      : buildSequentialOrder(this.items.length + tagged.length);

    this.items.splice(insertionIndex, 0, ...tagged);
    this.playOrder = nextOrder;
    this.emit();
  }

  addToQueue(tracks: Track[]): void {
    if (tracks.length === 0) return;
    this.suppressAutoPlayback = false;
    const tagged = tracks.map((t) => ({ ...t, userQueued: true, autoAdded: false }));
    const existingCount = this.items.length;

    this.items.push(...tagged);
    if (this.currentIndex < 0) {
      this.currentIndex = 0;
    }

    if (this.shuffle) {
      // Keep user-queued items appended sequentially at end of playOrder so they play predictably.
      const addedIndices = Array.from(
        { length: tagged.length },
        (_, i) => existingCount + i
      );
      this.playOrder = [...this.playOrder, ...addedIndices];
    } else {
      this.rebuildSequentialOrder();
    }
    this.emit();
  }

  moveItem(fromIndex: number, toIndex: number): void {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= this.items.length ||
      toIndex >= this.items.length
    ) {
      return;
    }

    const [moved] = this.items.splice(fromIndex, 1);
    this.items.splice(toIndex, 0, moved);

    if (this.currentIndex === fromIndex) {
      this.currentIndex = toIndex;
    } else if (fromIndex < this.currentIndex && toIndex >= this.currentIndex) {
      this.currentIndex -= 1;
    } else if (fromIndex > this.currentIndex && toIndex <= this.currentIndex) {
      this.currentIndex += 1;
    }

    if (this.shuffle) {
      const movedOrder = buildMovedShuffleOrder(this.playOrder, fromIndex, toIndex);
      this.playOrder = movedOrder.map((idx) => {
        if (idx === fromIndex) return toIndex;
        if (fromIndex < toIndex && idx > fromIndex && idx <= toIndex) return idx - 1;
        if (fromIndex > toIndex && idx >= toIndex && idx < fromIndex) return idx + 1;
        return idx;
      });
    } else {
      this.rebuildSequentialOrder();
    }
    this.emit();
  }

  removeItem(index: number): Track | null {
    if (index < 0 || index >= this.items.length) return null;

    const [removed] = this.items.splice(index, 1);
    if (removed) {
      this.autoAddedIds.delete(removed.id);
    }

    if (this.items.length === 0) {
      this.currentIndex = -1;
      this.playOrder = [];
      this.positionMs = 0;
      this.emit();
      return removed ?? null;
    }

    if (index < this.currentIndex) {
      this.currentIndex -= 1;
    } else if (index === this.currentIndex) {
      this.currentIndex = Math.min(this.currentIndex, this.items.length - 1);
      this.positionMs = 0;
    }

    this.playOrder = this.shuffle
      ? buildRemovedShuffleOrder(this.playOrder, index)
      : buildSequentialOrder(this.items.length);

    this.emit();
    return removed ?? null;
  }

  /**
   * Clears everything except the currently playing track (YumaPlayer `QueueMutationCommands.clearQueue`).
   */
  clearQueue(keepCurrent: boolean = true): void {
    this.playGeneration += 1;
    this.infiniteQueueInFlight = null;
    this.isInfiniteQueueLoading = false;
    this.paginationInFlight = null;
    this.isLoadingMore = false;
    this.autoAddedIds.clear();
    this.currentQueue = EmptyQueue;
    this.title = null;
    this.originRoute = null;

    if (keepCurrent && this.currentIndex >= 0 && this.currentIndex < this.items.length) {
      this.items = [this.items[this.currentIndex]];
      this.currentIndex = 0;
      this.playOrder = [0];
    } else {
      this.suppressAutoPlayback = true;
      this.items = [];
      this.currentIndex = -1;
      this.playOrder = [];
      this.positionMs = 0;
    }
    this.emit();
  }

  /**
   * Evicts all tracks belonging to blocked artists (YumaPlayer `BlockedArtistEvictor`).
   */
  evictBlockedArtists(
    blockedIds: Set<string> = getBlockedArtistIdsCached(),
    blockedNames: Set<string> = getBlockedArtistNamesCached()
  ): number {
    if (this.items.length === 0 || (blockedIds.size === 0 && blockedNames.size === 0)) {
      return 0;
    }

    const blockedIndices: number[] = [];
    for (let i = 0; i < this.items.length; i += 1) {
      if (hasBlockedArtist(this.items[i], blockedIds, blockedNames)) {
        blockedIndices.push(i);
      }
    }

    if (blockedIndices.length === 0) return 0;

    if (blockedIndices.length === this.items.length) {
      this.clearQueue(false);
      return blockedIndices.length;
    }

    const blockedSet = new Set(blockedIndices);
    if (blockedSet.has(this.currentIndex)) {
      let nextPlayable = -1;
      for (let i = this.currentIndex + 1; i < this.items.length; i += 1) {
        if (!blockedSet.has(i)) {
          nextPlayable = i;
          break;
        }
      }
      if (nextPlayable < 0) {
        for (let i = 0; i < this.currentIndex; i += 1) {
          if (!blockedSet.has(i)) {
            nextPlayable = i;
            break;
          }
        }
      }
      if (nextPlayable >= 0) {
        this.currentIndex = nextPlayable;
        this.positionMs = 0;
      }
    }

    for (let i = blockedIndices.length - 1; i >= 0; i -= 1) {
      this.removeItem(blockedIndices[i]);
    }
    return blockedIndices.length;
  }

  // -------------------------------------------------------------------------
  // Shuffle & Repeat Controls
  // -------------------------------------------------------------------------

  setShuffle(enabled: boolean): void {
    if (this.shuffle === enabled) return;
    this.shuffle = enabled;
    if (enabled) {
      this.playOrder = applyCurrentFirstShuffleOrder(this.items.length, this.currentIndex);
      this.emit();
      void this.expandQueueForShuffle(this.playGeneration);
    } else {
      this.shuffleExpansionActive = false;
      this.rebuildSequentialOrder();
      this.emit();
    }
  }

  toggleShuffle(): boolean {
    this.setShuffle(!this.shuffle);
    return this.shuffle;
  }

  setRepeatMode(mode: RepeatMode): void {
    if (this.repeatMode === mode) return;
    this.repeatMode = mode;
    this.emit();
  }

  cycleRepeatMode(): RepeatMode {
    const next: RepeatMode =
      this.repeatMode === 'off' ? 'all' : this.repeatMode === 'all' ? 'one' : 'off';
    this.setRepeatMode(next);
    return next;
  }

  // -------------------------------------------------------------------------
  // Navigation & Disliked Skip
  // -------------------------------------------------------------------------

  /**
   * Waits for an in-flight queue initialization (e.g. radio bootstrap) to settle.
   */
  async waitForPendingInit(): Promise<void> {
    if (this.initInFlight) {
      await this.initInFlight.catch(() => undefined);
    }
  }

  /**
   * Updates user-mutable flags (like/dislike/inLibrary/likedAt) in-place on all
   * matching queue entries so subsequent queue emissions never clobber UI state.
   */
  updateTrackFlags(
    trackId: string,
    patch: Partial<Pick<Track, 'liked' | 'disliked' | 'inLibrary' | 'likedAt'>>
  ): void {
    let changed = false;
    for (let i = 0; i < this.items.length; i += 1) {
      if (this.items[i].id === trackId) {
        this.items[i] = { ...this.items[i], ...patch };
        changed = true;
      }
    }
    if (changed) {
      this.emit();
    }
  }

  skipToIndex(index: number): Track | null {
    if (index < 0 || index >= this.items.length) return null;
    this.currentIndex = index;
    this.positionMs = 0;
    this.emit();
    this.maybeTriggerLookahead();
    return this.items[index];
  }

  getNextIndex(options?: { respectDisliked?: boolean; repeatOverride?: RepeatMode }): number | null {
    if (this.items.length === 0) return null;
    const effectiveRepeat = options?.repeatOverride ?? this.repeatMode;
    const respectDisliked = options?.respectDisliked ?? this.skipDisliked;

    if (effectiveRepeat === 'one') {
      return this.currentIndex >= 0 ? this.currentIndex : 0;
    }

    return findNextNonDislikedIndex({
      playOrder: this.playOrder,
      startIndex: this.currentIndex,
      itemCount: this.items.length,
      repeatMode: effectiveRepeat,
      getItemIdAt: (idx) => this.items[idx]?.id,
      isDisliked: () => false,
      isSkippedAt: (idx) => respectDisliked && Boolean(this.items[idx]?.disliked),
    });
  }

  getPreviousIndex(options?: { respectDisliked?: boolean; repeatOverride?: RepeatMode }): number | null {
    if (this.items.length === 0) return null;
    const effectiveRepeat = options?.repeatOverride ?? this.repeatMode;
    const respectDisliked = options?.respectDisliked ?? this.skipDisliked;

    if (effectiveRepeat === 'one') {
      return this.currentIndex >= 0 ? this.currentIndex : 0;
    }

    return findPreviousNonDislikedIndex({
      playOrder: this.playOrder,
      startIndex: this.currentIndex,
      itemCount: this.items.length,
      repeatMode: effectiveRepeat,
      getItemIdAt: (idx) => this.items[idx]?.id,
      isDisliked: () => false,
      isSkippedAt: (idx) => respectDisliked && Boolean(this.items[idx]?.disliked),
    });
  }

  skipNext(options?: { respectDisliked?: boolean }): Track | null {
    const nextIdx = this.getNextIndex({
      respectDisliked: options?.respectDisliked,
      repeatOverride: this.repeatMode === 'one' ? 'off' : this.repeatMode,
    });
    if (nextIdx === null) return null;
    return this.skipToIndex(nextIdx);
  }

  skipPrevious(options?: { respectDisliked?: boolean }): Track | null {
    const prevIdx = this.getPreviousIndex({
      respectDisliked: options?.respectDisliked,
      repeatOverride: this.repeatMode === 'one' ? 'off' : this.repeatMode,
    });
    if (prevIdx === null) return null;
    return this.skipToIndex(prevIdx);
  }

  /**
   * Handles track completion: respects repeatOne, advances queue, triggers
   * pagination or Infinite Automix when at end of queue.
   */
  async onTrackEnded(): Promise<Track | null> {
    if (this.repeatMode === 'one' && this.currentIndex >= 0) {
      this.positionMs = 0;
      this.emit();
      return this.getCurrentTrack();
    }

    const nextIdx = this.getNextIndex();
    if (nextIdx !== null) {
      return this.skipToIndex(nextIdx);
    }

    if (this.currentQueue.hasNextPage()) {
      await this.triggerPagination();
      const afterPageIdx = this.getNextIndex();
      if (afterPageIdx !== null) return this.skipToIndex(afterPageIdx);
    }

    if (
      this.repeatMode === 'off' &&
      this.autoLoadMore &&
      !this.suppressAutoPlayback
    ) {
      await this.onInfiniteQueueEnabled();
      const afterMixIdx = this.getNextIndex();
      if (afterMixIdx !== null) return this.skipToIndex(afterMixIdx);
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // Pagination & Infinite Automix Controller
  // -------------------------------------------------------------------------

  private maybeTriggerLookahead(): void {
    const remaining = songsLeftInPlayOrder(
      this.playOrder,
      this.currentIndex,
      NEAR_END_PAGINATION_THRESHOLD + 1
    );
    if (remaining >= 1 && remaining <= NEAR_END_PAGINATION_THRESHOLD && this.currentQueue.hasNextPage()) {
      void this.triggerPagination();
    } else if (
      remaining >= 1 &&
      remaining <= AUTOMIX_PREFETCH_THRESHOLD &&
      !this.currentQueue.hasNextPage() &&
      !this.currentQueue.isContextQueue &&
      this.autoLoadMore &&
      !this.suppressAutoPlayback
    ) {
      void this.onInfiniteQueueEnabled();
    }
  }

  async triggerPagination(): Promise<void> {
    if (this.paginationInFlight) return this.paginationInFlight;
    const queue = this.currentQueue;
    if (!queue.hasNextPage()) return;
    logPlaybackDebug('QUEUE', `pagination start (items=${this.items.length})`);

    const generation = this.playGeneration;
    this.isLoadingMore = true;
    this.emit();

    const task = (async () => {
      try {
        let rawBatch: Track[];
        try {
          rawBatch = await queue.nextPage();
        } catch (error) {
          logPlaybackDebug(
            'ERROR',
            'Queue pagination nextPage failed',
            error instanceof Error ? error.message : String(error)
          );
          return;
        }
        if (generation !== this.playGeneration || this.currentQueue !== queue) return;
        const batch = this.deduplicateAndFilter(rawBatch);
        if (batch.length === 0) return;

        const existingCount = this.items.length;
        this.items.push(...batch);
        this.playOrder = this.shuffle
          ? buildAppendShuffleOrder(
              this.playOrder,
              existingCount,
              batch.length,
              this.currentIndex
            )
          : buildSequentialOrder(this.items.length);
      } finally {
        if (generation === this.playGeneration) {
          this.isLoadingMore = false;
          this.paginationInFlight = null;
          this.emit();
        }
      }
    })();

    this.paginationInFlight = task;
    return task;
  }

  setAutoLoadMore(enabled: boolean): void {
    if (this.autoLoadMore === enabled) return;
    this.autoLoadMore = enabled;
    if (!enabled) {
      this.onInfiniteQueueDisabled();
    } else {
      this.emit();
      this.maybeTriggerLookahead();
    }
  }

  /**
   * Strips ONLY tracks added by Infinite Automix (`autoAddedIds`), preserving
   * user queue and original playlist tracks.
   */
  onInfiniteQueueDisabled(): void {
    this.infiniteQueueInFlight = null;
    this.isInfiniteQueueLoading = false;

    if (this.autoAddedIds.size > 0) {
      const idsToRemove = new Set(this.autoAddedIds);
      for (let i = this.items.length - 1; i >= 0; i -= 1) {
        if (i === this.currentIndex) continue;
        if (idsToRemove.has(this.items[i].id)) {
          this.items.splice(i, 1);
          if (i < this.currentIndex) {
            this.currentIndex -= 1;
          }
          if (this.shuffle) {
            this.playOrder = buildRemovedShuffleOrder(this.playOrder, i);
          }
        }
      }
      if (!this.shuffle) {
        this.rebuildSequentialOrder();
      }
      this.autoAddedIds.clear();
      this.currentQueue = EmptyQueue;
    }

    this.emit();
  }

  /**
   * Infinite Automix bootstrap (mirrors `QueueAutomixController.onInfiniteQueueEnabled`).
   * Spawns `YouTubeQueue({ videoId: seedId }, null, true)`, deduplicates, records
   * `autoAddedIds`, and promotes `currentQueue = radioQueue`.
   */
  async onInfiniteQueueEnabled(): Promise<void> {
    if (!this.autoLoadMore) return;
    if (this.infiniteQueueInFlight) return this.infiniteQueueInFlight;
    logPlaybackDebug('QUEUE', `automix start (items=${this.items.length}, idx=${this.currentIndex})`);

    const currentTrack = this.getCurrentTrack();
    if (!currentTrack || isLocalTrack(currentTrack)) return;

    const targetQueue = this.currentQueue;
    const generation = this.playGeneration;
    this.isInfiniteQueueLoading = true;
    this.emit();

    const task = (async () => {
      try {
        const isPureJioSaavnSeed = currentTrack.source === 'jiosaavn' && !currentTrack.youtubeId;
        const seedId = getSeedVideoId(currentTrack);
        const radioQueue = new YouTubeQueue(
          { videoId: seedId },
          null,
          true,
          this.apiDeps
        );

        let rawItems: Track[] = [];
        if (!isPureJioSaavnSeed) {
          try {
            const status = await radioQueue.getInitialStatus();
            rawItems = status.items;
          } catch {
            rawItems = [];
          }
        }

        // Cross-engine fallback for JioSaavn / non-YouTube seeds if InnerTube returned nothing.
        if (rawItems.length === 0 && this.apiDeps.searchFallback) {
          try {
            const query = `${currentTrack.artist} ${currentTrack.title}`.trim();
            if (query) {
              rawItems = await this.apiDeps.searchFallback(query);
            }
          } catch {
            rawItems = [];
          }
        }

        if (generation !== this.playGeneration || this.currentQueue !== targetQueue) {
          return;
        }

        const newItems = this.deduplicateAndFilter(rawItems).map((item) => ({
          ...item,
          autoAdded: true,
        }));

        if (newItems.length > 0) {
          const existingCount = this.items.length;
          this.items.push(...newItems);
          for (const item of newItems) {
            this.autoAddedIds.add(item.id);
          }
          this.playOrder = this.shuffle
            ? buildAppendShuffleOrder(
                this.playOrder,
                existingCount,
                newItems.length,
                this.currentIndex
              )
            : buildSequentialOrder(this.items.length);
        }

        this.currentQueue = radioQueue;
      } finally {
        if (generation === this.playGeneration) {
          this.isInfiniteQueueLoading = false;
          this.infiniteQueueInFlight = null;
          this.emit();
        }
      }
    })();

    this.infiniteQueueInFlight = task;
    return task;
  }

  /**
   * Keeps the current track playing uninterrupted, clears everything after
   * `currentIndex`, and splices a fresh `YouTubeQueue` radio right after it.
   */
  async startRadioSeamlessly(): Promise<number> {
    const currentTrack = this.getCurrentTrack();
    if (!currentTrack || isLocalTrack(currentTrack)) return 0;

    this.suppressAutoPlayback = false;
    this.infiniteQueueInFlight = null;
    this.isInfiniteQueueLoading = true;
    const generation = this.playGeneration;
    const currentMediaId = currentTrack.id;
    this.emit();

    try {
      const isPureJioSaavnSeed = currentTrack.source === 'jiosaavn' && !currentTrack.youtubeId;
      const seedId = getSeedVideoId(currentTrack);
      const radioQueue = new YouTubeQueue(
        { videoId: seedId },
        null,
        true,
        this.apiDeps
      );

      let radioStatus = isPureJioSaavnSeed
        ? { title: `${currentTrack.title} Radio`, items: [] as Track[], mediaItemIndex: 0 }
        : await radioQueue.getInitialStatus();
      if (radioStatus.items.length === 0 && this.apiDeps.searchFallback) {
        const fallbackItems = await this.apiDeps.searchFallback(
          `${currentTrack.artist} ${currentTrack.title}`.trim()
        );
        radioStatus = {
          title: `${currentTrack.title} Radio`,
          items: fallbackItems,
          mediaItemIndex: 0,
        };
      }

      if (generation !== this.playGeneration || this.getCurrentTrack()?.id !== currentMediaId) {
        return 0;
      }

      const filtered = filterQueueStatus(radioStatus, this.getEffectiveFilterPolicy());
      const radioItems = filtered.items.filter((item) => item.id !== currentMediaId);

      if (radioItems.length === 0) return 0;

      if (filtered.title) {
        this.title = filtered.title;
      }

      // Drop everything after currentIndex and splice fresh radio tracks.
      const keepPrefix = this.items.slice(0, this.currentIndex + 1);
      this.items = [...keepPrefix, ...radioItems];
      this.autoAddedIds.clear();
      this.currentQueue = radioQueue;

      if (this.shuffle) {
        this.playOrder = applyCurrentFirstShuffleOrder(this.items.length, this.currentIndex);
      } else {
        this.rebuildSequentialOrder();
      }

      return radioItems.length;
    } finally {
      if (generation === this.playGeneration) {
        this.isInfiniteQueueLoading = false;
        this.emit();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Snapshot Persistence (SafeStorage)
  // -------------------------------------------------------------------------

  async saveSnapshot(positionMs: number = this.positionMs): Promise<void> {
    this.positionMs = Math.max(0, positionMs);
    if (this.items.length === 0) {
      await clearQueueSnapshot();
      return;
    }
    const snapshot: QueueSnapshotWithOrder = {
      items: this.items.slice(),
      currentIndex: this.currentIndex,
      positionMs: this.positionMs,
      title: this.title,
      shuffle: this.shuffle,
      repeatMode: this.repeatMode,
      autoAddedIds: Array.from(this.autoAddedIds),
      updatedAt: Date.now(),
      ...(isValidPlayOrderPermutation(this.playOrder, this.items.length)
        ? { playOrder: this.playOrder.slice() }
        : {}),
    };
    await setQueueSnapshot(snapshot);
  }

  async restoreSnapshot(): Promise<boolean> {
    const snapshot = (await getQueueSnapshot()) as QueueSnapshotWithOrder | null;
    if (!snapshot || snapshot.items.length === 0) return false;

    this.playGeneration += 1;
    this.items = snapshot.items.slice();
    this.currentIndex = Math.max(
      0,
      Math.min(snapshot.currentIndex, this.items.length - 1)
    );
    this.positionMs = Math.max(0, snapshot.positionMs ?? 0);
    this.title = snapshot.title ?? null;
    this.shuffle = Boolean(snapshot.shuffle);
    this.repeatMode = snapshot.repeatMode ?? 'off';
    this.autoAddedIds = new Set(snapshot.autoAddedIds ?? []);
    this.currentQueue = new ListQueue({
      title: this.title,
      items: this.items,
      startIndex: this.currentIndex,
      positionMs: this.positionMs,
    });
    this.playOrder = isValidPlayOrderPermutation(snapshot.playOrder, this.items.length)
      ? snapshot.playOrder.slice()
      : this.shuffle
        ? applyCurrentFirstShuffleOrder(this.items.length, this.currentIndex)
        : buildSequentialOrder(this.items.length);

    this.emit();
    return true;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private deduplicateAndFilter(rawTracks: Track[]): Track[] {
    const filtered = filterTracksByPolicy(rawTracks, this.getEffectiveFilterPolicy());
    const existingIds = new Set(this.items.map((t) => t.id));
    const unique: Track[] = [];
    for (const track of filtered) {
      if (existingIds.has(track.id)) continue;
      existingIds.add(track.id);
      unique.push(track);
    }
    return unique;
  }
}

export const queueManager = new QueueManager();
