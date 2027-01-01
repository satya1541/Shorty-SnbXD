/**
 * Animated Canvas, high-resolution artwork, and artist genre enrichment API (B3).
 * Uses Spotify Canvas (via artwork.boidu.dev/canvas), ArchiveTune (artwork.boidu.dev),
 * Apple Music AMP (scraped web JWT), iTunes, and Deezer.
 */

import type { CanvasResult, Track } from '@/types/music';
import { fetchJsonWithTimeout, fetchWithTimeout, stripTitleNoise, upscaleThumbnailUrl } from './utils';

const ARCHIVETUNE_BASE_URL = 'https://artwork.boidu.dev/';
const ARCHIVETUNE_CANVAS_URL = 'https://artwork.boidu.dev/canvas';
const APPLE_AMP_BASE_URL = 'https://amp-api.music.apple.com';

const canvasCache = new Map<string, { value: CanvasResult | null; expiresAt: number }>();
const inFlightCanvas = new Map<string, Promise<CanvasResult | null>>();
const CANVAS_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedAppleToken: { value: string; expiresAtSec: number } | null = null;
let appleTokenInFlight: Promise<string | null> | null = null;
let appleTokenCooldownUntil = 0;
const APPLE_TOKEN_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

function base64UrlDecode(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  if (typeof atob === 'function') {
    return atob(padded);
  }
  return '';
}

function findAppleJwt(text: string): { value: string; expiresAtSec: number } | null {
  const re = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
  const nowSec = Math.floor(Date.now() / 1000);
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const token = match[0];
    try {
      const parts = token.split('.');
      if (parts.length !== 3) continue;
      const payload = JSON.parse(base64UrlDecode(parts[1])) as { iss?: string; exp?: number };
      if (payload.iss === 'AMPWebPlay' && typeof payload.exp === 'number' && payload.exp > nowSec + 300) {
        return { value: token, expiresAtSec: payload.exp };
      }
    } catch {
      // Skip non-JSON or malformed JWT match
    }
  }
  return null;
}

async function getAppleWebToken(rejectedToken?: string): Promise<string | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    cachedAppleToken &&
    cachedAppleToken.value !== rejectedToken &&
    cachedAppleToken.expiresAtSec > nowSec + 300
  ) {
    return cachedAppleToken.value;
  }
  if (appleTokenInFlight) return appleTokenInFlight;
  if (Date.now() < appleTokenCooldownUntil) return null;

  appleTokenInFlight = (async (): Promise<string | null> => {
    try {
      const pageRes = await fetchWithTimeout(
        'https://music.apple.com/us/new',
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        7_000
      );
      if (!pageRes.ok) {
        appleTokenCooldownUntil = Date.now() + APPLE_TOKEN_RETRY_COOLDOWN_MS;
        return null;
      }
      const html = await pageRes.text();
      const embedded = findAppleJwt(html);
      if (embedded) {
        cachedAppleToken = embedded;
        appleTokenCooldownUntil = 0;
        return embedded.value;
      }

      const scriptRe = /<script\b[^>]*\bsrc=["']([^"']+\/assets\/index[^"']*)["']/gi;
      const scriptUrls: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = scriptRe.exec(html)) !== null && scriptUrls.length < 3) {
        const raw = m[1];
        const abs = raw.startsWith('http') ? raw : `https://music.apple.com${raw.startsWith('/') ? '' : '/'}${raw}`;
        if (!scriptUrls.includes(abs)) scriptUrls.push(abs);
      }

      for (const scriptUrl of scriptUrls) {
        const sRes = await fetchWithTimeout(scriptUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }, 8_000);
        if (!sRes.ok) continue;
        const js = await sRes.text();
        const found = findAppleJwt(js);
        if (found) {
          cachedAppleToken = found;
          appleTokenCooldownUntil = 0;
          return found.value;
        }
      }
      appleTokenCooldownUntil = Date.now() + APPLE_TOKEN_RETRY_COOLDOWN_MS;
      return null;
    } catch {
      appleTokenCooldownUntil = Date.now() + APPLE_TOKEN_RETRY_COOLDOWN_MS;
      return null;
    } finally {
      appleTokenInFlight = null;
    }
  })();

  return appleTokenInFlight;
}

function isVideoUrl(url: string): boolean {
  return /\.(mp4|m3u8|webm)(\?|$)/i.test(url) || url.includes('videos/');
}

