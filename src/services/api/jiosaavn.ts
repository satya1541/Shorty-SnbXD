/**
 * Unofficial JioSaavn API client (A2).
 * 3DES-ECB PKCS7 decryption via crypto-js with key '38346591'.
 * Supports quality suffix rewrite (_96, _160, _320).
 */

import encBase64 from 'crypto-js/enc-base64';
import encUtf8 from 'crypto-js/enc-utf8';
import modeEcb from 'crypto-js/mode-ecb';
import padPkcs7 from 'crypto-js/pad-pkcs7';
import TripleDES from 'crypto-js/tripledes';
import type { Album, Artist, ArtistRef, Playlist, StreamingQuality, Track } from '@/types/music';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { cleanText, decodeHtmlEntities, fetchJsonWithTimeout, formatArtistsDisplay, upscaleThumbnailUrl } from './utils';

const SAAVN_API_BASE = 'https://www.jiosaavn.com/api.php';
const SAAVN_DES_KEY = '38346591';
const SAAVN_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  Accept: 'application/json',
};

type JsonRecord = Record<string, unknown>;

function buildSaavnUrl(
  call: string,
  params: Record<string, string | number>,
  ctx: 'web6dot0' | 'android' = 'web6dot0'
): string {
  const qs = new URLSearchParams({
    __call: call,
    _format: 'json',
    _marker: '0',
    api_version: '4',
    ctx,
  });
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  return `${SAAVN_API_BASE}?${qs.toString()}`;
}

/**
 * Decrypts JioSaavn's encrypted_media_url using 3DES-ECB PKCS7.
 */
