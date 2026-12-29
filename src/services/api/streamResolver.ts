/**
 * Unified Multi-Engine Stream Resolver with 100-entry LRU memory cache
 * and in-flight request deduplication.
 *
 * Resolution strategy (speed + quality):
 * 1. Local file URI (`track.localUri`) — 0ms
 * 2. Offline / Download cache hook — 0ms local
 * 3. LRU memory cache hit — 0ms
 * 4. In-flight deduplication (concurrent play/preload calls share one promise)
 * 5. Lossless FLAC registry (runs IN PARALLEL with standard resolver when enabled,
 *    with a tight interactive cap so a slow/unavailable FLAC host never stalls playback)
 * 6. Fast hedged resolution between preferred engine (JioSaavn or YouTube) and fallback,
 *    preserving Opus 774/251, AAC 141, and Saavn 320kbps priority without waiting 2-3s on dead calls.
 */

import type { FlacProviderId, StreamingQuality, StreamResult, Track } from '@/types/music';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { FlacStreamRegistry, getLiveMonochromeSession, hydrateMonochromeSession } from './flac';
import { InnerTube, isInnerTubeCoolingDown } from './innertube';
import { JioSaavn } from './jiosaavn';
import {
  buildSearchQuery,
  cleanVideoId,
  fetchWithTimeout,
  getTrackMatchDetails,
  isValidVideoId,
} from './utils';

const MIN_CROSS_TITLE_SCORE = 0.65;
const MIN_SAAVN_CROSS_SCORE = 74;
const MIN_YOUTUBE_CROSS_SCORE = 72;
const MIN_SAAVN_UPGRADE_SCORE = 85;
const MIN_SAAVN_UPGRADE_TITLE_SCORE = 0.85;
const MAX_SAAVN_UPGRADE_DUR_DIFF_SEC = 5;

interface MatchedStreamResult {
  result: StreamResult;
  isExactMatch: boolean;
  isVerifiedUpgrade?: boolean;
}

const MAX_CACHE_ENTRIES = 100;
const DEFAULT_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4h fallback when URL has no expire param
const EXPIRY_SAFETY_BUFFER_MS = 60 * 1000;
const MAX_SAAVN_320_CACHE_ENTRIES = 200;

interface CacheEntry {
  result: StreamResult;
  expiresAt: number;
}

const streamCache = new Map<string, CacheEntry>();
const inFlightResolutions = new Map<string, Promise<StreamResult | null>>();
const saavn320Cache = new Map<string, boolean>();

export interface ResolveStreamOptions {
  preferredQuality?: StreamingQuality;
  preferJioSaavn?: boolean;
  flacEnabled?: boolean;
  flacProviderOrder?: FlacProviderId[];
  monochromeUrl?: string;
  qobuzAppId?: string;
  qobuzAppSecret?: string;
  qobuzAuthToken?: string;
  addonUrls?: string[];
  flacTimeoutMs?: number;
  getOfflineUri?: (track: Track) => Promise<string | null> | string | null;
  bypassCache?: boolean;
  isVideo?: boolean;
  /** Prefer audio/mp4 AAC streams over WebM/Opus (used for Android ExoPlayer error fallback). */
  preferAac?: boolean;
  signal?: AbortSignal;
  /** Internal: marks background prewarm calls for slightly relaxed quality probes. */
  isPrewarm?: boolean;
}

function buildCacheKey(
  track: Track,
  quality: StreamingQuality,
  isVideo: boolean,
  flacMode: boolean,
  preferAac: boolean = false
): string {
  const mode = isVideo ? 'video' : flacMode ? 'flac' : 'audio';
  return `${track.source}:${track.id}:${quality}:${mode}${preferAac ? ':aac' : ''}`;
}

function getFromCache(key: string): StreamResult | null {
  const entry = streamCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt - EXPIRY_SAFETY_BUFFER_MS) {
    streamCache.delete(key);
    return null;
  }
  // Refresh LRU position
  streamCache.delete(key);
  streamCache.set(key, entry);
  return { ...entry.result };
}

function putInCache(key: string, result: StreamResult): void {
  if (streamCache.has(key)) {
    streamCache.delete(key);
  } else if (streamCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = streamCache.keys().next().value;
    if (oldest !== undefined) streamCache.delete(oldest);
  }
  const expiresAt =
    result.expiresAt && result.expiresAt > Date.now()
      ? result.expiresAt
      : Date.now() + DEFAULT_CACHE_TTL_MS;
  streamCache.set(key, { result: { ...result }, expiresAt });
}

function setSaavn320Cache(url: string, available: boolean): void {
  if (saavn320Cache.size >= MAX_SAAVN_320_CACHE_ENTRIES) {
    const oldest = saavn320Cache.keys().next().value;
    if (oldest !== undefined) saavn320Cache.delete(oldest);
  }
  saavn320Cache.set(url, available);
}

function isTrueFlac(res: StreamResult | null | undefined): boolean {
  if (!res) return false;
  return (res.codec ?? res.mimeType ?? '').toLowerCase().includes('flac');
}