/**
 * Fetches a real 9:16 looping Spotify Canvas (.cnvs.mp4) via artwork.boidu.dev/canvas.
 */
async function fetchFromSpotifyCanvas(track: Track): Promise<CanvasResult | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const qs = new URLSearchParams({ s: title, a: artist });
  const data = await fetchJsonWithTimeout<{ trackId?: string; videoUrl?: string | null }>(
    `${ARCHIVETUNE_CANVAS_URL}?${qs.toString()}`,
    { headers: { Accept: 'application/json' } },
    7_000
  );
  const url = typeof data?.videoUrl === 'string' ? data.videoUrl.trim() : '';
  if (!url || !url.startsWith('http')) return null;
  return {
    trackId: track.id,
    url,
    provider: 'spotify',
    aspectRatio: 9 / 16,
    isVideo: isVideoUrl(url),
  };
}

async function fetchFromArchiveTune(track: Track, storefront: string): Promise<CanvasResult | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const qs = new URLSearchParams({ s: title, a: artist, storefront });
  const data = await fetchJsonWithTimeout<Record<string, unknown>>(
    `${ARCHIVETUNE_BASE_URL}?${qs.toString()}`,
    { headers: { Accept: 'application/json' } },
    7_000
  );
  if (!data) return null;
  const verticalUrl =
    (typeof data.videoUrlVertical === 'string' && data.videoUrlVertical) ||
    (typeof data.animatedVertical === 'string' && data.animatedVertical) ||
    '';
  const url =
    verticalUrl ||
    (typeof data.videoUrl === 'string' && data.videoUrl) ||
    (typeof data.animated === 'string' && data.animated) ||
    (typeof data.url === 'string' && data.url) ||
    '';
  if (!url || !url.startsWith('http')) return null;
  return {
    trackId: track.id,
    url,
    provider: 'archivetune',
    aspectRatio: verticalUrl === url ? 9 / 16 : 1,
    isVideo: isVideoUrl(url),
  };
}

