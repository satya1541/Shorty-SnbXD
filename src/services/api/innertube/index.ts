/**
 * InnerTube API facade for YouTube & YouTube Music.
 * Faithfully ports YumaPlayer's PlayerWatchNextOps.kt and 17-client stream resolution ladder.
 */

import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import type {
  Album,
  Artist,
  BrowseEndpoint,
  NextResult,
  Playlist,
  RelatedPage,
  StreamingQuality,
  StreamResult,
  WatchEndpoint,
} from '@/types/music';
import { cleanVideoId, fetchWithTimeout, isValidVideoId } from '../utils';
import {
  buildClientContext,
  buildClientHeaders,
  DEFAULT_LOCALE,
  DEFAULT_STREAM_CLIENT_LADDER,
  getClientApiUrl,
  getInnerTubeAuth,
  hasLoginCookie,
  INNERTUBE_CLIENTS,
  setInnerTubeAuth,
  type InnerTubeClientKey,
  type InnerTubeLocale,
} from './clients';
import {
  parseAccountInfoResponse,
  parseAlbumResponse,
  parseArtistResponse,
  parseChartsResponse,
  parseExploreResponse,
  parseHomeResponse,
  parseLibraryPlaylistsResponse,
  parseLyricsBrowseText,
  parseMoodsAndGenresResponse,
  parseNextResponse,
  parsePlaylistResponse,
  parseRelatedResponse,
  parseSearchResponse,
  parseSearchSuggestions,
  type InnerTubeAccountInfo,
  type InnerTubeChartsPage,
  type InnerTubeExplorePage,
  type InnerTubeHomePage,
  type InnerTubeSearchFilter,
  type InnerTubeSearchResults,
} from './parsers';

export * from './clients';
export * from './parsers';

const SEARCH_FILTER_PARAMS: Record<InnerTubeSearchFilter, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  playlists: 'EgWKAQIoAWoKEAkQChAFEAMQBA%3D%3D',
};

const VISITOR_TTL_MS = 24 * 60 * 60 * 1000;
const CLIENT_HTTP400_COOLDOWN_MS = 10 * 60 * 1000;
const VISIONOS_HTTP400_COOLDOWN_MS = 60 * 1000;
const CLIENT_LOGIN_COOLDOWN_MS = 2 * 60 * 1000;
const CLIENT_UNPLAYABLE_COOLDOWN_MS = 10 * 60 * 1000;
const STREAM_MISS_TTL_MS = 15 * 1000;
const PRIMARY_STREAM_CLIENTS: readonly InnerTubeClientKey[] = ['VISIONOS'];

let cachedVisitorData: string | null = null;
let visitorDataExpiresAt = 0;
let visitorDataInFlight: Promise<string> | null = null;
let cachedAnonVisitorData: string | null = null;
let anonVisitorDataExpiresAt = 0;
let anonVisitorDataInFlight: Promise<string> | null = null;
let lastAuthCookieSnapshot: string | null = null;
let activeLocale: InnerTubeLocale = { ...DEFAULT_LOCALE };

const clientCooldownUntil = new Map<InnerTubeClientKey, number>();
const consecutiveLoginRequired = new Map<InnerTubeClientKey, number>();
const inFlightStreamResolves = new Map<string, Promise<StreamResult | null>>();
const streamMissUntil = new Map<string, number>();

function syncAuthStateCache(cookie: string | null): void {
  if (cookie !== lastAuthCookieSnapshot) {
    lastAuthCookieSnapshot = cookie;
    cachedVisitorData = null;
    visitorDataExpiresAt = 0;
    clientCooldownUntil.clear();
    consecutiveLoginRequired.clear();
    streamMissUntil.clear();
  }
}

export function isInnerTubeCoolingDown(): boolean {
  return PRIMARY_STREAM_CLIENTS.every((k) => isClientCoolingDown(k));
}

function isClientCoolingDown(key: InnerTubeClientKey): boolean {
  const until = clientCooldownUntil.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    clientCooldownUntil.delete(key);
    return false;
  }
  return true;
}

function markClientSuccess(key: InnerTubeClientKey): void {
  clientCooldownUntil.delete(key);
  consecutiveLoginRequired.delete(key);
}

function markClientFailure(
  key: InnerTubeClientKey,
  httpStatus: number,
  playabilityStatus: string,
  hasVisitorData: boolean,
  reason: string = ''
): void {
  if (httpStatus === 400 || httpStatus === 403) {
    const cooldownMs =
      key === 'VISIONOS' && httpStatus === 400
        ? VISIONOS_HTTP400_COOLDOWN_MS
        : CLIENT_HTTP400_COOLDOWN_MS;
    clientCooldownUntil.set(key, Date.now() + cooldownMs);
    return;
  }
  const lowerReason = reason.toLowerCase();
  if (
    playabilityStatus === 'LOGIN_REQUIRED' ||
    (playabilityStatus === 'UNPLAYABLE' && lowerReason.includes('not a bot'))
  ) {
    // Don't penalize VISIONOS when visitorData simply wasn't fetched yet.
    if (key === 'VISIONOS' && !hasVisitorData) return;
    const count = (consecutiveLoginRequired.get(key) ?? 0) + 1;
    consecutiveLoginRequired.set(key, count);
    if (count >= 2) {
      clientCooldownUntil.set(key, Date.now() + CLIENT_LOGIN_COOLDOWN_MS);
    }
    return;
  }
  if (
    playabilityStatus === 'UNPLAYABLE' &&
    (lowerReason.includes('page needs to be reloaded') ||
      (key === 'ANDROID_TESTSUITE' && lowerReason.includes('not available')))
  ) {
    clientCooldownUntil.set(key, Date.now() + CLIENT_UNPLAYABLE_COOLDOWN_MS);
  }
}