export function decryptSaavnMediaUrl(encryptedUrl: string | null | undefined): string | null {
  if (!encryptedUrl || typeof encryptedUrl !== 'string') return null;
  try {
    const key = encUtf8.parse(SAAVN_DES_KEY);
    const cipherParams = {
      ciphertext: encBase64.parse(encryptedUrl.trim()),
    } as Parameters<typeof TripleDES.decrypt>[0];
    const decrypted = TripleDES.decrypt(cipherParams, key, {
      mode: modeEcb,
      padding: padPkcs7,
    });
    const raw = decrypted.toString(encUtf8);
    if (!raw || !raw.startsWith('http')) return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * Rewrites JioSaavn CDN bitrate suffix (_96, _160, _320) based on StreamingQuality.
 */
export function rewriteSaavnQualityUrl(
  rawUrl: string,
  quality: StreamingQuality = 'very_high',
  has320Kbps: boolean = true
): { url: string; bitrateKbps: number } {
  if (!rawUrl) return { url: '', bitrateKbps: 160 };
  if (quality === 'low') {
    return { url: rawUrl.replace(/_(320|160)\./g, '_96.'), bitrateKbps: 96 };
  }
  if (quality === 'medium') {
    return { url: rawUrl.replace(/_(320|96)\./g, '_160.'), bitrateKbps: 160 };
  }
  if (has320Kbps) {
    return { url: rawUrl.replace(/_(160|96)\./g, '_320.'), bitrateKbps: 320 };
  }
  return { url: rawUrl.replace(/_(320|96)\./g, '_160.'), bitrateKbps: 160 };
}

function parseArtists(raw: JsonRecord): ArtistRef[] {
  const moreInfo = (raw.more_info as JsonRecord | undefined) ?? {};
  const artistMap = (moreInfo.artistMap as JsonRecord | undefined) ?? {};
  const primary = artistMap.primary_artists;
  if (Array.isArray(primary) && primary.length > 0) {
    return primary
      .map((a): ArtistRef | null => {
        const rec = a as JsonRecord;
        const name = cleanText(decodeHtmlEntities(String(rec.name ?? '')));
        if (!name) return null;
        return {
          id: String(rec.id ?? name),
          name,
          source: 'jiosaavn',
          thumbnailUrl: upscaleThumbnailUrl(typeof rec.image === 'string' ? rec.image : null),
        };
      })
      .filter((x): x is ArtistRef => x !== null);
  }
  const fallbackStr = String(moreInfo.singers || moreInfo.music || raw.primary_artists || raw.subtitle || '').trim();
  if (!fallbackStr) return [];
  return fallbackStr
    .split(',')
    .map((s) => cleanText(decodeHtmlEntities(s)))
    .filter(Boolean)
    .map((name) => ({ id: `saavn_art_${name.toLowerCase().replace(/\s+/g, '_')}`, name, source: 'jiosaavn' }));
}

export interface SaavnSongWithStream {
  track: Track;
  streamUrl: string;
  bitrateKbps: number;
  has320Kbps: boolean;
  /** True only when JioSaavn explicitly returned `320kbps: "false"` (not merely omitted). */
  is320ExplicitlyFalse?: boolean;
}

function parseSaavnSongRaw(raw: unknown, quality: StreamingQuality = 'very_high'): SaavnSongWithStream | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as JsonRecord;
  const moreInfo = (r.more_info as JsonRecord | undefined) ?? {};
  const encUrl =
    (typeof moreInfo.encrypted_media_url === 'string' && moreInfo.encrypted_media_url) ||
    (typeof r.encrypted_media_url === 'string' && r.encrypted_media_url) ||
    '';
  const decrypted = decryptSaavnMediaUrl(encUrl);
  if (!decrypted) return null;

  const raw320Flag = moreInfo['320kbps'] ?? r['320kbps'];
  const is320ExplicitlyFalse = raw320Flag === 'false' || raw320Flag === false;
  const has320 =
    raw320Flag === 'true' ||
    raw320Flag === true ||
    (!is320ExplicitlyFalse && /_320\./i.test(decrypted));
  const { url: streamUrl, bitrateKbps } = rewriteSaavnQualityUrl(decrypted, quality, has320);

  const id = String(r.id ?? '').trim();
  const title = cleanText(decodeHtmlEntities(String(r.title ?? r.song ?? 'Unknown Song')));
  if (!id || !title) return null;

  const artists = parseArtists(r);
  const durationSec = Math.max(0, parseInt(String(moreInfo.duration ?? r.duration ?? '0'), 10) || 0);
  const yearRaw = parseInt(String(r.year ?? moreInfo.year ?? ''), 10);
  const albumId = moreInfo.album_id ?? r.album_id;
  const albumName = cleanText(decodeHtmlEntities(String(moreInfo.album ?? r.album ?? '')));

  const track: Track = {
    id,
    saavnId: id,
    title,
    artists,
    artist: formatArtistsDisplay(artists),
    albumId: albumId ? String(albumId) : null,
    albumName: albumName || null,
    durationSec,
    thumbnailUrl: upscaleThumbnailUrl(typeof r.image === 'string' ? r.image : null, 500),
    explicit: r.explicit_content === '1' || r.explicit_content === 1 || r.explicit_content === true,
    source: 'jiosaavn',
    bitrate: bitrateKbps,
    year: Number.isFinite(yearRaw) && yearRaw > 1900 ? yearRaw : null,
  };

  return { track, streamUrl, bitrateKbps, has320Kbps: has320, is320ExplicitlyFalse };
}

function parseSaavnAlbumRaw(raw: unknown): Album | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as JsonRecord;
  const id = String(r.id ?? r.albumid ?? '').trim();
  const title = cleanText(decodeHtmlEntities(String(r.title ?? r.name ?? '')));
  if (!id || !title) return null;

  const moreInfo = (r.more_info as JsonRecord | undefined) ?? {};
  const artists = parseArtists(r);
  const yearRaw = parseInt(String(r.year ?? moreInfo.year ?? ''), 10);
  const songPids = typeof moreInfo.song_pids === 'string' ? moreInfo.song_pids.split(',').filter(Boolean).length : undefined;

  return {
    id,
    title,
    artists,
    artist: formatArtistsDisplay(artists),
    year: Number.isFinite(yearRaw) && yearRaw > 1900 ? yearRaw : null,
    songCount: songPids,
    thumbnailUrl: upscaleThumbnailUrl(typeof r.image === 'string' ? r.image : null, 500),
    source: 'jiosaavn',
  };
}

