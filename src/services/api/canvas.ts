/**
 * Animated Canvas, high-resolution artwork, and artist genre enrichment API (B3).
 * Ports ArchiveTune (artwork.boidu.dev), Apple Music AMP (scraped web JWT), Tidal, iTunes, and Deezer.
 */

import type { CanvasResult, Track } from '@/types/music';
import { fetchJsonWithTimeout, fetchWithTimeout, stripTitleNoise, upscaleThumbnailUrl } from './utils';

const ARCHIVETUNE_BASE_URL = 'https://artwork.boidu.dev/';
const APPLE_AMP_BASE_URL = 'https://amp-api.music.apple.com';
const TIDAL_SEARCH_URL = 'https://api.tidal.com/v1/search';
const DEFAULT_TIDAL_TOKEN = 'vNVdglQOjFJJGG2U';

const canvasCache = new Map<string, { value: CanvasResult | null; expiresAt: number }>();
const CANVAS_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedAppleToken: { value: string; expiresAtSec: number } | null = null;
let appleTokenInFlight: Promise<string | null> | null = null;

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

  appleTokenInFlight = (async (): Promise<string | null> => {
    try {
      const pageRes = await fetchWithTimeout(
        'https://music.apple.com/us/new',
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        7_000
      );
      if (!pageRes.ok) return null;
      const html = await pageRes.text();
      const embedded = findAppleJwt(html);
      if (embedded) {
        cachedAppleToken = embedded;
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
          return found.value;
        }
      }
      return null;
    } catch {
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
  const url =
    (typeof data.animatedVertical === 'string' && data.animatedVertical) ||
    (typeof data.videoUrl === 'string' && data.videoUrl) ||
    (typeof data.animated === 'string' && data.animated) ||
    (typeof data.url === 'string' && data.url) ||
    '';
  if (!url || !url.startsWith('http')) return null;
  return {
    trackId: track.id,
    url,
    provider: 'archivetune',
    aspectRatio: typeof data.animatedVertical === 'string' ? 9 / 16 : 1,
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
      `${APPLE_AMP_BASE_URL}/v1/catalog/${storefront}/search?term=${encodeURIComponent(query)}&types=songs&limit=5&extend=editorialVideo&include=albums`,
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
    const json = (await res.json()) as {
      results?: {
        songs?: {
          data?: Array<{
            attributes?: {
              name?: string;
              artistName?: string;
              editorialVideo?: Record<string, { video?: string; videoUrl?: string; hlsUrl?: string; url?: string }>;
            };
          }>;
        };
      };
    };

    const songs = json.results?.songs?.data ?? [];
    for (const song of songs) {
      const ev = song.attributes?.editorialVideo;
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
  } catch {
    return null;
  }
  return null;
}

async function fetchFromTidal(
  track: Track,
  storefront: string,
  tidalToken: string = DEFAULT_TIDAL_TOKEN
): Promise<CanvasResult | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const qs = new URLSearchParams({
    query: `${artist} ${title}`.trim(),
    types: 'TRACKS',
    countryCode: storefront.toUpperCase(),
    limit: '8',
  });

  const data = await fetchJsonWithTimeout<{
    tracks?: {
      items?: Array<{
        title?: string;
        videoCover?: string | null;
        videoCoverId?: string | null;
        album?: { videoCover?: string | null; videoCoverId?: string | null };
      }>;
    };
  }>(
    `${TIDAL_SEARCH_URL}?${qs.toString()}`,
    { headers: { 'X-Tidal-Token': tidalToken, Accept: 'application/json' } },
    7_000
  );

  const items = data?.tracks?.items ?? [];
  const uuidRe = /^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/;
  for (const item of items) {
    const coverId =
      item.videoCoverId || item.videoCover || item.album?.videoCoverId || item.album?.videoCover;
    if (coverId && uuidRe.test(coverId)) {
      return {
        trackId: track.id,
        url: `https://resources.tidal.com/videos/${coverId.replace(/-/g, '/')}/1280x1280.mp4`,
        provider: 'tidal',
        aspectRatio: 1,
        isVideo: true,
      };
    }
  }
  return null;
}

/**
 * Fetches animated canvas / motion cover art for a track,
 * racing ArchiveTune, Apple Music, and Tidal.
 */
export async function fetchCanvas(
  track: Track,
  opts?: { storefront?: string; tidalToken?: string }
): Promise<CanvasResult | null> {
  if (!track?.title) return null;
  const storefront = (opts?.storefront ?? 'us').toLowerCase();
  const key = `${track.id}|${storefront}`;
  const cached = canvasCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const attempts = [
    fetchFromArchiveTune(track, storefront),
    fetchFromAppleMusic(track, storefront),
    fetchFromTidal(track, storefront, opts?.tidalToken),
  ];

  const settled = await Promise.allSettled(attempts);
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) {
      if (canvasCache.size >= 150) canvasCache.clear();
      canvasCache.set(key, { value: s.value, expiresAt: Date.now() + CANVAS_CACHE_TTL_MS });
      return s.value;
    }
  }

  canvasCache.set(key, { value: null, expiresAt: Date.now() + 2 * 60 * 1000 });
  return null;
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