export function setInnerTubeLocale(locale: Partial<InnerTubeLocale>): void {
  activeLocale = {
    hl: locale.hl?.trim() || activeLocale.hl,
    gl: locale.gl?.trim().toUpperCase() || activeLocale.gl,
  };
}

export function getInnerTubeLocale(): InnerTubeLocale {
  return { ...activeLocale };
}

function sanitizeErrorBody(raw: string): string {
  const compact = raw.replace(/\s+/g, ' ').trim();
  const redacted = compact.replace(
    /("(?:cookie|authorization|sapisid|visitorData|access_token|token)"\s*:\s*)"[^"]*"/gi,
    '$1"[redacted]"'
  );
  return redacted.slice(0, 250);
}

async function fetchAnonymousSwVisitorData(force: boolean = false): Promise<string> {
  const now = Date.now();
  if (!force && cachedAnonVisitorData && now < anonVisitorDataExpiresAt) {
    return cachedAnonVisitorData;
  }
  if (!force && anonVisitorDataInFlight) {
    return anonVisitorDataInFlight;
  }

  const fetchPromise = (async (): Promise<string> => {
    try {
      const res = await fetchWithTimeout(
        'https://www.youtube.com/sw.js_data',
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          },
        },
        3_500
      );
      if (res.ok) {
        const text = await res.text();
        const jsonStr = text.replace(/^\)\]\}'\s*/, '');
        const parsed = JSON.parse(jsonStr) as unknown[];
        const p0 = parsed?.[0] as unknown[] | undefined;
        const p2 = p0?.[2] as unknown[] | undefined;
        const p0b = p2?.[0] as unknown[] | undefined;
        const p0c = p0b?.[0] as unknown[] | undefined;
        const visitor = p0c?.[13];
        if (typeof visitor === 'string' && visitor.length > 20) {
          cachedAnonVisitorData = visitor;
          anonVisitorDataExpiresAt = Date.now() + VISITOR_TTL_MS;
          return visitor;
        }
      }
    } catch {
      // Fall through to homepage scrape
    }

    try {
      const res = await fetchWithTimeout(
        'https://www.youtube.com/',
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          },
        },
        3_500
      );
      if (res.ok) {
        const html = await res.text();
        const match = html.match(/"VISITOR_DATA":"([^"]+)"/);
        if (match?.[1] && match[1].length > 20) {
          cachedAnonVisitorData = match[1];
          anonVisitorDataExpiresAt = Date.now() + VISITOR_TTL_MS;
          return match[1];
        }
      }
    } catch {
      // Keep previous cached value if any
    }

    return cachedAnonVisitorData ?? '';
  })();

  anonVisitorDataInFlight = fetchPromise;
  try {
    return await fetchPromise;
  } finally {
    if (anonVisitorDataInFlight === fetchPromise) {
      anonVisitorDataInFlight = null;
    }
  }
}

async function postInnerTubeWithStatus<T = unknown>(
  clientKey: InnerTubeClientKey,
  endpoint: string,
  body: Record<string, unknown>,
  opts?: {
    timeoutMs?: number;
    setLogin?: boolean;
    embedVideoId?: string | null;
    signal?: AbortSignal;
    localeOverride?: InnerTubeLocale;
    visitorDataOverride?: string | null;
    minimalHeaders?: boolean;
  }
): Promise<{ status: number; data: T | null; errorBody?: string }> {
  const client = INNERTUBE_CLIENTS[clientKey];
  if (!client) return { status: 0, data: null };
  const auth = getInnerTubeAuth();
  const setLogin = opts?.setLogin ?? (client.loginSupported && hasLoginCookie(auth.cookie));
  const visitorData =
    opts?.visitorDataOverride !== undefined ? opts.visitorDataOverride : auth.visitorData;
  const url = getClientApiUrl(client, endpoint);
  const headers = buildClientHeaders(client, {
    setLogin,
    visitorData,
    minimalHeaders: opts?.minimalHeaders,
  });
  const payload = {
    context: buildClientContext(client, {
      locale: opts?.localeOverride ?? activeLocale,
      visitorData,
      dataSyncId: setLogin ? auth.dataSyncId : null,
      embedVideoId: opts?.embedVideoId,
      includeLogin: setLogin,
    }),
    ...body,
  };

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        ...(opts?.signal ? { signal: opts.signal } : {}),
      },
      opts?.timeoutMs ?? 9_000
    );
    if (!res.ok) {
      let errorBody: string | undefined;
      if (res.status === 400 || res.status === 403) {
        try {
          const text = await res.text();
          if (text) errorBody = sanitizeErrorBody(text);
        } catch {
          // Ignore body read error
        }
      }
      return { status: res.status, data: null, errorBody };
    }
    return { status: res.status, data: (await res.json()) as T };
  } catch {
    return { status: 0, data: null };
  }
}

async function postInnerTube<T = unknown>(
  clientKey: InnerTubeClientKey,
  endpoint: string,
  body: Record<string, unknown>,
  opts?: {
    timeoutMs?: number;
    setLogin?: boolean;
    embedVideoId?: string | null;
    signal?: AbortSignal;
  }
): Promise<T | null> {
  const { data } = await postInnerTubeWithStatus<T>(clientKey, endpoint, body, opts);
  return data;
}

interface RawStreamingFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  bitrate?: number;
  averageBitrate?: number;
  audioSampleRate?: string | number;
  approxDurationMs?: string | number;
  qualityLabel?: string;
  width?: number;
  height?: number;
  signatureCipher?: string;
  cipher?: string;
}