function parseSaavnArtistRaw(raw: unknown): ArtistRef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as JsonRecord;
  const id = String(r.id ?? '').trim();
  const name = cleanText(decodeHtmlEntities(String(r.name ?? r.title ?? '')));
  if (!id || !name) return null;
  return {
    id,
    name,
    thumbnailUrl: upscaleThumbnailUrl(typeof r.image === 'string' ? r.image : null, 500),
    source: 'jiosaavn',
  };
}

function parseSaavnPlaylistRaw(raw: unknown): Playlist | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as JsonRecord;
  const id = String(r.id ?? r.listid ?? '').trim();
  const name = cleanText(decodeHtmlEntities(String(r.title ?? r.listname ?? r.name ?? '')));
  if (!id || !name) return null;
  const moreInfo = (r.more_info as JsonRecord | undefined) ?? {};
  const songCountRaw = parseInt(String(moreInfo.song_count ?? r.list_count ?? r.count ?? '0'), 10);
  return {
    id,
    name,
    description: cleanText(decodeHtmlEntities(String(r.subtitle ?? r.header_desc ?? ''))) || null,
    thumbnailUrl: upscaleThumbnailUrl(typeof r.image === 'string' ? r.image : null, 500),
    songCount: Number.isFinite(songCountRaw) && songCountRaw > 0 ? songCountRaw : undefined,
    author: cleanText(decodeHtmlEntities(String(moreInfo.firstname ?? r.username ?? ''))) || 'JioSaavn',
    source: 'jiosaavn',
  };
}

export async function searchSongs(
  query: string,
  limit: number = 25,
  page: number = 1,
  quality: StreamingQuality = 'very_high'
): Promise<Track[]> {
  const results = await searchSongsWithStreams(query, limit, page, quality);
  return results.map((r) => r.track);
}

export async function searchSongsWithStreams(
  query: string,
  limit: number = 25,
  page: number = 1,
  quality: StreamingQuality = 'very_high',
  timeoutMs: number = 4_500,
  signal?: AbortSignal
): Promise<SaavnSongWithStream[]> {
  const trimmed = query.trim();
  if (!trimmed || signal?.aborted) return [];
  const url = buildSaavnUrl('search.getResults', { q: trimmed, p: page, n: limit });
  const startedAt = Date.now();
  const data = await fetchJsonWithTimeout<{ results?: unknown[] }>(
    url,
    { headers: SAAVN_HEADERS, ...(signal ? { signal } : {}) },
    timeoutMs
  );
  const rows = Array.isArray(data?.results) ? data.results : [];
  const parsed = rows
    .map((r) => parseSaavnSongRaw(r, quality))
    .filter((x): x is SaavnSongWithStream => x !== null);
  logPlaybackDebug(
    'SAAVN',
    `search "${trimmed}" -> ${parsed.length} (${Date.now() - startedAt}ms)`,
    data ? undefined : 'timeout/null',
    { elapsedMs: Date.now() - startedAt, count: parsed.length }
  );
  return parsed;
}

export async function searchAlbums(query: string, limit: number = 15, page: number = 1): Promise<Album[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url = buildSaavnUrl('search.getAlbumResults', { q: trimmed, p: page, n: limit });
  const data = await fetchJsonWithTimeout<{ results?: unknown[] }>(url, { headers: SAAVN_HEADERS }, 6_000);
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows.map(parseSaavnAlbumRaw).filter((x): x is Album => x !== null);
}

export async function searchArtists(query: string, limit: number = 15, page: number = 1): Promise<ArtistRef[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url = buildSaavnUrl('search.getArtistResults', { q: trimmed, p: page, n: limit });
  const data = await fetchJsonWithTimeout<{ results?: unknown[] }>(url, { headers: SAAVN_HEADERS }, 6_000);
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows.map(parseSaavnArtistRaw).filter((x): x is ArtistRef => x !== null);
}

export async function searchPlaylists(query: string, limit: number = 15, page: number = 1): Promise<Playlist[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url = buildSaavnUrl('search.getPlaylistResults', { q: trimmed, p: page, n: limit });
  const data = await fetchJsonWithTimeout<{ results?: unknown[] }>(url, { headers: SAAVN_HEADERS }, 6_000);
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows.map(parseSaavnPlaylistRaw).filter((x): x is Playlist => x !== null);
}