function scoreQuality(res: StreamResult): number {
  const kbps = res.bitrateKbps ?? 0;
  const isFlac = (res.codec ?? res.mimeType ?? '').toLowerCase().includes('flac');
  if (isFlac) return 2_000 + kbps;
  const isOpus = (res.codec ?? res.mimeType ?? '').toLowerCase().includes('opus');
  // Opus is significantly more efficient than AAC per kbps (160k Opus ~ 256k AAC).
  return kbps + (isOpus ? 60 : 0);
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    promise
      .then((val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      })
      .catch((err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });
  });
}

export function clearStreamCache(): void {
  streamCache.clear();
  saavn320Cache.clear();
}

export function getStreamCacheSize(): number {
  return streamCache.size;
}

/**
 * Synchronous 0ms cache lookup for an already-resolved stream URL.
 */
export function getCachedStreamForTrack(
  track: Track | null | undefined,
  opts: Pick<ResolveStreamOptions, 'preferredQuality' | 'isVideo' | 'flacEnabled' | 'preferAac'> = {}
): StreamResult | null {
  if (!track) return null;
  if (track.isLocal && track.localUri) {
    return { url: track.localUri, source: 'local', durationSec: track.durationSec };
  }
  const quality: StreamingQuality = opts.preferredQuality ?? 'very_high';
  const isVideo = Boolean(opts.isVideo);
  const preferAac = Boolean(opts.preferAac);
  const flacMode = !isVideo && Boolean(opts.flacEnabled || quality === 'lossless');
  return getFromCache(buildCacheKey(track, quality, isVideo, flacMode, preferAac));
}

async function maybeUpgradeSaavnTo320(
  streamUrl: string,
  bitrateKbps: number,
  quality: StreamingQuality,
  is320ExplicitlyFalse: boolean | undefined,
  cacheKey: string,
  isPrewarm: boolean
): Promise<{ url: string; bitrateKbps: number }> {
  if (
    bitrateKbps >= 320 ||
    is320ExplicitlyFalse ||
    quality === 'low' ||
    quality === 'medium' ||
    !/_(160|96)\./.test(streamUrl)
  ) {
    return { url: streamUrl, bitrateKbps };
  }

  const candidate320 = streamUrl.replace(/_(160|96)\./g, '_320.');
  const cachedFlag = saavn320Cache.get(candidate320);
  if (cachedFlag === true) {
    return { url: candidate320, bitrateKbps: 320 };
  }
  if (cachedFlag === false) {
    return { url: streamUrl, bitrateKbps };
  }

  // Run one HEAD probe; cap the blocking wait so playback never stalls 1.5s on a cold CDN probe.
  // If it completes slightly after returning, it warms saavn320Cache and upgrades the LRU entry.
  const probePromise = fetchWithTimeout(candidate320, { method: 'HEAD' }, 1_500)
    .then((res) => {
      const ok = res.ok;
      setSaavn320Cache(candidate320, ok);
      if (ok) {
        const existing = streamCache.get(cacheKey);
        if (existing && existing.result.source === 'jiosaavn' && existing.result.url === streamUrl) {
          putInCache(cacheKey, { ...existing.result, url: candidate320, bitrateKbps: 320 });
        }
      }
      return ok;
    })
    .catch(() => {
      setSaavn320Cache(candidate320, false);
      return false;
    });

  const blockCapMs = isPrewarm ? 600 : 250;
  let capTimer: ReturnType<typeof setTimeout> | null = null;
  const okInTime = await Promise.race<boolean>([
    probePromise,
    new Promise<boolean>((resolve) => {
      capTimer = setTimeout(() => resolve(false), blockCapMs);
    }),
  ]);
  if (capTimer) clearTimeout(capTimer);

  if (okInTime) {
    return { url: candidate320, bitrateKbps: 320 };
  }
  return { url: streamUrl, bitrateKbps };
}