function parseCodec(mimeType?: string): string | undefined {
  if (!mimeType) return undefined;
  const m = mimeType.match(/codecs="([^"]+)"/i);
  return m?.[1];
}

function audioFormatScore(f: RawStreamingFormat): number {
  const kbps = (f.averageBitrate ?? f.bitrate ?? 0) / 1000;
  // Explicit YouTube Music highest-quality tiers first
  if (f.itag === 774) return 10_000 + kbps; // Opus ~256 kbps
  if (f.itag === 141) return 9_500 + kbps; // AAC ~256 kbps
  if (f.itag === 328 || f.itag === 380 || f.itag === 325 || f.itag === 258 || f.itag === 256) {
    return 9_000 + kbps;
  }
  if (f.itag === 251) return 8_000 + kbps; // Opus ~160 kbps
  if (f.itag === 140) return 6_000 + kbps; // AAC ~128 kbps
  if (f.itag === 250) return 4_000 + kbps;
  if (f.itag === 249) return 2_000 + kbps;
  if (f.itag === 139) return 1_000 + kbps;
  if (f.itag === 599 || f.itag === 600) return 500 + kbps; // Ultralow ~32–35 kbps
  // Any other audio stream ranked strictly below itag 140 (6_000) so unknown/low streams never beat 128 kbps AAC
  const isOpus = typeof f.mimeType === 'string' && f.mimeType.toLowerCase().includes('opus');
  return 5_000 + kbps + (isOpus ? 15 : 0);
}

function pickAudioFormat(
  formats: RawStreamingFormat[],
  preferredQuality: StreamingQuality,
  preferAac: boolean = false
): RawStreamingFormat | null {
  // Only select directly playable URLs (skip ciphered URLs without signature)
  const audioOnly = formats.filter((f) => {
    if (!f?.url || typeof f.url !== 'string') return false;
    if (f.signatureCipher || f.cipher) return false;
    return (
      (typeof f.mimeType === 'string' && f.mimeType.startsWith('audio/')) ||
      f.itag === 774 ||
      f.itag === 141 ||
      f.itag === 328 ||
      f.itag === 325 ||
      f.itag === 380 ||
      f.itag === 258 ||
      f.itag === 256 ||
      f.itag === 251 ||
      f.itag === 140 ||
      f.itag === 250 ||
      f.itag === 249 ||
      f.itag === 139
    );
  });

  if (audioOnly.length === 0) return null;

  if (preferAac) {
    const aacOnly = audioOnly.filter(
      (f) =>
        f.itag === 141 ||
        f.itag === 140 ||
        f.itag === 139 ||
        (typeof f.mimeType === 'string' && f.mimeType.toLowerCase().includes('mp4'))
    );
    if (aacOnly.length === 0) return null;
    aacOnly.sort((a, b) => audioFormatScore(b) - audioFormatScore(a));
    return aacOnly[0] ?? null;
  }

  if (preferredQuality === 'low') {
    const low =
      audioOnly.find((f) => f.itag === 249) ??
      audioOnly.find((f) => f.itag === 139) ??
      audioOnly.find((f) => f.itag === 250);
    if (low) return low;
  }

  if (preferredQuality === 'medium') {
    const med =
      audioOnly.find((f) => f.itag === 250) ??
      audioOnly.find((f) => f.itag === 140);
    if (med) return med;
  }

  // High / very_high / lossless: always pick the true highest-quality stream (774 > 141 > 251 > 140)
  audioOnly.sort((a, b) => audioFormatScore(b) - audioFormatScore(a));
  return audioOnly[0] ?? null;
}

function pickVideoFormat(formats: RawStreamingFormat[]): RawStreamingFormat | null {
  const muxed = formats.filter(
    (f) =>
      typeof f?.url === 'string' &&
      !f.signatureCipher &&
      !f.cipher &&
      typeof f.mimeType === 'string' &&
      f.mimeType.startsWith('video/mp4') &&
      f.mimeType.includes('mp4a')
  );
  if (muxed.length > 0) {
    muxed.sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
    return muxed[0];
  }
  const anyVideo = formats.filter(
    (f) =>
      typeof f?.url === 'string' &&
      !f.signatureCipher &&
      !f.cipher &&
      typeof f.mimeType === 'string' &&
      f.mimeType.startsWith('video/')
  );
  if (anyVideo.length > 0) {
    anyVideo.sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
    return anyVideo[0];
  }
  return null;
}

function buildClientLadder(loggedIn: boolean): InnerTubeClientKey[] {
  const ordered: InnerTubeClientKey[] = [];
  const push = (k: InnerTubeClientKey) => {
    if (!ordered.includes(k)) ordered.push(k);
  };
  // ANDROID / IOS / ANDROID_VR return HTTP 403 on ExoPlayer open-ended `Range: bytes=0-` reads
  // (only bounded small chunks pass). VISIONOS returns HTTP 200/206 for full streams, seeks, AND HLS.
  push('VISIONOS');
  if (loggedIn) {
    push('ANDROID_MUSIC');
    push('IOS_MUSIC');
  } else {
    push('IOS_MUSIC');
    push('ANDROID_MUSIC');
  }
  for (const key of DEFAULT_STREAM_CLIENT_LADDER) push(key);

  // Move cooling-down clients to the back instead of dropping them entirely.
  const healthy: InnerTubeClientKey[] = [];
  const cooling: InnerTubeClientKey[] = [];
  for (const key of ordered) {
    if (isClientCoolingDown(key)) cooling.push(key);
    else healthy.push(key);
  }
  return [...healthy, ...cooling];
}