export interface SaavnAutocompleteResult {
  songs: Track[];
  albums: Album[];
  artists: ArtistRef[];
  playlists: Playlist[];
}

export async function autocomplete(query: string): Promise<SaavnAutocompleteResult> {
  const empty: SaavnAutocompleteResult = { songs: [], albums: [], artists: [], playlists: [] };
  const trimmed = query.trim();
  if (!trimmed) return empty;
  const url = buildSaavnUrl('autocomplete.get', { query: trimmed });
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 5_000);
  if (!data) return empty;

  const songsRaw = (data.songs as JsonRecord | undefined)?.data;
  const albumsRaw = (data.albums as JsonRecord | undefined)?.data;
  const artistsRaw = (data.artists as JsonRecord | undefined)?.data;
  const playlistsRaw = (data.playlists as JsonRecord | undefined)?.data;

  return {
    songs: Array.isArray(songsRaw)
      ? songsRaw
          .map((s) => parseSaavnSongRaw(s)?.track ?? null)
          .filter((x): x is Track => x !== null)
      : [],
    albums: Array.isArray(albumsRaw)
      ? albumsRaw.map(parseSaavnAlbumRaw).filter((x): x is Album => x !== null)
      : [],
    artists: Array.isArray(artistsRaw)
      ? artistsRaw.map(parseSaavnArtistRaw).filter((x): x is ArtistRef => x !== null)
      : [],
    playlists: Array.isArray(playlistsRaw)
      ? playlistsRaw.map(parseSaavnPlaylistRaw).filter((x): x is Playlist => x !== null)
      : [],
  };
}

export async function getSongById(
  songId: string,
  quality: StreamingQuality = 'very_high',
  timeoutMs: number = 3_000,
  signal?: AbortSignal
): Promise<SaavnSongWithStream | null> {
  const cleanId = songId.trim();
  if (!cleanId || signal?.aborted) return null;
  const url = buildSaavnUrl('song.getDetails', { pids: cleanId });
  const startedAt = Date.now();
  const data = await fetchJsonWithTimeout<JsonRecord>(
    url,
    { headers: SAAVN_HEADERS, ...(signal ? { signal } : {}) },
    timeoutMs
  );
  if (!data) {
    logPlaybackDebug('SAAVN', `getSongById ${cleanId} null (${Date.now() - startedAt}ms)`);
    return null;
  }

  const songs = Array.isArray(data.songs)
    ? data.songs
    : Object.values(data).filter((v) => v && typeof v === 'object' && 'id' in (v as object));

  const first = songs[0];
  const parsed = parseSaavnSongRaw(first, quality);
  logPlaybackDebug(
    'SAAVN',
    `getSongById ${cleanId} -> ${parsed ? `${parsed.bitrateKbps}kbps` : 'miss'} (${Date.now() - startedAt}ms)`,
    parsed ? `is320False=${Boolean(parsed.is320ExplicitlyFalse)}` : undefined,
    { elapsedMs: Date.now() - startedAt, bitrate: parsed?.bitrateKbps ?? 0 }
  );
  return parsed;
}

export async function getAlbumDetails(albumId: string): Promise<Album | null> {
  const cleanId = albumId.replace(/^alb-|^jio_alb_/, '').trim();
  if (!cleanId) return null;
  const url = buildSaavnUrl('content.getAlbumDetails', { albumid: cleanId });
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 7_000);
  if (!data) return null;

  const list = Array.isArray(data.list) ? data.list : Array.isArray(data.songs) ? data.songs : [];
  const songs = list
    .map((s) => parseSaavnSongRaw(s)?.track ?? null)
    .filter((x): x is Track => x !== null);
  const album = parseSaavnAlbumRaw(data);
  if (!album) return null;
  return { ...album, songCount: songs.length, songs };
}