async function resolveViaJioSaavn(
  track: Track,
  quality: StreamingQuality,
  cacheKey: string,
  isPrewarm: boolean,
  signal?: AbortSignal
): Promise<MatchedStreamResult | null> {
  if (signal?.aborted) return null;

  // 1. Direct saavnId lookup (fast: ~200-350ms, exact track match)
  const saavnId = track.saavnId || (track.source === 'jiosaavn' ? track.id : null);
  if (saavnId) {
    const exact = await JioSaavn.getSongById(saavnId, quality, 2_200, signal);
    if (signal?.aborted) return null;
    if (exact?.streamUrl) {
      const upgraded = await maybeUpgradeSaavnTo320(
        exact.streamUrl,
        exact.bitrateKbps,
        quality,
        exact.is320ExplicitlyFalse,
        cacheKey,
        isPrewarm
      );
      return {
        isExactMatch: true,
        result: {
          url: upgraded.url,
          source: 'jiosaavn',
          mimeType: 'audio/mp4',
          codec: 'aac',
          bitrateKbps: upgraded.bitrateKbps,
          durationSec: exact.track.durationSec || track.durationSec,
        },
      };
    }
  }

  if (signal?.aborted) return null;

  // 2. Search cross-match (strict title/modifier/duration gate; capped at 5 results & 2.5s timeout)
  const query = buildSearchQuery(track.artist, track.title);
  if (!query) {
    logPlaybackDebug('SAAVN', `X-MISS "${track.title}" reason=empty-query`, `artist="${track.artist}"`);
    return null;
  }
  const searchStart = Date.now();
  const candidates = await JioSaavn.searchSongsWithStreams(query, 5, 1, quality, 2_500, signal);
  const searchMs = Date.now() - searchStart;
  if (signal?.aborted) {
    logPlaybackDebug('SAAVN', `X-MISS "${track.title}" reason=aborted (${searchMs}ms)`, `q="${query}"`);
    return null;
  }
  if (candidates.length === 0) {
    logPlaybackDebug('SAAVN', `X-MISS "${track.title}" reason=no-results (${searchMs}ms)`, `q="${query}"`);
    return null;
  }
  let best: (typeof candidates)[number] | null = null;
  let bestScore = 0;
  let bestDetails: ReturnType<typeof getTrackMatchDetails> | null = null;
  let topRejected: {
    title: string;
    artist: string;
    dur: number;
    details: ReturnType<typeof getTrackMatchDetails>;
    why: string;
  } | null = null;

  for (const c of candidates) {
    const details = getTrackMatchDetails(track, {
      title: c.track.title,
      artist: c.track.artist,
      durationSec: c.track.durationSec,
    });
    const rejectWhy =
      details.titleScore < MIN_CROSS_TITLE_SCORE
        ? `title<${MIN_CROSS_TITLE_SCORE}`
        : details.candidateHasExtraModifier
          ? 'extra-modifier'
          : details.score < MIN_SAAVN_CROSS_SCORE
            ? `score<${MIN_SAAVN_CROSS_SCORE}`
            : null;
    if (rejectWhy) {
      if (!topRejected || details.score > topRejected.details.score) {
        topRejected = {
          title: c.track.title,
          artist: c.track.artist,
          dur: c.track.durationSec,
          details,
          why: rejectWhy,
        };
      }
      continue;
    }
    if (details.score > bestScore) {
      bestScore = details.score;
      best = c;
      bestDetails = details;
    }
  }

  if (!best?.streamUrl || !bestDetails) {
    const reason = !best ? 'score-rejected' : 'no-stream-url';
    const rejDetail = topRejected
      ? ` best="${topRejected.title}" by "${topRejected.artist}" dur=${topRejected.dur}s score=${topRejected.details.score} title=${topRejected.details.titleScore} durDiff=${topRejected.details.durationDiffSec ?? '?'}s mod=${topRejected.details.candidateHasExtraModifier} rej=${topRejected.why}`
      : '';
    logPlaybackDebug(
      'SAAVN',
      `X-MISS "${track.title}" reason=${reason} (${searchMs}ms)`,
      `q="${query}" rows=${candidates.length}${rejDetail}`
    );
    return null;
  }
  const upgraded = await maybeUpgradeSaavnTo320(
    best.streamUrl,
    best.bitrateKbps,
    quality,
    best.is320ExplicitlyFalse,
    cacheKey,
    isPrewarm
  );
  const upgradeRejectWhy =
    upgraded.bitrateKbps < 320
      ? `br=${upgraded.bitrateKbps}<320`
      : bestDetails.score < MIN_SAAVN_UPGRADE_SCORE
        ? `score=${bestDetails.score}<${MIN_SAAVN_UPGRADE_SCORE}`
        : bestDetails.titleScore < MIN_SAAVN_UPGRADE_TITLE_SCORE
          ? `title=${bestDetails.titleScore}<${MIN_SAAVN_UPGRADE_TITLE_SCORE}`
          : bestDetails.candidateHasExtraModifier
            ? 'extra-modifier'
            : bestDetails.durationDiffSec !== null &&
                bestDetails.durationDiffSec > MAX_SAAVN_UPGRADE_DUR_DIFF_SEC
              ? `durDiff=${bestDetails.durationDiffSec}s>${MAX_SAAVN_UPGRADE_DUR_DIFF_SEC}s`
              : null;
  const isVerifiedUpgrade = upgradeRejectWhy === null;

  logPlaybackDebug(
    'SAAVN',
    `X-MATCH "${track.title}" ${upgraded.bitrateKbps}k upgrade=${isVerifiedUpgrade} (${searchMs}ms)`,
    `q="${query}" match="${best.track.title}" by "${best.track.artist}" score=${bestDetails.score} title=${bestDetails.titleScore} durDiff=${bestDetails.durationDiffSec ?? '?'}s${upgradeRejectWhy ? ` noUpgrade=${upgradeRejectWhy}` : ''}`
  );

  return {
    isExactMatch: false,
    isVerifiedUpgrade,
    result: {
      url: upgraded.url,
      source: 'jiosaavn',
      mimeType: 'audio/mp4',
      codec: 'aac',
      bitrateKbps: upgraded.bitrateKbps,
      durationSec: best.track.durationSec || track.durationSec,
    },
  };
}