async function fetchFromAppleMusic(track: Track, storefront: string): Promise<CanvasResult | null> {
  const token = await getAppleWebToken();
  if (!token) return null;
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const query = `${artist} ${title}`.trim();

  const requestSearch = async (bearer: string) =>
    fetchWithTimeout(
      `${APPLE_AMP_BASE_URL}/v1/catalog/${storefront}/search?term=${encodeURIComponent(query)}&types=songs&limit=5&extend=editorialVideo&include=albums&extend[albums]=editorialVideo`,
      {
        headers: {
          Authorization: `Bearer ${bearer}`,
          Origin: 'https://music.apple.com',
          Referer: 'https://music.apple.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      },
      8_000
    );

  try {
    let res = await requestSearch(token);
    if (res.status === 401 || res.status === 403) {
      const refreshed = await getAppleWebToken(token);
      if (!refreshed) return null;
      res = await requestSearch(refreshed);
    }
    if (!res.ok) return null;
    type EditorialVideoMap = Record<string, { video?: string; videoUrl?: string; hlsUrl?: string; url?: string }>;
    const json = (await res.json()) as {
      results?: {
        songs?: {
          data?: {
            attributes?: {
              name?: string;
              artistName?: string;
              editorialVideo?: EditorialVideoMap;
            };
            relationships?: {
              albums?: {
                data?: {
                  attributes?: {
                    editorialVideo?: EditorialVideoMap;
                  };
                }[];
              };
            };
          }[];
        };
      };
    };

    const songs = json.results?.songs?.data ?? [];
    for (const song of songs) {
      const candidateMaps = [
        song.attributes?.editorialVideo,
        song.relationships?.albums?.data?.[0]?.attributes?.editorialVideo,
      ];
      for (const ev of candidateMaps) {
        if (!ev) continue;
        const pick = (k: string) => {
          const entry = ev[k];
          return entry?.video || entry?.videoUrl || entry?.hlsUrl || entry?.url || '';
        };
        const url =
          pick('motionDetailTall') ||
          pick('motionDetailSquare') ||
          pick('motionDetailRaw') ||
          pick('motionDetailStatic');
        if (url && url.startsWith('http')) {
          return {
            trackId: track.id,
            url,
            provider: 'apple',
            aspectRatio: pick('motionDetailTall') === url ? 9 / 16 : 1,
            isVideo: isVideoUrl(url),
          };
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves with the first non-null CanvasResult instead of waiting for slower/failing providers.
 */
function raceFirstCanvas(attempts: Promise<CanvasResult | null>[]): Promise<CanvasResult | null> {
  return new Promise((resolve) => {
    let remaining = attempts.length;
    let settled = false;
    if (remaining === 0) {
      resolve(null);
      return;
    }
    for (const attempt of attempts) {
      attempt
        .then((result) => {
          if (!settled && result) {
            settled = true;
            resolve(result);
            return;
          }
          remaining -= 1;
          if (!settled && remaining === 0) {
            resolve(null);
          }
        })
        .catch(() => {
          remaining -= 1;
          if (!settled && remaining === 0) {
            resolve(null);
          }
        });
    }
  });
}

/**
 * Fetches animated canvas / motion cover art for a track:
 * 1) Tries Spotify Canvas (artwork.boidu.dev/canvas) first — single lightweight JSON call.
 * 2) Only falls back to ArchiveTune + Apple Music AMP if Spotify Canvas has no video.
 * Deduplicates concurrent in-flight requests for the same track.
 */
export async function fetchCanvas(
  track: Track,
  opts?: { storefront?: string }
): Promise<CanvasResult | null> {
  if (!track?.title) return null;
  const storefront = (opts?.storefront ?? 'in').toLowerCase();
  const key = `${track.id}|${storefront}`;
  const cached = canvasCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const existing = inFlightCanvas.get(key);
  if (existing) {
    return existing;
  }

  const job = (async (): Promise<CanvasResult | null> => {
    // Fast primary path: avoid Apple JWT scraping & ArchiveTune calls when Spotify Canvas hits.
    const spotifyWinner = await fetchFromSpotifyCanvas(track).catch(() => null);
    if (spotifyWinner) {
      if (canvasCache.size >= 150) canvasCache.clear();
      canvasCache.set(key, { value: spotifyWinner, expiresAt: Date.now() + CANVAS_CACHE_TTL_MS });
      return spotifyWinner;
    }

    const fallbackWinner = await raceFirstCanvas([
      fetchFromArchiveTune(track, storefront),
      fetchFromAppleMusic(track, storefront),
    ]);
    if (fallbackWinner) {
      if (canvasCache.size >= 150) canvasCache.clear();
      canvasCache.set(key, { value: fallbackWinner, expiresAt: Date.now() + CANVAS_CACHE_TTL_MS });
      return fallbackWinner;
    }

    canvasCache.set(key, { value: null, expiresAt: Date.now() + 2 * 60 * 1000 });
    return null;
  })();

  inFlightCanvas.set(key, job);
  try {
    return await job;
  } finally {
    inFlightCanvas.delete(key);
  }
}

/**
 * Resolves high-resolution album/single cover artwork via iTunes Search -> Deezer.
 */
export async function fetchHighResArtwork(
  artist: string,
  title: string
): Promise<string | null> {
  const query = `${artist.split(',')[0]?.trim() || ''} ${stripTitleNoise(title)}`.trim();
  if (!query) return null;

  // Primary: iTunes Search
  const itunes = await fetchJsonWithTimeout<{
    results?: Array<{ artworkUrl100?: string; artworkUrl600?: string }>;
  }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=3`,
    {},
    5_000
  );
  const itunesArt = itunes?.results?.[0]?.artworkUrl100;
  if (itunesArt) {
    return upscaleThumbnailUrl(itunesArt, 1200);
  }

  // Fallback: Deezer
  const deezer = await fetchJsonWithTimeout<{
    data?: Array<{ album?: { cover_xl?: string; cover_big?: string } }>;
  }>(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=3`, {}, 5_000);
  const deezerArt = deezer?.data?.[0]?.album?.cover_xl ?? deezer?.data?.[0]?.album?.cover_big;
  return deezerArt || null;
}

/**
 * Fetches primary music genres for an artist via iTunes Search (used for Recap).
 */
export async function fetchArtistGenres(artistName: string): Promise<string[]> {
  const trimmed = artistName.trim();
  if (!trimmed) return [];
  const data = await fetchJsonWithTimeout<{
    results?: Array<{ primaryGenreName?: string }>;
  }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(trimmed)}&entity=musicArtist&limit=3`,
    {},
    5_000
  );
  const genres = new Set<string>();
  for (const r of data?.results ?? []) {
    if (r.primaryGenreName && r.primaryGenreName.trim()) {
      genres.add(r.primaryGenreName.trim());
    }
  }
  return Array.from(genres);
}

export function clearCanvasCache(): void {
  canvasCache.clear();
}