export async function getArtistDetails(artistId: string): Promise<Artist | null> {
  const cleanId = artistId.replace(/^art-|^jio_art_/, '').trim();
  if (!cleanId) return null;
  const url = buildSaavnUrl('artist.getArtistPageDetails', { artistId: cleanId });
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 7_000);
  if (!data) return null;

  const name = cleanText(decodeHtmlEntities(String(data.name ?? '')));
  if (!name) return null;

  const topSongsNode = data.topSongs;
  const rawTopSongs = Array.isArray(topSongsNode)
    ? topSongsNode
    : Array.isArray((topSongsNode as JsonRecord | undefined)?.songs)
      ? ((topSongsNode as JsonRecord).songs as unknown[])
      : [];
  const topSongs = rawTopSongs
    .map((s) => parseSaavnSongRaw(s)?.track ?? null)
    .filter((x): x is Track => x !== null);

  const rawAlbums = Array.isArray(data.topAlbums) ? data.topAlbums : [];
  const albums = rawAlbums.map(parseSaavnAlbumRaw).filter((x): x is Album => x !== null);

  const rawSingles = Array.isArray(data.singles) ? data.singles : [];
  const singles = rawSingles.map(parseSaavnAlbumRaw).filter((x): x is Album => x !== null);

function parseSaavnBio(raw: unknown): string | null {
  if (!raw) return null;
  const extract = (node: unknown): string[] => {
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (!trimmed || trimmed === '[]' || trimmed === '{}') return [];
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try {
          return extract(JSON.parse(trimmed));
        } catch {
          return [cleanText(decodeHtmlEntities(trimmed))];
        }
      }
      return [cleanText(decodeHtmlEntities(trimmed))];
    }
    if (Array.isArray(node)) {
      return node.flatMap(extract);
    }
    if (typeof node === 'object' && node !== null) {
      const rec = node as JsonRecord;
      const parts: string[] = [];
      if (typeof rec.text === 'string' && rec.text.trim()) {
        parts.push(cleanText(decodeHtmlEntities(rec.text)));
      }
      return parts;
    }
    return [];
  };
  const joined = extract(raw).filter(Boolean).join('\n\n').trim();
  if (!joined || joined === '[]' || joined === '{}') return null;
  return joined;
}

  return {
    id: cleanId,
    name,
    thumbnailUrl: upscaleThumbnailUrl(typeof data.image === 'string' ? data.image : null, 500),
    description: parseSaavnBio(data.bio),
    subscriberCount: data.fan_count ? String(data.fan_count) : null,
    source: 'jiosaavn',
    topSongs,
    albums,
    singles,
  };
}

export async function getTopArtists(): Promise<Artist[]> {
  const url = buildSaavnUrl('social.getTopArtists', {});
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 7_000);
  const rawList = Array.isArray(data?.top_artists) ? data.top_artists : [];
  const out: Artist[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as JsonRecord;
    const id = typeof rec.artistid === 'string' ? rec.artistid.trim() : '';
    const name = typeof rec.name === 'string' ? decodeHtmlEntities(cleanText(rec.name)) : '';
    if (!id || !name) continue;
    const thumb = upscaleThumbnailUrl(typeof rec.image === 'string' ? rec.image : null, 500);
    out.push({
      id,
      name,
      thumbnailUrl: thumb,
      source: 'jiosaavn',
    });
  }
  return out;
}

export async function getFeaturedPlaylistByToken(
  token: string,
  limit: number = 50
): Promise<Playlist | null> {
  const cleanToken = token.trim();
  if (!cleanToken) return null;
  const url = buildSaavnUrl('webapi.get', {
    token: cleanToken,
    type: 'playlist',
    p: 1,
    n: Math.max(1, Math.min(100, limit)),
    includeMetaTags: 0,
  });
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 7_000);
  if (!data) return null;

  const list = Array.isArray(data.list) ? data.list : Array.isArray(data.songs) ? data.songs : [];
  const songs = list
    .map((s) => parseSaavnSongRaw(s)?.track ?? null)
    .filter((x): x is Track => x !== null);
  const playlist = parseSaavnPlaylistRaw(data);
  if (!playlist) return null;
  return { ...playlist, songCount: songs.length, songs };
}