async function resolveViaYouTube(
  track: Track,
  quality: StreamingQuality,
  isVideo: boolean,
  signal?: AbortSignal,
  preferAac: boolean = false
): Promise<MatchedStreamResult | null> {
  if (signal?.aborted) return null;

  const knownId = track.youtubeId || (track.source === 'youtube' ? track.id : null);
  if (knownId && isValidVideoId(knownId)) {
    const direct = await InnerTube.resolveStream(cleanVideoId(knownId), quality, isVideo, preferAac);
    if (signal?.aborted) return null;
    if (direct) return { result: direct, isExactMatch: true };
  }

  if (signal?.aborted) return null;

  // Cross-engine search match on YouTube Music (strict title/modifier/duration gate)
  const query = buildSearchQuery(track.artist, track.title);
  if (!query) return null;
  const searchRes = await InnerTube.search(query, isVideo ? 'videos' : 'songs');
  if (signal?.aborted) return null;
  const pool = isVideo ? [...searchRes.videos, ...searchRes.songs] : [...searchRes.songs, ...searchRes.videos];
  let bestId: string | null = null;
  let bestScore = 0;

  for (const candidate of pool.slice(0, 6)) {
    const details = getTrackMatchDetails(track, {
      title: candidate.title,
      artist: candidate.artist,
      durationSec: candidate.durationSec,
    });
    if (
      details.titleScore < MIN_CROSS_TITLE_SCORE ||
      details.candidateHasExtraModifier ||
      details.score < MIN_YOUTUBE_CROSS_SCORE
    ) {
      continue;
    }
    if (details.score > bestScore) {
      bestScore = details.score;
      bestId = candidate.youtubeId ?? candidate.id;
    }
  }

  if (!bestId || !isValidVideoId(bestId) || signal?.aborted) return null;
  const stream = await InnerTube.resolveStream(cleanVideoId(bestId), quality, isVideo, preferAac);
  if (!stream) return null;
  return { result: stream, isExactMatch: false };
}