function parseExpiresAtFromUrl(url: string): number | undefined {
  const match = url.match(/[?&]expire=(\d+)/);
  if (!match?.[1]) return undefined;
  const sec = parseInt(match[1], 10);
  return Number.isFinite(sec) ? sec * 1000 : undefined;
}

export const InnerTube = {
  /**
   * Fetches and caches YouTube visitorData via `sw.js_data` with HTML regex fallback.
   * Deduplicates concurrent calls so parallel home/search/stream calls share one fetch.
   */
  async ensureVisitorData(force: boolean = false): Promise<string> {
    const now = Date.now();
    const existingAuth = getInnerTubeAuth();
    if (!force && cachedVisitorData && now < visitorDataExpiresAt) {
      return cachedVisitorData;
    }
    if (!force && existingAuth.visitorData) {
      cachedVisitorData = existingAuth.visitorData;
      visitorDataExpiresAt = now + VISITOR_TTL_MS;
      return existingAuth.visitorData;
    }
    if (!force && visitorDataInFlight) {
      return visitorDataInFlight;
    }

    const fetchPromise = (async (): Promise<string> => {
      // Primary: sw.js_data (~1KB)
      try {
        const res = await fetchWithTimeout(
          'https://www.youtube.com/sw.js_data',
          {
            headers: {
              'User-Agent': INNERTUBE_CLIENTS.WEB.userAgent,
            },
          },
          2_800
        );
        if (res.ok) {
          const text = await res.text();
          const jsonStr = text.replace(/^\)\]\}'\s*/, '');
          const parsed = JSON.parse(jsonStr) as unknown[];
          const p0 = parsed?.[0] as unknown[] | undefined;
          const p2 = p0?.[2] as unknown[] | undefined;
          const p0b = p2?.[0] as unknown[] | undefined;
          const p0c = p0b?.[0] as unknown[] | undefined;
          const visitor = p0c?.[13];
          if (typeof visitor === 'string' && visitor.length > 20) {
            cachedVisitorData = visitor;
            visitorDataExpiresAt = Date.now() + VISITOR_TTL_MS;
            setInnerTubeAuth({ visitorData: visitor });
            return visitor;
          }
        }
      } catch {
        // Fall through to HTML scrape
      }

      // Fallback: homepage HTML regex
      try {
        const res = await fetchWithTimeout(
          'https://www.youtube.com/',
          {
            headers: {
              'User-Agent': INNERTUBE_CLIENTS.WEB.userAgent,
            },
          },
          2_800
        );
        if (res.ok) {
          const html = await res.text();
          const match = html.match(/"VISITOR_DATA":"([^"]+)"/);
          if (match?.[1] && match[1].length > 20) {
            cachedVisitorData = match[1];
            visitorDataExpiresAt = Date.now() + VISITOR_TTL_MS;
            setInnerTubeAuth({ visitorData: match[1] });
            return match[1];
          }
        }
      } catch {
        // Return empty string gracefully
      }

      return cachedVisitorData ?? '';
    })();

    visitorDataInFlight = fetchPromise;
    try {
      return await fetchPromise;
    } finally {
      if (visitorDataInFlight === fetchPromise) {
        visitorDataInFlight = null;
      }
    }
  },

  async search(
    query: string,
    filter?: InnerTubeSearchFilter,
    continuation?: string
  ): Promise<InnerTubeSearchResults> {
    const empty: InnerTubeSearchResults = {
      songs: [],
      videos: [],
      albums: [],
      artists: [],
      playlists: [],
      continuation: null,
    };
    const trimmed = query.trim();
    if (!trimmed && !continuation) return empty;

    await this.ensureVisitorData();
    const body: Record<string, unknown> = continuation
      ? { continuation }
      : {
        query: trimmed,
        ...(filter ? { params: SEARCH_FILTER_PARAMS[filter] } : {}),
      };
    const data = await postInnerTube('WEB_REMIX', 'search', body);
    return parseSearchResponse(data);
  },

  async getSearchSuggestions(query: string): Promise<string[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    // Primary: InnerTube Music search suggestions
    const data = await postInnerTube('WEB_REMIX', 'music/get_search_suggestions', {
      input: trimmed,
    });
    const suggestions = parseSearchSuggestions(data);
    if (suggestions.length > 0) return suggestions;

    // Fallback: Google Suggest YouTube client
    try {
      const url = `https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&q=${encodeURIComponent(trimmed)}`;
      const res = await fetchWithTimeout(url, {}, 3_500);
      if (!res.ok) return [];
      const text = await res.text();
      const match = text.match(/\[.*\]/s);
      if (!match) return [];
      const parsed = JSON.parse(match[0]) as unknown[];
      const list = Array.isArray(parsed[1]) ? parsed[1] : [];
      return list
        .map((entry) => (Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : ''))
        .filter(Boolean)
        .slice(0, 10);
    } catch {
      return [];
    }
  },

  async home(params?: string, continuation?: string): Promise<InnerTubeHomePage> {
    await this.ensureVisitorData();
    const body: Record<string, unknown> = continuation
      ? { continuation }
      : { browseId: 'FEmusic_home', ...(params ? { params } : {}) };
    const data = await postInnerTube('WEB_REMIX', 'browse', body);
    return parseHomeResponse(data);
  },

  async explore(): Promise<InnerTubeExplorePage> {
    await this.ensureVisitorData();
    const [exploreData, moodsData] = await Promise.all([
      postInnerTube('WEB_REMIX', 'browse', { browseId: 'FEmusic_explore' }),
      postInnerTube('WEB_REMIX', 'browse', { browseId: 'FEmusic_moods_and_genres' }),
    ]);
    const explore = parseExploreResponse(exploreData);
    explore.moodsAndGenres = parseMoodsAndGenresResponse(moodsData);
    return explore;
  },

  async browseMoodThumbnail(browseId: string, params?: string): Promise<string | null> {
    if (!browseId) return null;
    try {
      await this.ensureVisitorData();
      const data = await postInnerTube('WEB_REMIX', 'browse', {
        browseId,
        ...(params ? { params } : {}),
      });
      const parsed = parseHomeResponse(data);
      for (const shelf of parsed.shelves) {
        for (const item of shelf.items) {
          const url = item.data.thumbnailUrl;
          if (url) return url;
        }
      }
      return null;
    } catch {
      return null;
    }
  },

  async charts(countryCode: string = 'US'): Promise<InnerTubeChartsPage> {
    await this.ensureVisitorData();
    const cc = countryCode.trim().toUpperCase() || 'US';

    // Run both FEmusic_charts and WEB_MUSIC_ANALYTICS in parallel
    const analyticsQuery = new URLSearchParams({
      perspective: 'CHART_DETAILS',
      chart_params_country_code: cc,
      chart_params_chart_type: 'TRACKS',
      chart_params_period_type: 'WEEKLY',
      flags: 'MusicCharts__enable_apac_and_shorts_charts_expansion',
    }).toString();

    const [browseData, analyticsData] = await Promise.all([
      postInnerTube('WEB_REMIX', 'browse', { browseId: 'FEmusic_charts' }),
      (async () => {
        try {
          const res = await fetchWithTimeout(
            'https://charts.youtube.com/youtubei/v1/browse?prettyPrint=false',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Origin: 'https://charts.youtube.com',
                Referer: 'https://charts.youtube.com/',
                'User-Agent': INNERTUBE_CLIENTS.WEB.userAgent,
              },
              body: JSON.stringify({
                context: {
                  client: {
                    clientName: 'WEB_MUSIC_ANALYTICS',
                    clientVersion: '2.0',
                    hl: 'en',
                    gl: cc,
                  },
                },
                browseId: 'FEmusic_analytics_charts_home',
                query: analyticsQuery,
              }),
            },
            7_000
          );
          if (!res.ok) return null;
          return (await res.json()) as unknown;
        } catch {
          return null;
        }
      })(),
    ]);

    const browseCharts = parseChartsResponse(browseData);
    const analyticsCharts = parseChartsResponse(analyticsData);

    let songs = analyticsCharts.songs.length > 0 ? analyticsCharts.songs : browseCharts.songs;

    // YouTube Music now returns 403 on WEB_MUSIC_ANALYTICS and puts chart rankings
    // inside playlist cards (e.g. "Trending 20", "Top 100") under FEmusic_charts.
    // Resolve the first chart playlist automatically so Top Charts always shows real songs.
    if (songs.length === 0 && browseCharts.playlists.length > 0) {
      const primaryPlaylist = browseCharts.playlists[0];
      const plId = primaryPlaylist?.browseId ?? primaryPlaylist?.id;
      if (plId) {
        try {
          const pl = await this.playlist(plId);
          if (pl?.songs && pl.songs.length > 0) {
            songs = pl.songs;
          }
        } catch {
          // Fall through to video fallback below.
        }
      }
    }

    if (songs.length === 0 && browseCharts.videos.length > 0) {
      songs = browseCharts.videos;
    }

    return {
      songs,
      videos: browseCharts.videos,
      artists: browseCharts.artists,
      playlists: browseCharts.playlists,
      shelves: browseCharts.shelves,
    };
  },

  async artist(browseId: string): Promise<Artist | null> {
    if (!browseId) return null;
    await this.ensureVisitorData();
    const data = await postInnerTube('WEB_REMIX', 'browse', { browseId });
    return parseArtistResponse(data, browseId);
  },

  async album(browseId: string): Promise<Album | null> {
    if (!browseId) return null;
    await this.ensureVisitorData();
    const data = await postInnerTube('WEB_REMIX', 'browse', { browseId });
    return parseAlbumResponse(data, browseId);
  },

  async playlist(browseId: string): Promise<Playlist | null> {
    if (!browseId) return null;
    await this.ensureVisitorData();
    const normalized = browseId.startsWith('VL') ? browseId : `VL${browseId}`;
    const data = await postInnerTube('WEB_REMIX', 'browse', { browseId: normalized });
    return parsePlaylistResponse(data, normalized);
  },

  /**
   * Faithful port of YumaPlayer's `PlayerWatchNextOps.kt`.
   * Inspects the last entry's `automixPreviewVideoRenderer.content.automixPlaylistVideoRenderer.navigationEndpoint.watchPlaylistEndpoint`
   * and follows it to merge `songs + result.items` with a live continuation token.
   */
  async next(
    endpoint: WatchEndpoint,
    continuation?: string,
    followAutomixPreview: boolean = true
  ): Promise<NextResult> {
    await this.ensureVisitorData();
    const body: Record<string, unknown> = {
      isAudioOnly: true,
      tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
    };
    if (endpoint.videoId) body.videoId = cleanVideoId(endpoint.videoId);
    if (endpoint.playlistId) body.playlistId = endpoint.playlistId;
    if (endpoint.playlistSetVideoId) body.playlistSetVideoId = endpoint.playlistSetVideoId;
    if (typeof endpoint.index === 'number') body.index = endpoint.index;
    if (endpoint.params) body.params = endpoint.params;
    if (continuation) body.continuation = continuation;

    const data = await postInnerTube('WEB_REMIX', 'next', body);
    if (!data) {
      return {
        title: null,
        items: [],
        currentIndex: null,
        lyricsEndpoint: null,
        relatedEndpoint: null,
        continuation: null,
        endpoint,
      };
    }

    const { result, automixWatchPlaylistEndpoint } = parseNextResponse(data, endpoint);

    if (followAutomixPreview && automixWatchPlaylistEndpoint && !continuation) {
      const follow = await this.next(automixWatchPlaylistEndpoint, undefined, false);
      if (follow.items.length > 0) {
        const seen = new Set(result.items.map((t) => t.id));
        const merged = [
          ...result.items,
          ...follow.items.filter((t) => !seen.has(t.id)),
        ];
        return {
          ...follow,
          title: result.title ?? follow.title,
          items: merged,
          currentIndex: result.currentIndex ?? follow.currentIndex,
          lyricsEndpoint: result.lyricsEndpoint ?? follow.lyricsEndpoint,
          relatedEndpoint: result.relatedEndpoint ?? follow.relatedEndpoint,
          continuation: follow.continuation ?? result.continuation,
          endpoint: automixWatchPlaylistEndpoint,
        };
      }
    }

    return result;
  },

  async related(endpoint: BrowseEndpoint): Promise<RelatedPage> {
    if (!endpoint?.browseId) {
      return { songs: [], albums: [], artists: [], playlists: [] };
    }
    await this.ensureVisitorData();
    const data = await postInnerTube('WEB_REMIX', 'browse', {
      browseId: endpoint.browseId,
      ...(endpoint.params ? { params: endpoint.params } : {}),
    });
    return parseRelatedResponse(data);
  },

  async getLyricsFromBrowse(endpoint: BrowseEndpoint): Promise<string | null> {
    if (!endpoint?.browseId) return null;
    await this.ensureVisitorData();
    const data = await postInnerTube('WEB_REMIX', 'browse', {
      browseId: endpoint.browseId,
      ...(endpoint.params ? { params: endpoint.params } : {}),
    });
    return parseLyricsBrowseText(data);
  },

  /**
   * Walks the InnerTube fallback ladder in fast parallel waves to resolve a direct playable audio or video stream.
   * Deduplicates concurrent calls for the same videoId, uses tight grace windows (250ms) so a playable
   * Opus 251/AAC 140 stream never stalls behind dead clients, and aborts losing requests immediately.
   */
  async resolveStream(
    videoId: string,
    preferredQuality: StreamingQuality = 'very_high',
    isVideo: boolean = false,
    preferAac: boolean = false
  ): Promise<StreamResult | null> {
    const cleanId = cleanVideoId(videoId);
    if (!isValidVideoId(cleanId)) return null;

    const dedupeKey = `${cleanId}:${preferredQuality}:${isVideo ? 'v' : preferAac ? 'aac' : 'a'}`;
    const existing = inFlightStreamResolves.get(dedupeKey);
    if (existing) return existing;

    const missExpiry = streamMissUntil.get(dedupeKey);
    if (missExpiry && Date.now() < missExpiry) {
      logPlaybackDebug('INNERTUBE', `neg-cache skip ${cleanId}`, `retry in ${Math.round((missExpiry - Date.now()) / 1000)}s`);
      return null;
    }

    const task = (async (): Promise<StreamResult | null> => {
      const auth = getInnerTubeAuth();
      syncAuthStateCache(auth.cookie);

      let hadDefinitiveFailure = false;

      // Fetch a clean anonymous sw.js_data visitorData for VISIONOS 1.02 (never reuse WebView
      // login visitorData here, which can be cookie-bound and trigger HTTP 400 when loggedIn=true).
      let anonVisitor = cachedAnonVisitorData ?? '';
      if (!anonVisitor && !isClientCoolingDown('VISIONOS')) {
        let visTimer: ReturnType<typeof setTimeout> | null = null;
        anonVisitor = await Promise.race([
          fetchAnonymousSwVisitorData().catch(() => ''),
          new Promise<string>((resolve) => {
            visTimer = setTimeout(() => resolve(''), 2_200);
          }),
        ]);
        if (visTimer) clearTimeout(visTimer);
      }

      const refreshedAuth = getInnerTubeAuth();
      const hasVisitor = Boolean(anonVisitor || cachedVisitorData || refreshedAuth.visitorData);
      const loggedIn = hasLoginCookie(refreshedAuth.cookie);
      const ladder = buildClientLadder(loggedIn).filter((clientKey) => {
        const client = INNERTUBE_CLIENTS[clientKey];
        return Boolean(client && (!client.loginRequired || loggedIn));
      });

      const tryClient = async (
        clientKey: InnerTubeClientKey,
        timeoutMs: number,
        signal: AbortSignal
      ): Promise<StreamResult | null> => {
        const client = INNERTUBE_CLIENTS[clientKey];
        if (!client || signal.aborted) return null;

        const isVision = clientKey === 'VISIONOS';
        let { status: httpStatus, data, errorBody } = await postInnerTubeWithStatus<Record<string, unknown>>(
          clientKey,
          'player',
          isVision
            ? { videoId: cleanId }
            : { videoId: cleanId, contentCheckOk: true, racyCheckOk: true },
          {
            timeoutMs,
            setLogin: isVision ? false : client.loginSupported && loggedIn,
            embedVideoId: client.isEmbedded ? cleanId : null,
            signal,
            ...(isVision
              ? {
                localeOverride: { hl: 'en', gl: 'IN' },
                visitorDataOverride: anonVisitor || null,
                minimalHeaders: true,
              }
              : {}),
          }
        );

        // Retry VISIONOS once with a freshly fetched anonymous visitorData on HTTP 400.
        if (!data && httpStatus === 400 && isVision && !signal.aborted) {
          logPlaybackDebug(
            'INNERTUBE',
            `VISIONOS ${cleanId}: HTTP 400 (retrying fresh visitor)`,
            errorBody
          );
          const freshAnon = await fetchAnonymousSwVisitorData(true).catch(() => '');
          if (freshAnon) anonVisitor = freshAnon;
          if (!signal.aborted) {
            const retryRes = await postInnerTubeWithStatus<Record<string, unknown>>(
              clientKey,
              'player',
              { videoId: cleanId },
              {
                timeoutMs,
                setLogin: false,
                embedVideoId: null,
                signal,
                localeOverride: { hl: 'en', gl: 'IN' },
                visitorDataOverride: freshAnon || null,
                minimalHeaders: true,
              }
            );
            httpStatus = retryRes.status;
            data = retryRes.data;
            errorBody = retryRes.errorBody;
          }
        }

        if (signal.aborted) return null;
        if (!data) {
          logPlaybackDebug(
            'INNERTUBE',
            `${clientKey} ${cleanId}: HTTP ${httpStatus || 'timeout'}`,
            errorBody
          );
          if (httpStatus === 400 || httpStatus === 403) {
            // Do not poison the video-level negative cache for HTTP 400/403 client errors;
            // only put the failing client on cooldown so other clients/retries still work.
            markClientFailure(clientKey, httpStatus, '', hasVisitor);
          }
          return null;
        }
        const playability = data.playabilityStatus as Record<string, unknown> | undefined;
        const status = typeof playability?.status === 'string' ? playability.status : '';
        if (status && status !== 'OK') {
          const reason = String(playability?.reason ?? '');
          if (status === 'UNPLAYABLE' || status === 'ERROR') {
            hadDefinitiveFailure = true;
          }
          logPlaybackDebug('INNERTUBE', `${clientKey} ${cleanId}: ${status}`, reason);
          markClientFailure(clientKey, httpStatus, status, hasVisitor, reason);
          return null;
        }

        const streamingData = data.streamingData as Record<string, unknown> | undefined;
        if (!streamingData) return null;

        const hlsUrl =
          typeof streamingData.hlsManifestUrl === 'string' && streamingData.hlsManifestUrl
            ? streamingData.hlsManifestUrl
            : null;

        const rawFormats: RawStreamingFormat[] = [
          ...(Array.isArray(streamingData.formats) ? (streamingData.formats as RawStreamingFormat[]) : []),
          ...(Array.isArray(streamingData.adaptiveFormats)
            ? (streamingData.adaptiveFormats as RawStreamingFormat[])
            : []),
        ];

        if (isVideo) {
          if (hlsUrl) {
            markClientSuccess(clientKey);
            return {
              url: hlsUrl,
              videoUrl: hlsUrl,
              source: 'youtube',
              mimeType: 'application/x-mpegURL',
              isHls: true,
              expiresAt: parseExpiresAtFromUrl(hlsUrl),
              headers: { 'User-Agent': client.userAgent },
            };
          }
          const vid = pickVideoFormat(rawFormats);
          if (vid?.url) {
            markClientSuccess(clientKey);
            return {
              url: vid.url,
              videoUrl: vid.url,
              source: 'youtube',
              mimeType: vid.mimeType,
              codec: parseCodec(vid.mimeType),
              bitrateKbps: vid.bitrate ? Math.round(vid.bitrate / 1000) : undefined,
              durationSec: vid.approxDurationMs ? Math.round(Number(vid.approxDurationMs) / 1000) : undefined,
              expiresAt: parseExpiresAtFromUrl(vid.url),
              headers: { 'User-Agent': client.userAgent },
            };
          }
          return null;
        }

        const audio = pickAudioFormat(rawFormats, preferredQuality, preferAac);
        if (audio?.url) {
          markClientSuccess(clientKey);
          const fallbackBitrate =
            audio.itag === 774 || audio.itag === 141
              ? 256
              : audio.itag === 251
                ? 160
                : audio.itag === 250
                  ? 70
                  : audio.itag === 249
                    ? 50
                    : 128;
          const picked = {
            url: audio.url,
            source: 'youtube' as const,
            mimeType: audio.mimeType,
            codec:
              parseCodec(audio.mimeType) ??
              (audio.itag === 774 || audio.itag === 251 || audio.itag === 250 || audio.itag === 249
                ? 'opus'
                : 'aac'),
            bitrateKbps:
              audio.averageBitrate || audio.bitrate
                ? Math.round((audio.averageBitrate ?? audio.bitrate ?? 0) / 1000)
                : fallbackBitrate,
            sampleRate: audio.audioSampleRate ? Number(audio.audioSampleRate) : undefined,
            durationSec: audio.approxDurationMs
              ? Math.round(Number(audio.approxDurationMs) / 1000)
              : undefined,
            expiresAt: parseExpiresAtFromUrl(audio.url),
            headers: { 'User-Agent': client.userAgent },
          };
          logPlaybackDebug(
            'INNERTUBE',
            `${clientKey} OK ${cleanId} itag=${audio.itag ?? '?'}`,
            `${picked.codec} ${picked.bitrateKbps}kbps preferAac=${preferAac} dur=${picked.durationSec ?? 0}s`
          );
          return picked;
        }

        // If no direct audio format found, allow HLS manifest as last resort for audio
        if (hlsUrl && (clientKey === 'IOS' || clientKey === 'IOS_MUSIC' || clientKey === 'IPADOS' || clientKey === 'VISIONOS')) {
          markClientSuccess(clientKey);
          return {
            url: hlsUrl,
            source: 'youtube',
            mimeType: 'application/x-mpegURL',
            isHls: true,
            expiresAt: parseExpiresAtFromUrl(hlsUrl),
            headers: { 'User-Agent': client.userAgent },
          };
        }

        return null;
      };

      const wantHighest =
        !isVideo &&
        (preferredQuality === 'high' ||
          preferredQuality === 'very_high' ||
          preferredQuality === 'lossless');

      const qualityScore = (res: StreamResult): number => {
        if (res.isHls) return 50;
        const kbps = res.bitrateKbps ?? 0;
        const isOpus = (res.codec ?? res.mimeType ?? '').toLowerCase().includes('opus');
        return kbps + (isOpus ? 25 : 0);
      };

      const raceWave = (batch: InnerTubeClientKey[], timeoutMs: number): Promise<StreamResult | null> => {
        if (batch.length === 0) return Promise.resolve(null);
        const waveController = new AbortController();

        return new Promise<StreamResult | null>((resolve) => {
          let remaining = batch.length;
          let settled = false;
          let best: StreamResult | null = null;
          let graceTimer: ReturnType<typeof setTimeout> | null = null;

          const finish = (winner: StreamResult | null) => {
            if (settled) return;
            settled = true;
            if (graceTimer) clearTimeout(graceTimer);
            waveController.abort();
            resolve(winner);
          };

          for (const clientKey of batch) {
            void tryClient(clientKey, timeoutMs, waveController.signal)
              .then((res) => {
                if (settled) return;
                if (res?.url) {
                  if (!best || qualityScore(res) > qualityScore(best)) {
                    best = res;
                  }
                  const isPeak = !res.isHls && (res.bitrateKbps ?? 0) >= 240;
                  // Immediate accept for video, low/medium, or peak 240k+ audio (774/141).
                  if (!wantHighest || isPeak) {
                    finish(best);
                    return;
                  }
                  // Good direct audio (e.g. Opus 251 / AAC 140): wait at most 250ms for a 256k peer.
                  // Low bitrate / HLS: wait up to 450ms for a better peer in the same wave.
                  if (!graceTimer) {
                    const isGoodDirect = !res.isHls && (res.bitrateKbps ?? 0) >= 110;
                    graceTimer = setTimeout(() => finish(best), isGoodDirect ? 250 : 450);
                  }
                }
                remaining -= 1;
                if (remaining === 0) {
                  finish(best);
                }
              })
              .catch(() => {
                if (settled) return;
                remaining -= 1;
                if (remaining === 0) {
                  finish(best);
                }
              });
          }
        });
      };

      // Primary single-shot VISIONOS 1.02 anonymous handshake (no 3-way parallel spam that
      // triggers timeouts and wasted HTTP 400 / LOGIN_REQUIRED calls from ANDROID_MUSIC/IOS_MUSIC).
      const triedVisionFirst = !isClientCoolingDown('VISIONOS');
      if (triedVisionFirst) {
        const visionWinner = await raceWave(['VISIONOS'], 4_500);
        if (visionWinner?.url) {
          streamMissUntil.delete(dedupeKey);
          return visionWinner;
        }
        logPlaybackDebug(
          'INNERTUBE',
          `VISIONOS miss for ${cleanId}`,
          `hasVisitor=${hasVisitor} loggedIn=${loggedIn}`
        );
      }

      // Fallback pool: skip VISIONOS if we already tried it, and avoid hammering dead/cooling clients.
      const remainingPool = ladder.filter(
        (k) => (!triedVisionFirst || k !== 'VISIONOS') && !isClientCoolingDown(k)
      );
      const fallbackLimit = isInnerTubeCoolingDown() ? 3 : 9;
      const fallbackPool = remainingPool.slice(0, fallbackLimit);
      for (let i = 0; i < fallbackPool.length; i += 3) {
        const waveWinner = await raceWave(fallbackPool.slice(i, i + 3), 1_800);
        if (waveWinner?.url) {
          streamMissUntil.delete(dedupeKey);
          return waveWinner;
        }
      }

      if (hadDefinitiveFailure) {
        streamMissUntil.set(dedupeKey, Date.now() + STREAM_MISS_TTL_MS);
      }
      return null;
    })();

    inFlightStreamResolves.set(dedupeKey, task);
    try {
      return await task;
    } finally {
      if (inFlightStreamResolves.get(dedupeKey) === task) {
        inFlightStreamResolves.delete(dedupeKey);
      }
    }
  },

  async accountInfo(): Promise<InnerTubeAccountInfo | null> {
    if (!hasLoginCookie()) return null;
    const data = await postInnerTube('WEB_REMIX', 'account/account_menu', {}, { setLogin: true });
    return parseAccountInfoResponse(data);
  },

  async likeVideo(videoId: string, like: boolean | null = true): Promise<boolean> {
    const cleanId = cleanVideoId(videoId);
    if (!isValidVideoId(cleanId) || !hasLoginCookie()) return false;
    const endpoint =
      like === true ? 'like/like' : like === false ? 'like/dislike' : 'like/removelike';
    const data = await postInnerTube(
      'WEB_REMIX',
      endpoint,
      { target: { videoId: cleanId } },
      { setLogin: true }
    );
    return data !== null;
  },

  async libraryPlaylists(): Promise<Playlist[]> {
    if (!hasLoginCookie()) return [];
    const data = await postInnerTube(
      'WEB_REMIX',
      'browse',
      { browseId: 'FEmusic_liked_playlists' },
      { setLogin: true }
    );
    return parseLibraryPlaylistsResponse(data);
  },
};