export async function getPlaylistDetails(playlistId: string): Promise<Playlist | null> {
  const cleanId = playlistId.trim();
  if (!cleanId) return null;
  const url = buildSaavnUrl('playlist.getDetails', { listid: cleanId });
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 7_000);
  if (!data) return null;

  const list = Array.isArray(data.list) ? data.list : Array.isArray(data.songs) ? data.songs : [];
  const songs = list
    .map((s) => parseSaavnSongRaw(s)?.track ?? null)
    .filter((x): x is Track => x !== null);
  const playlist = parseSaavnPlaylistRaw(data);
  if (!playlist) return null;
  return { ...playlist, songCount: songs.length, songs };
}

/**
 * JioSaavn native "Up Next / Similar Songs" (`reco.getreco`).
 * NOTE: Requires `ctx=android` — `ctx=web6dot0` returns `[]` for many regional tracks.
 * Response shape is `{ [songId]: Track[] }` (or `Track[]` on some older responses).
 */
export async function getRecommendations(songId: string, limit: number = 20): Promise<Track[]> {
  const cleanId = songId.trim();
  if (!cleanId) return [];
  const url = buildSaavnUrl('reco.getreco', { pid: cleanId }, 'android');
  const data = await fetchJsonWithTimeout<unknown>(url, { headers: SAAVN_HEADERS }, 4_500);
  const rawList: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? Array.isArray((data as JsonRecord)[cleanId])
        ? ((data as JsonRecord)[cleanId] as unknown[])
        : Object.values(data as JsonRecord).find((v): v is unknown[] => Array.isArray(v)) ?? []
      : [];
  if (rawList.length === 0) return [];
  const out: Track[] = [];
  for (const item of rawList) {
    const parsed = parseSaavnSongRaw(item);
    if (parsed?.track) {
      out.push(parsed.track);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Creates a JioSaavn infinite web radio station seeded from a song ID (`webradio.createEntityStation`).
 * NOTE: Requires `ctx=android` (`ctx=web6dot0` returns `[]`).
 */
export async function createRadioStation(songId: string): Promise<string | null> {
  const cleanId = songId.trim();
  if (!cleanId) return null;
  const url = buildSaavnUrl(
    'webradio.createEntityStation',
    {
      entity_id: JSON.stringify([cleanId]),
      entity_type: 'queue',
    },
    'android'
  );
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 4_500);
  const stationId = data?.stationid;
  return typeof stationId === 'string' && stationId.trim() ? stationId.trim() : null;
}

/**
 * Fetches the next batch of songs from a JioSaavn radio station (`webradio.getSong`).
 * NOTE: Requires `ctx=android`.
 */
export async function getRadioSongs(stationId: string, count: number = 20): Promise<Track[]> {
  const cleanId = stationId.trim();
  if (!cleanId) return [];
  const url = buildSaavnUrl(
    'webradio.getSong',
    {
      stationid: cleanId,
      k: Math.max(5, Math.min(30, count)),
      next: 1,
    },
    'android'
  );
  const data = await fetchJsonWithTimeout<JsonRecord>(url, { headers: SAAVN_HEADERS }, 4_500);
  if (!data || typeof data !== 'object') return [];
  const out: Track[] = [];
  for (const [key, val] of Object.entries(data)) {
    if (key === 'stationid' || key === 'error' || !val || typeof val !== 'object') continue;
    const rawSong = (val as JsonRecord).song ?? val;
    const parsed = parseSaavnSongRaw(rawSong);
    if (parsed?.track) out.push(parsed.track);
  }
  return out;
}

export const JioSaavn = {
  searchSongs,
  searchSongsWithStreams,
  searchAlbums,
  searchArtists,
  searchPlaylists,
  autocomplete,
  getSongById,
  getAlbumDetails,
  getArtistDetails,
  getTopArtists,
  getFeaturedPlaylistByToken,
  getPlaylistDetails,
  getRecommendations,
  createRadioStation,
  getRadioSongs,
  decryptSaavnMediaUrl,
  rewriteSaavnQualityUrl,
};