async function resolveStandardHedged(
  track: Track,
  opts: ResolveStreamOptions,
  quality: StreamingQuality,
  cacheKey: string,
  externalSignal?: AbortSignal
): Promise<StreamResult | null> {
  if (externalSignal?.aborted) return null;
  const preferSaavn = Boolean(opts.preferJioSaavn || track.source === 'jiosaavn');
  const prioritizeQuality =
    quality === 'high' || quality === 'very_high' || quality === 'lossless';
  const wantSaavn320Upgrade = !preferSaavn && prioritizeQuality;
  const isPrewarm = Boolean(opts.isPrewarm);

  const hasKnownSaavnId = Boolean(track.saavnId || track.source === 'jiosaavn');
  const hasKnownYoutubeId = Boolean(
    (track.youtubeId && isValidVideoId(track.youtubeId)) ||
      (track.source === 'youtube' && isValidVideoId(track.id))
  );
  const hasDirectPrimaryId = preferSaavn ? hasKnownSaavnId : hasKnownYoutubeId;
  const hasDirectSecondaryId = preferSaavn ? hasKnownYoutubeId : hasKnownSaavnId;

  const hedgeController = new AbortController();
  const onExternalAbort = () => hedgeController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const primaryFn = preferSaavn
    ? () => resolveViaJioSaavn(track, quality, cacheKey, isPrewarm, hedgeController.signal)
    : () => resolveViaYouTube(track, quality, false, hedgeController.signal, Boolean(opts.preferAac));
  const secondaryFn = preferSaavn
    ? () => resolveViaYouTube(track, quality, false, hedgeController.signal, Boolean(opts.preferAac))
    : () => resolveViaJioSaavn(track, quality, cacheKey, isPrewarm, hedgeController.signal);

  return new Promise<StreamResult | null>((resolve) => {
    const hedgeStartedAt = Date.now();
    let settled = false;
    let secondaryStarted = false;
    let primaryDone = false;
    let secondaryDone = false;
    let primaryMs: number | null = null;
    let secondaryMs: number | null = null;
    let primaryRes: MatchedStreamResult | null = null;
    let secondaryRes: MatchedStreamResult | null = null;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let primaryFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const finalize = (match: MatchedStreamResult | null, why: string) => {
      if (settled) return;
      settled = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (graceTimer) clearTimeout(graceTimer);
      if (primaryFallbackTimer) clearTimeout(primaryFallbackTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
      hedgeController.abort();
      const totalMs = Date.now() - hedgeStartedAt;
      const pTag = preferSaavn ? 'saavn' : 'yt';
      const sTag = preferSaavn ? 'yt' : 'saavn';
      const pStatus = !primaryDone
        ? 'pending'
        : primaryRes?.result?.url
          ? `${primaryRes.result.codec ?? '?'}/${primaryRes.result.bitrateKbps ?? '?'}k(${primaryMs}ms)`
          : `miss(${primaryMs}ms)`;
      const sStatus = !secondaryStarted
        ? 'not-started'
        : !secondaryDone
          ? 'pending'
          : secondaryRes?.result?.url
            ? `${secondaryRes.result.codec ?? '?'}/${secondaryRes.result.bitrateKbps ?? '?'}k/upg=${Boolean(secondaryRes.isVerifiedUpgrade)}(${secondaryMs}ms)`
            : `miss(${secondaryMs}ms)`;
      const chosen = match?.result
        ? `${match.result.source} ${match.result.codec ?? '?'} ${match.result.bitrateKbps ?? '?'}k`
        : 'null';
      logPlaybackDebug(
        'RESOLVE',
        `HEDGE "${track.title}" -> ${chosen} (${totalMs}ms) [${isPrewarm ? 'prewarm' : 'play'}]`,
        `why=${why} ${pTag}=${pStatus} ${sTag}=${sStatus}`,
        {
          elapsedMs: totalMs,
          primaryMs,
          secondaryMs,
          why,
          source: match?.result?.source ?? null,
          codec: match?.result?.codec ?? null,
          bitrateKbps: match?.result?.bitrateKbps ?? null,
          isPrewarm,
        }
      );
      resolve(match?.result ?? null);
    };

    const pickBest = (): { match: MatchedStreamResult | null; why: string } => {
      if (primaryRes?.result?.url && secondaryRes?.result?.url) {
        // Allow a strictly verified JioSaavn 320 kbps AAC match (exact title, artist, duration <= 5s,
        // no remix/cover modifiers) to upgrade a YouTube Opus ~140 kbps stream.
        if (
          secondaryRes.isVerifiedUpgrade &&
          secondaryRes.result.source === 'jiosaavn' &&
          (secondaryRes.result.bitrateKbps ?? 0) >= 320 &&
          (primaryRes.result.bitrateKbps ?? 0) < 240
        ) {
          return { match: secondaryRes, why: 'saavn-320-upgrade' };
        }
        if (
          primaryRes.isVerifiedUpgrade &&
          primaryRes.result.source === 'jiosaavn' &&
          (primaryRes.result.bitrateKbps ?? 0) >= 320 &&
          (secondaryRes.result.bitrateKbps ?? 0) < 240
        ) {
          return { match: primaryRes, why: 'saavn-320-primary-upgrade' };
        }
        // Otherwise NEVER let a cross-engine search result override an exact-ID match merely for bitrate.
        if (primaryRes.isExactMatch && !secondaryRes.isExactMatch) {
          return { match: primaryRes, why: 'primary-exact-over-secondary-xmatch' };
        }
        if (secondaryRes.isExactMatch && !primaryRes.isExactMatch) {
          return { match: secondaryRes, why: 'secondary-exact-over-primary-xmatch' };
        }
        return scoreQuality(secondaryRes.result) > scoreQuality(primaryRes.result) + 40
          ? { match: secondaryRes, why: 'secondary-higher-quality' }
          : { match: primaryRes, why: 'primary-kept' };
      }
      if (primaryRes?.result?.url) {
        return {
          match: primaryRes,
          why: !secondaryStarted
            ? 'primary-only-secondary-not-started'
            : !secondaryDone
              ? 'primary-won-secondary-pending'
              : 'secondary-missed-primary-fallback',
        };
      }
      if (secondaryRes?.result?.url) {
        return {
          match: secondaryRes,
          why: !primaryDone
            ? 'secondary-won-primary-pending'
            : 'primary-missed-secondary-fallback',
        };
      }
      return { match: null, why: 'both-missed' };
    };

    const scheduleGrace = (ms: number, reason: string) => {
      if (graceTimer) return;
      graceTimer = setTimeout(() => {
        const picked = pickBest();
        finalize(picked.match, `${reason}:${picked.why}`);
      }, ms);
    };

    const maybeFinish = () => {
      if (settled) return;

      if (!prioritizeQuality) {
        if (primaryRes?.result?.url) return finalize(primaryRes, 'low-quality-primary-first');
        if (secondaryRes?.result?.url && (!hasDirectPrimaryId || primaryDone || secondaryRes.isExactMatch)) {
          return finalize(secondaryRes, 'low-quality-secondary-first');
        }
      } else {
        // Primary finished with a playable URL.
        if (primaryDone && primaryRes?.result?.url) {
          // If YouTube returned a ~140k stream and JioSaavn is racing in parallel for a 320k AAC upgrade,
          // wait a tight grace window for JioSaavn to finish before accepting YouTube Opus.
          if (
            wantSaavn320Upgrade &&
            secondaryStarted &&
            !secondaryDone &&
            (primaryRes.result.bitrateKbps ?? 0) < 240
          ) {
            scheduleGrace(isPrewarm ? 1_200 : 550, 'yt-won-saavn-grace-expired');
            return;
          }
          // If primary is exact-ID and secondary can only be a search cross-match, accept immediately.
          if (primaryRes.isExactMatch && !hasDirectSecondaryId) {
            return finalize(primaryRes, 'primary-exact-no-secondary-id');
          }
          if (
            scoreQuality(primaryRes.result) >= 240 ||
            !secondaryStarted ||
            secondaryDone
          ) {
            const picked = pickBest();
            return finalize(picked.match, picked.why);
          }
          // Both sides can be exact (or both search): give secondary a brief grace window for 320k/256k.
          scheduleGrace(hasDirectSecondaryId ? 350 : 250, 'quality-grace-expired');
          return;
        }
        // Secondary finished before primary with a URL.
        if (secondaryDone && secondaryRes?.result?.url && !primaryDone) {
          // Verified JioSaavn 320k AAC upgrade wins immediately on YouTube tracks (no extra wait!).
          if (wantSaavn320Upgrade && secondaryRes.isVerifiedUpgrade) {
            return finalize(secondaryRes, 'saavn-320-upgrade-fast');
          }
          // If primary is an exact ID and still in flight, give it a tight grace window —
          // 0ms if YouTube InnerTube is already cooling down (bot-blocked), 450ms otherwise
          // when secondary is a verified JioSaavn 320k AAC match.
          if (!secondaryRes.isExactMatch && hasDirectPrimaryId) {
            if (!preferSaavn && isInnerTubeCoolingDown()) {
              return finalize(secondaryRes, 'yt-cooldown-saavn-win');
            }
            const graceMs =
              !preferSaavn &&
              secondaryRes.result.source === 'jiosaavn' &&
              (secondaryRes.result.bitrateKbps ?? 0) >= 320
                ? 450
                : 900;
            if (!primaryFallbackTimer) {
              primaryFallbackTimer = setTimeout(() => {
                if (!primaryDone && secondaryRes?.result?.url) {
                  finalize(secondaryRes, 'primary-slow-secondary-win');
                }
              }, graceMs);
            }
            return;
          }
          if (scoreQuality(secondaryRes.result) >= 240) {
            return finalize(secondaryRes, 'secondary-high-quality-fast');
          }
          // When JioSaavn is primary (e.g. YouTube finished first at ~250–350ms), wait long enough
          // for JioSaavn 320 kbps AAC search to finish instead of aborting it after 300ms.
          const secondaryGraceMs = preferSaavn
            ? (isPrewarm ? 2_000 : 900)
            : 300;
          scheduleGrace(secondaryGraceMs, 'secondary-grace-expired');
          return;
        }
      }

      if (primaryDone && (!secondaryStarted || secondaryDone)) {
        const picked = pickBest();
        finalize(picked.match, picked.why);
      }
    };

    const startSecondary = () => {
      if (settled || secondaryStarted) return;
      secondaryStarted = true;
      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
        hedgeTimer = null;
      }
      void secondaryFn()
        .then((res) => {
          secondaryRes = res;
        })
        .catch(() => {
          secondaryRes = null;
        })
        .finally(() => {
          secondaryMs = Date.now() - hedgeStartedAt;
          secondaryDone = true;
          maybeFinish();
        });
    };

    // Fire secondary at 0ms when:
    // - secondary has a direct ID and we want high quality, OR
    // - we want automatic JioSaavn 320k AAC upgrade on YouTube tracks, OR
    // - primary is YouTube while InnerTube is cooling down.
    const hedgeDelayMs =
      (hasDirectSecondaryId && prioritizeQuality) ||
      wantSaavn320Upgrade ||
      (!preferSaavn && isInnerTubeCoolingDown())
        ? 0
        : prioritizeQuality
          ? 350
          : 250;
    if (hedgeDelayMs === 0) {
      startSecondary();
    } else {
      hedgeTimer = setTimeout(startSecondary, hedgeDelayMs);
    }

    void primaryFn()
      .then((res) => {
        primaryRes = res;
      })
      .catch(() => {
        primaryRes = null;
      })
      .finally(() => {
        primaryMs = Date.now() - hedgeStartedAt;
        primaryDone = true;
        if (!primaryRes?.result?.url && !secondaryStarted) {
          startSecondary();
        }
        maybeFinish();
      });
  });
}

