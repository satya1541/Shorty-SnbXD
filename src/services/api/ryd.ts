/**
 * Return YouTube Dislike (RYD) API client (C2).
 * 6-hour in-memory LRU cache + quality/demotion scoring.
 */

import { cleanVideoId, fetchWithTimeout } from './utils';

const RYD_API_URL = 'https://returnyoutubedislikeapi.com/Votes';
const RYD_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_RYD_CACHE_ENTRIES = 300;
const DEFAULT_RYD_TIMEOUT_MS = 3500;

export interface RydVotes {
  id: string;
  likes: number;
  dislikes: number;
  rating: number;
  viewCount: number;
  deleted: boolean;
  dislikeRatio: number;
  fetchedAt: number;
}

interface RydCacheEntry {
  expiresAt: number;
  votes: RydVotes | null;
}

const rydCache = new Map<string, RydCacheEntry>();
const inFlight = new Map<string, Promise<RydVotes | null>>();

function setCache(videoId: string, votes: RydVotes | null): void {
  if (rydCache.has(videoId)) {
    rydCache.delete(videoId);
  } else if (rydCache.size >= MAX_RYD_CACHE_ENTRIES) {
    const oldest = rydCache.keys().next().value;
    if (oldest !== undefined) rydCache.delete(oldest);
  }
  rydCache.set(videoId, { expiresAt: Date.now() + RYD_CACHE_TTL_MS, votes });
}

export async function fetchVotes(
  videoId: string,
  opts?: { timeoutMs?: number; force?: boolean; fetchImpl?: typeof fetch }
): Promise<RydVotes | null> {
  const cleanId = cleanVideoId(videoId);
  if (!cleanId) return null;

  if (!opts?.force) {
    const cached = rydCache.get(cleanId);
    if (cached && Date.now() < cached.expiresAt) return cached.votes;
    const pending = inFlight.get(cleanId);
    if (pending) return pending;
  }

  const task = (async (): Promise<RydVotes | null> => {
    try {
      const res = await fetchWithTimeout(
        `${RYD_API_URL}?videoId=${encodeURIComponent(cleanId)}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        opts?.timeoutMs ?? DEFAULT_RYD_TIMEOUT_MS,
        opts?.fetchImpl
      );
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, unknown>;
      if (!data || typeof data !== 'object') return null;

      const likes = typeof data.likes === 'number' && Number.isFinite(data.likes) ? Math.max(0, data.likes) : 0;
      const dislikes =
        typeof data.dislikes === 'number' && Number.isFinite(data.dislikes) ? Math.max(0, data.dislikes) : 0;
      const rating = typeof data.rating === 'number' && Number.isFinite(data.rating) ? data.rating : 0;
      const viewCount =
        typeof data.viewCount === 'number' && Number.isFinite(data.viewCount) ? Math.max(0, data.viewCount) : 0;
      const total = likes + dislikes;
      const dislikeRatio = total > 0 ? dislikes / total : 0;

      const parsed: RydVotes = {
        id: cleanId,
        likes,
        dislikes,
        rating,
        viewCount,
        deleted: Boolean(data.deleted),
        dislikeRatio,
        fetchedAt: Date.now(),
      };
      setCache(cleanId, parsed);
      return parsed;
    } catch {
      return null;
    } finally {
      inFlight.delete(cleanId);
    }
  })();

  inFlight.set(cleanId, task);
  return task;
}

export async function batchFetchVotes(
  videoIds: string[],
  opts?: { maxItems?: number; concurrency?: number; timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<Map<string, RydVotes>> {
  const result = new Map<string, RydVotes>();
  const uniqueIds = Array.from(new Set(videoIds.map(cleanVideoId).filter(Boolean))).slice(
    0,
    Math.max(1, opts?.maxItems ?? 10)
  );
  if (uniqueIds.length === 0) return result;

  const concurrency = Math.max(1, opts?.concurrency ?? 4);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, uniqueIds.length) }, async () => {
    while (idx < uniqueIds.length) {
      const id = uniqueIds[idx++];
      const votes = await fetchVotes(id, { timeoutMs: opts?.timeoutMs, fetchImpl: opts?.fetchImpl });
      if (votes) result.set(id, votes);
    }
  });
  await Promise.allSettled(workers);
  return result;
}

/**
 * Computes a normalized quality score in [0..1] from RYD vote counts.
 * Returns 0.5 (neutral) when votes are unavailable or insufficient.
 */
export function computeRydQualityScore(
  votes: Pick<RydVotes, 'likes' | 'dislikes' | 'rating'> | null | undefined
): number {
  if (!votes) return 0.5;
  const likes = Math.max(0, votes.likes || 0);
  const dislikes = Math.max(0, votes.dislikes || 0);
  const total = likes + dislikes;
  if (total < 10) return 0.5;
  // Wilson-inspired damped ratio pulling tiny samples toward 0.5
  const rawRatio = likes / total;
  const confidence = Math.min(1, Math.log10(total + 1) / 4);
  return Math.max(0, Math.min(1, 0.5 + (rawRatio - 0.5) * confidence));
}

export function computeRydDemotionPenalty(
  votes: Pick<RydVotes, 'likes' | 'dislikes'> | null | undefined,
  opts?: { threshold?: number; weight?: number; cap?: number }
): number {
  if (!votes) return 0;
  const likes = Math.max(0, Number(votes.likes) || 0);
  const dislikes = Math.max(0, Number(votes.dislikes) || 0);
  const total = likes + dislikes;
  if (total <= 0) return 0;
  const ratio = dislikes / total;
  const threshold = opts?.threshold ?? 0.25;
  if (ratio <= threshold) return 0;
  return Math.min(opts?.cap ?? 0.45, Math.max(0, ratio * (opts?.weight ?? 0.45)));
}

export function clearRydCache(): void {
  rydCache.clear();
  inFlight.clear();
}
