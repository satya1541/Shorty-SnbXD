/**
 * SponsorBlock API client (C1).
 * Uses SHA-256 4-hex prefix privacy lookup via expo-crypto.
 */

import * as ExpoCrypto from 'expo-crypto';
import type { SponsorCategory, SponsorSegment } from '@/types/music';
import { cleanVideoId, fetchWithTimeout, isValidVideoId } from './utils';

export const DEFAULT_SPONSORBLOCK_API_URL = 'https://sponsor.ajay.app';
export const DEFAULT_SPONSOR_CATEGORIES: readonly SponsorCategory[] = [
  'music_offtopic',
  'intro',
  'outro',
];

const VALID_CATEGORIES = new Set<SponsorCategory>([
  'music_offtopic',
  'intro',
  'outro',
  'sponsor',
  'selfpromo',
]);

const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const MIN_SKIP_DURATION_SEC = 0.1;
const END_TOLERANCE_SEC = 0.05;

interface CacheEntry {
  segments: SponsorSegment[];
  cachedAtMs: number;
}

const segmentCache = new Map<string, CacheEntry>();

export interface FetchSponsorSegmentsOptions {
  apiUrl?: string;
  timeoutMs?: number;
  bypassCache?: boolean;
  fetchImpl?: typeof fetch;
}

export async function getSponsorBlockHashPrefix(videoId: string): Promise<string> {
  const cleanId = cleanVideoId(videoId);
  const digest = await ExpoCrypto.digestStringAsync(
    ExpoCrypto.CryptoDigestAlgorithm.SHA256,
    cleanId
  );
  return digest.toLowerCase().slice(0, 4);
}

function normalizeApiUrl(apiUrl?: string): string {
  const trimmed = (apiUrl ?? DEFAULT_SPONSORBLOCK_API_URL).trim().replace(/\/+$/, '');
  return /^https?:\/\/[^/\s?#]+/i.test(trimmed) ? trimmed : DEFAULT_SPONSORBLOCK_API_URL;
}

function setCached(key: string, segments: SponsorSegment[]): void {
  if (segmentCache.has(key)) {
    segmentCache.delete(key);
  } else if (segmentCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = segmentCache.keys().next().value;
    if (oldest !== undefined) segmentCache.delete(oldest);
  }
  segmentCache.set(key, {
    segments: segments.map((s) => ({ ...s })),
    cachedAtMs: Date.now(),
  });
}

function getCached(key: string): SponsorSegment[] | null {
  const entry = segmentCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAtMs > CACHE_TTL_MS) {
    segmentCache.delete(key);
    return null;
  }
  segmentCache.delete(key);
  segmentCache.set(key, entry);
  return entry.segments.map((s) => ({ ...s }));
}

export async function fetchSponsorSegments(
  videoId: string,
  categories: readonly SponsorCategory[] = DEFAULT_SPONSOR_CATEGORIES,
  options: FetchSponsorSegmentsOptions = {}
): Promise<SponsorSegment[]> {
  const cleanId = cleanVideoId(videoId);
  if (!isValidVideoId(cleanId)) return [];

  const filteredCategories = Array.from(
    new Set(categories.filter((c): c is SponsorCategory => VALID_CATEGORIES.has(c)))
  );
  if (filteredCategories.length === 0) return [];

  const apiUrl = normalizeApiUrl(options.apiUrl);
  const cacheKey = `${apiUrl}::${cleanId}::${[...filteredCategories].sort().join(',')}`;

  if (!options.bypassCache) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }

  try {
    const hashPrefix = await getSponsorBlockHashPrefix(cleanId);
    const categoriesParam = encodeURIComponent(JSON.stringify(filteredCategories));
    const actionTypesParam = encodeURIComponent(JSON.stringify(['skip']));
    const url = `${apiUrl}/api/skipSegments/${hashPrefix}?categories=${categoriesParam}&actionTypes=${actionTypesParam}&service=YouTube`;

    const res = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Accept: 'application/json' } },
      options.timeoutMs ?? 6000,
      options.fetchImpl
    );

    if (res.status === 404) {
      setCached(cacheKey, []);
      return [];
    }
    if (!res.ok) return [];

    const payload = (await res.json()) as unknown;
    if (!Array.isArray(payload)) return [];

    const matching = payload.find(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object' && (entry as Record<string, unknown>).videoID === cleanId)
    );
    if (!matching || !Array.isArray(matching.segments)) {
      setCached(cacheKey, []);
      return [];
    }

    const allowed = new Set(filteredCategories);
    const segments: SponsorSegment[] = [];
    for (const raw of matching.segments) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const category = item.category as SponsorCategory;
      if (!allowed.has(category)) continue;
      if (typeof item.actionType === 'string' && item.actionType !== 'skip') continue;
      if (!Array.isArray(item.segment) || item.segment.length < 2) continue;
      const startSec = Number(item.segment[0]);
      const endSec = Number(item.segment[1]);
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) continue;
      if (startSec < 0 || endSec - startSec < MIN_SKIP_DURATION_SEC) continue;
      const uuid =
        typeof item.UUID === 'string' && item.UUID.trim()
          ? item.UUID.trim()
          : `${cleanId}:${category}:${startSec.toFixed(3)}:${endSec.toFixed(3)}`;
      segments.push({ uuid, startSec, endSec, category });
    }

    segments.sort((a, b) => a.startSec - b.startSec);
    setCached(cacheKey, segments);
    return segments;
  } catch {
    return [];
  }
}

export function findActiveSponsorSegment(
  segments: readonly SponsorSegment[],
  currentTimeSec: number,
  dismissedUuids?: ReadonlySet<string>
): SponsorSegment | null {
  if (!Number.isFinite(currentTimeSec) || currentTimeSec < 0) return null;
  for (const segment of segments) {
    if (dismissedUuids?.has(segment.uuid)) continue;
    if (currentTimeSec >= segment.startSec && currentTimeSec < segment.endSec - END_TOLERANCE_SEC) {
      return segment;
    }
  }
  return null;
}

export function clearSponsorBlockCache(): void {
  segmentCache.clear();
}