/**
 * Resolves the best playable audio (or video) stream for a Track.
 * Shares in-flight promises across concurrent callers for the same track/quality.
 */
export async function resolveStreamForTrack(
  track: Track,
  opts: ResolveStreamOptions = {}
): Promise<StreamResult | null> {
  if (!track) return null;
  if (opts.signal?.aborted) return null;
  const quality: StreamingQuality = opts.preferredQuality ?? 'very_high';
  const isVideo = Boolean(opts.isVideo);
  const preferAac = Boolean(opts.preferAac);
  const flacMode = !isVideo && Boolean(opts.flacEnabled || quality === 'lossless');

  // 1. Local URI (0ms)
  if (track.isLocal && track.localUri) {
    return {
      url: track.localUri,
      source: 'local',
      durationSec: track.durationSec,
    };
  }

  // 2. Offline download cache hook
  if (opts.getOfflineUri) {
    try {
      const offlineUri = await opts.getOfflineUri(track);
      if (opts.signal?.aborted) return null;
      if (offlineUri) {
        return {
          url: offlineUri,
          source: 'local',
          durationSec: track.durationSec,
        };
      }
    } catch {
      // Ignore offline hook errors and continue waterfall
    }
  }

  // 3. LRU memory cache (0ms)
  const cacheKey = buildCacheKey(track, quality, isVideo, flacMode, preferAac);
  if (!opts.bypassCache) {
    const cached = getFromCache(cacheKey);
    if (cached) {
      if (!opts.isPrewarm) {
        logPlaybackDebug(
          'RESOLVE',
          `CACHE HIT "${track.title}"`,
          `${cached.source} ${cached.codec ?? '?'} ${cached.bitrateKbps ?? '?'}kbps`,
          { cacheHit: true, source: cached.source, bitrateKbps: cached.bitrateKbps ?? null }
        );
      }
      return cached;
    }

    // 4. In-flight deduplication (never tie one caller's abort to another caller's shared promise).
    const existing = inFlightResolutions.get(cacheKey);
    if (existing) {
      return raceWithAbort(existing, opts.signal);
    }
  }

  const runPromise = (async (): Promise<StreamResult | null> => {
    if (isVideo) {
      const videoMatch = await resolveViaYouTube(track, quality, true);
      if (videoMatch?.result) putInCache(cacheKey, videoMatch.result);
      return videoMatch?.result ?? null;
    }

    // 5. Lossless FLAC mode — race FLAC IN PARALLEL with the standard resolver so a slow/401'd
    // FLAC host never blocks playback for 12s before YouTube/JioSaavn even starts.
    if (flacMode) {
      // Ensure cold-start AsyncStorage hydration finishes before checking session status.
      if (!getLiveMonochromeSession()) {
        await hydrateMonochromeSession().catch(() => null);
      }
      const raceStartedAt = Date.now();
      const flacTimeoutMs = opts.flacTimeoutMs ?? (opts.isPrewarm ? 8_000 : 5_500);
      const registry = new FlacStreamRegistry({
        monochromeUrl: opts.monochromeUrl,
        timeoutMs: flacTimeoutMs,
        isPrewarm: Boolean(opts.isPrewarm),
      });

      const stdController = new AbortController();
      let stdElapsedMs: number | null = null;
      let flacElapsedMs: number | null = null;
      const flacPromise = registry
        .resolve(track)
        .catch(() => null)
        .then((res) => {
          flacElapsedMs = Date.now() - raceStartedAt;
          return res;
        });
      const standardPromise = resolveStandardHedged(
        track,
        opts,
        quality,
        cacheKey,
        stdController.signal
      )
        .catch(() => null)
        .then((res) => {
          stdElapsedMs = Date.now() - raceStartedAt;
          return res;
        });

      // Don't stall cold song picks for 2.6s waiting for slow/dead FLAC hosts once standard
      // (YT/Saavn) has already resolved — give FLAC a tight 650ms grace after standard wins.
      const winner = await new Promise<{
        flac: StreamResult | null;
        std: StreamResult | null;
        raceReason: string;
      }>(
        (resolve) => {
          let done = false;
          let flacRes: StreamResult | null = null;
          let stdRes: StreamResult | null = null;
          let flacDone = false;
          let stdDone = false;
          let graceAfterStd: ReturnType<typeof setTimeout> | null = null;
          const hardCap = setTimeout(() => finish('hard-cap'), flacTimeoutMs);

          const finish = (raceReason: string) => {
            if (done) return;
            done = true;
            clearTimeout(hardCap);
            if (graceAfterStd) clearTimeout(graceAfterStd);
            resolve({ flac: flacRes, std: stdRes, raceReason });
          };

          void flacPromise.then((res) => {
            flacRes = res;
            flacDone = true;
            if (isTrueFlac(res) && res?.url) return finish('flac-win');
            if (stdDone) return finish(res?.url ? 'compare-lossy' : 'std-after-flac-miss');
          });

          void standardPromise.then((res) => {
            stdRes = res;
            stdDone = true;
            if (flacDone) return finish(flacRes?.url ? 'compare-lossy' : 'std-after-flac-miss');
            if (res?.url && !opts.isPrewarm && !graceAfterStd) {
              // If Monochrome session is verified & active, wait up to 3.5s so cold picks
              // catch ~2.9–3.8s FLAC hits; otherwise don't stall behind an unverified host.
              const hasActiveMonoSession = Boolean(getLiveMonochromeSession());
              if (!hasActiveMonoSession) {
                finish('std-no-session');
                return;
              }
              graceAfterStd = setTimeout(() => finish('std-after-grace'), 3_500);
            }
          });
        }
      );

      const totalRaceMs = Date.now() - raceStartedAt;
      const flacWaitMs =
        stdElapsedMs !== null ? Math.max(0, totalRaceMs - stdElapsedMs) : 0;

      // Only let a non-FLAC Monochrome stream win if it actually beats standard by quality score.
      const flacCandidate = winner.flac?.url ? winner.flac : null;
      const stdCandidate = winner.std?.url ? winner.std : null;
      const flacBeatsStd =
        Boolean(flacCandidate) &&
        (isTrueFlac(flacCandidate) ||
          !stdCandidate ||
          scoreQuality(flacCandidate!) >= scoreQuality(stdCandidate));

      if (flacCandidate && flacBeatsStd) {
        stdController.abort();
        if (!opts.isPrewarm) {
          const monoTag =
            flacCandidate.codec === 'aac'
              ? 'monochrome-aac'
              : flacCandidate.codec === 'mp3'
                ? 'monochrome-mp3'
                : 'flac';
          logPlaybackDebug(
            'RESOLVE',
            `FLAC RACE "${track.title}" -> ${monoTag} (${totalRaceMs}ms)`,
            `reason=${winner.raceReason} std=${stdElapsedMs ?? '?'}ms flac=${flacElapsedMs ?? '?'}ms flacWait=${flacWaitMs}ms`,
            {
              elapsedMs: totalRaceMs,
              stdElapsedMs,
              flacElapsedMs,
              flacWaitMs,
              raceReason: winner.raceReason,
              source: 'flac',
              codec: flacCandidate.codec ?? 'flac',
            }
          );
        }
        putInCache(cacheKey, flacCandidate);
        return flacCandidate;
      }

      const fallback = stdCandidate ?? (await standardPromise);
      const finalMs = Date.now() - raceStartedAt;
      if (fallback?.url) {
        if (!opts.isPrewarm) {
          logPlaybackDebug(
            'RESOLVE',
            `FLAC RACE "${track.title}" -> ${fallback.source} (${finalMs}ms)`,
            `reason=${winner.raceReason} std=${stdElapsedMs ?? '?'}ms flac=${flacElapsedMs ?? '?'}ms flacWait=${flacWaitMs}ms`,
            {
              elapsedMs: finalMs,
              stdElapsedMs,
              flacElapsedMs,
              flacWaitMs,
              raceReason: winner.raceReason,
              source: fallback.source,
            }
          );
        }
        // Do not poison the :flac cache for 4h if Monochrome session wasn't active yet.
        const fallbackCacheKey =
          winner.raceReason === 'std-no-session'
            ? buildCacheKey(track, quality, isVideo, false, preferAac)
            : cacheKey;
        putInCache(fallbackCacheKey, fallback);
        return fallback;
      }
      if (!opts.isPrewarm) {
        logPlaybackDebug(
          'ERROR',
          `FLAC RACE NULL "${track.title}" (${finalMs}ms)`,
          `reason=${winner.raceReason} std=${stdElapsedMs ?? '?'}ms flac=${flacElapsedMs ?? '?'}ms`
        );
      }
      return null;
    }

    // 6. Standard hedged YouTube <-> JioSaavn resolution
    const resolveStart = Date.now();
    const winner = await resolveStandardHedged(track, opts, quality, cacheKey);
    const elapsed = Date.now() - resolveStart;
    if (winner?.url) {
      if (!opts.isPrewarm) {
        logPlaybackDebug(
          'RESOLVE',
          `"${track.title}" -> ${winner.source} (${elapsed}ms)`,
          `${winner.codec ?? '?'} ${winner.bitrateKbps ?? '?'}kbps preferAac=${Boolean(opts.preferAac)} dur=${winner.durationSec ?? 0}s`,
          {
            elapsedMs: elapsed,
            cacheHit: false,
            source: winner.source,
            codec: winner.codec ?? null,
            bitrateKbps: winner.bitrateKbps ?? null,
          }
        );
      }
      putInCache(cacheKey, winner);
      return winner;
    }

    if (!opts.isPrewarm) {
      logPlaybackDebug(
        'ERROR',
        `RESOLVE NULL "${track.title}" (${elapsed}ms)`,
        `src=${track.source} id=${track.id} preferAac=${Boolean(opts.preferAac)}`
      );
    }
    return null;
  })();

  if (!opts.bypassCache) {
    inFlightResolutions.set(cacheKey, runPromise);
  }

  try {
    return await raceWithAbort(runPromise, opts.signal);
  } finally {
    if (!opts.bypassCache && inFlightResolutions.get(cacheKey) === runPromise) {
      inFlightResolutions.delete(cacheKey);
    }
  }
}

/**
 * Convenience helper resolving a music video stream for Video Mode / Fullscreen Video.
 */
export async function resolveVideoStreamForTrack(
  track: Track,
  opts: Omit<ResolveStreamOptions, 'isVideo'> = {}
): Promise<StreamResult | null> {
  return resolveStreamForTrack(track, { ...opts, isVideo: true });
}

/**
 * Warms the LRU stream cache for a track in the background without blocking playback.
 * Safe to call fire-and-forget for Next / Previous queue items; deduplicates with active requests.
 */
export function prewarmStream(
  track: Track | null | undefined,
  opts: Omit<ResolveStreamOptions, 'bypassCache' | 'isPrewarm'> = {}
): Promise<StreamResult | null> {
  if (!track || (track.isLocal && track.localUri)) {
    return Promise.resolve(null);
  }
  const cached = getCachedStreamForTrack(track, opts);
  if (cached) return Promise.resolve(cached);
  return resolveStreamForTrack(track, { ...opts, isPrewarm: true }).catch(() => null);
}

/**
 * Warms a small batch of upcoming/previous tracks with bounded concurrency (max 2)
 * so Next and Previous resolve in 0ms from cache without saturating the network radio.
 */
export async function prewarmStreams(
  tracks: Array<Track | null | undefined>,
  opts: Omit<ResolveStreamOptions, 'bypassCache' | 'isPrewarm'> = {},
  concurrency: number = 2
): Promise<void> {
  const unique: Track[] = [];
  const seen = new Set<string>();
  for (const t of tracks) {
    if (!t || (t.isLocal && t.localUri)) continue;
    const idKey = `${t.source}:${t.id}`;
    if (seen.has(idKey)) continue;
    seen.add(idKey);
    if (getCachedStreamForTrack(t, opts)) continue;
    unique.push(t);
  }
  if (unique.length === 0) return;

  const workerCount = Math.max(1, Math.min(concurrency, unique.length));
  let cursor = 0;
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < unique.length) {
      const idx = cursor++;
      await prewarmStream(unique[idx], opts);
    }
  });
  await Promise.all(workers);
}
