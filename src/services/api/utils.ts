/**
 * Shared low-level helpers for Shorty's multi-engine API layer.
 * Zero React Native UI coupling; safe on iOS, Android, and Web.
 */

import type { ArtistRef, Track } from '@/types/music';

export const DEFAULT_TIMEOUT_MS = 10_000;

export const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidVideoId(id: string | null | undefined): id is string {
  if (typeof id !== 'string') return false;
  return YT_VIDEO_ID_RE.test(cleanVideoId(id));
}

export function cleanVideoId(id: string | null | undefined): string {
  if (!id) return '';
  return String(id).replace(/^yt_/, '').trim();
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<Response> {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available in this runtime');
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const callerSignal = init.signal;
  const onAbort = () => controller?.abort();

  if (controller && callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onAbort, { once: true });
    }
  }

  const timer =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    return await fetchImpl(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (controller && callerSignal) {
      callerSignal.removeEventListener('abort', onAbort);
    }
  }
}

export async function fetchJsonWithTimeout<T = unknown>(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<T | null> {
  try {
    const res = await fetchWithTimeout(url, init, timeoutMs, fetchImpl);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function decodeHtmlEntities(input: string | null | undefined): string {
  if (!input) return '';
  return String(input)
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .trim();
}

export function cleanText(input: string | null | undefined): string {
  if (!input) return '';
  return decodeHtmlEntities(input)
    .replace(/\s+/g, ' ')
    .trim();
}

const YOUTUBE_LABEL_CHANNELS = new Set([
  't series',
  'zee music company',
  'sony music india',
  'yrf',
  'yash raj films',
  'saregama',
  'saregama music',
  'tips official',
  'speed records',
  'white hill music',
  'jass records',
  'saga music',
  'times music',
  'desi melodies',
  'geet mp3',
  'humble music',
  'bang music',
  'goldmedia',
]);

function collapseTranslitToken(tok: string): string {
  return tok.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u');
}

function stripArtistAffixFromTitle(plainTitle: string, primaryArtist: string): string {
  const titleWords = plainTitle.split(/\s+/).filter(Boolean);
  const artistWords = primaryArtist
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(collapseTranslitToken);

  if (artistWords.length === 0 || titleWords.length <= artistWords.length) {
    return plainTitle;
  }

  const normWord = (w: string) =>
    collapseTranslitToken(
      w
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\u0900-\u097f]/g, '')
    );

  // Exact artist prefix match (e.g. "Dhanda Nyoliwala - Do Numbari" -> "Do Numbari")
  let prefixMatches = true;
  for (let i = 0; i < artistWords.length; i += 1) {
    if (normWord(titleWords[i]) !== artistWords[i]) {
      prefixMatches = false;
      break;
    }
  }
  if (prefixMatches) {
    const rest = titleWords.slice(artistWords.length).join(' ').replace(/^[\s\-–—:|·]+/, '').trim();
    if (rest) return rest;
  }

  // Exact artist suffix match (e.g. "EVERY DAY BILLA SONIPAT AALA" -> "EVERY DAY")
  let suffixMatches = true;
  const offset = titleWords.length - artistWords.length;
  for (let i = 0; i < artistWords.length; i += 1) {
    if (normWord(titleWords[offset + i]) !== artistWords[i]) {
      suffixMatches = false;
      break;
    }
  }
  if (suffixMatches) {
    const rest = titleWords.slice(0, offset).join(' ').replace(/[\s\-–—:|·]+$/, '').trim();
    if (rest) return rest;
  }

  return plainTitle;
}

export function stripTitleNoise(title: string): string {
  return cleanText(title)
    .replace(
      /\s*[\[(](official\s*(music\s*)?video|official\s*full\s*video|official\s*audio|official\s*song|full\s*(music\s*)?video|full\s*audio|full\s*song|video\s*song|lyric(al)?\s*video|lyrical|lyrics|audio|mv|hd|4k|visualizer|song|title\s*track|original\s*motion\s*picture\s*soundtrack)[\])]/gi,
      ''
    )
    .replace(/\s*\|\s*.*$/, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|·]+|[\s\-–—:|·]+$/g, '')
    .trim();
}

/**
 * Builds a clean search query from track artist + title without mutating display metadata.
 * - Drops YouTube Topic/VEVO suffixes and known record-label channel names (e.g. "T-Series").
 * - Removes an exact duplicated artist prefix/suffix from the title (handles aa/a variants).
 * - Never returns an empty string when title has content.
 */
export function buildSearchQuery(
  artist: string | null | undefined,
  title: string | null | undefined
): string {
  const plainTitle = stripTitleNoise(title ?? '').trim();
  const rawArtist = cleanText((artist ?? '').split(',')[0] ?? '')
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .trim();

  const normArtist = rawArtist
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const isLabel =
    !normArtist ||
    normArtist === 'unknown artist' ||
    normArtist === 'various artists' ||
    YOUTUBE_LABEL_CHANNELS.has(normArtist);

  if (isLabel) {
    return plainTitle || cleanText(title ?? '').trim();
  }

  const dedupedTitle = stripArtistAffixFromTitle(plainTitle, rawArtist);
  return `${rawArtist} ${dedupedTitle}`.trim() || plainTitle || cleanText(title ?? '').trim();
}

export function upscaleThumbnailUrl(
  url: string | null | undefined,
  size: number = 1200,
  preserveAnimation: boolean = false
): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;

  // Googleusercontent / YouTube Music thumbnails -> max crisp square/HD
  if (normalized.includes('googleusercontent.com') || normalized.includes('ggpht.com')) {
    const suffix = preserveAnimation ? '' : '-rj';
    if (/=w\d+-h\d+/i.test(normalized)) {
      return normalized.replace(/=w\d+-h\d+[^&\s]*/i, `=w${size}-h${size}-l95${suffix}`);
    }
    if (/=s\d+/i.test(normalized)) {
      return normalized.replace(/=s\d+[^&\s]*/i, `=s${size}-c-k-c0x00ffffff-no${suffix}`);
    }
    // Some Googleusercontent URLs omit sizing entirely -> append HD sizing
    if (!normalized.includes('=')) {
      return `${normalized}=w${size}-h${size}-l95${suffix}`;
    }
  }

  // YouTube video thumbnail URLs -> maxresdefault (handles jpg & webp)
  if (normalized.includes('i.ytimg.com/vi/') || normalized.includes('i.ytimg.com/vi_webp/')) {
    return normalized
      .replace(/\/(default|mqdefault|hqdefault|sddefault|hq720)\.(jpg|webp)/i, '/maxresdefault.$2');
  }

  // JioSaavn CDN image resize -> highest native resolution (500x500)
  if (normalized.includes('saavncdn.com') || normalized.includes('c.saavncdn.com')) {
    return normalized
      .replace(/_(50x50|150x150|250x250)\./gi, '_500x500.')
      .replace(/-(50x50|150x150|250x250)\./gi, '-500x500.');
  }

  // iTunes / Apple Music / Shazam artwork resize -> ultra HD (1200x1200)
  if (normalized.includes('mzstatic.com')) {
    return normalized.replace(/\d+x\d+(bb|cc|sr|bf)\.(jpg|png|webp)/i, '1200x1200$1.$2');
  }

  // Deezer CDN -> highest native resolution (1000x1000)
  if (normalized.includes('dzcdn.net/images/')) {
    return normalized.replace(/\/(56x56|120x120|250x250|500x500)-/i, '/1000x1000-');
  }

  // Spotify CDN -> highest standard resolution (640x640)
  if (normalized.includes('i.scdn.co/image/')) {
    return normalized
      .replace('ab67616d00004851', 'ab67616d0000b273')
      .replace('ab67616d00001e02', 'ab67616d0000b273');
  }

  // Tidal CDN -> highest standard resolution (1280x1280)
  if (normalized.includes('resources.tidal.com/images/')) {
    return normalized.replace(/\/(80x80|160x160|320x320|640x640)\.jpg/i, '/1280x1280.jpg');
  }

  return normalized;
}

export function extractBestThumbnail(
  obj: unknown,
  preferredSize: number = 1200,
  preserveAnimation: boolean = false
): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const record = obj as Record<string, unknown>;

  const directCandidates = [
    (record.thumbnail as Record<string, unknown> | undefined)?.musicThumbnailRenderer,
    (record.thumbnailRenderer as Record<string, unknown> | undefined)?.musicThumbnailRenderer,
    (record.thumbnail as Record<string, unknown> | undefined)?.croppedSquareThumbnailRenderer,
    record.musicThumbnailRenderer,
    record.thumbnail,
    record,
  ];

  for (const candidate of directCandidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const c = candidate as Record<string, unknown>;
    const thumbs =
      ((c.thumbnail as Record<string, unknown> | undefined)?.thumbnails as unknown[]) ??
      (c.thumbnails as unknown[]);
    if (Array.isArray(thumbs) && thumbs.length > 0) {
      const sorted = [...thumbs]
        .filter((t): t is { url: string; width?: number; height?: number } =>
          Boolean(t && typeof t === 'object' && typeof (t as { url?: unknown }).url === 'string')
        )
        .sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
      if (sorted[0]?.url) {
        return upscaleThumbnailUrl(sorted[0].url, preferredSize, preserveAnimation);
      }
    }
  }

  return null;
}

export function joinRuns(runs: unknown): string {
  if (!Array.isArray(runs)) return '';
  return runs
    .map((r) => (r && typeof r === 'object' && typeof (r as { text?: unknown }).text === 'string'
      ? (r as { text: string }).text
      : ''))
    .join('')
    .trim();
}

export function parseDurationSec(raw: string | number | null | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 10_000 ? Math.round(raw / 1000) : Math.max(0, Math.round(raw));
  }
  if (!raw || typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n > 10_000 ? Math.round(n / 1000) : Math.max(0, n);
  }
  const parts = trimmed.split(':').map((p) => parseInt(p, 10));
  if (parts.some((p) => Number.isNaN(p))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function formatArtistsDisplay(artists: ArtistRef[]): string {
  const names = artists.map((a) => a.name.trim()).filter(Boolean);
  return names.length > 0 ? names.join(', ') : 'Unknown Artist';
}

const VERSION_MODIFIER_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  // Vocal
  ['male', /\bmale\s+(?:version|ver\.?|vocal(?:s)?)\b|[\[(]\s*male\s*[\])]/i],
  ['female', /\bfemale\s+(?:version|ver\.?|vocal(?:s)?)\b|[\[(]\s*female\s*[\])]/i],
  ['duet', /\bduet(?:\s+(?:version|ver\.?|mix))?\b/i],
  ['solo', /\bsolo\s+(?:version|ver\.?|vocal(?:s)?)\b|[\[(]\s*solo\s*[\])]/i],
  ['choir', /\bchoir\s+(?:version|ver\.?|mix|arrangement)\b|[\[(]\s*choir\s*[\])]/i],
  ['ensemble', /\bensemble\s+(?:version|ver\.?|mix|arrangement)\b|[\[(]\s*ensemble\s*[\])]/i],
  ['acapella', /\ba[\s-]?cap+el+a\b/i],
  ['instrumental', /\binstrumental(?:\s+(?:version|ver\.?|mix))?\b/i],
  ['alternate_vocal', /\balternat(?:e|ive)\s+vocal(?:s)?(?:\s+(?:version|ver\.?|mix))?\b/i],
  ['call_and_response', /\bcall[\s-]+(?:and|&)\s+response\b/i],
  ['spoken_word', /\bspoken[\s-]+word\b/i],

  // Composition
  ['reprise', /\breprise\b/i],
  ['prelude', /\bprelude\b/i],
  ['interlude', /\binterlude\b/i],
  ['overture', /\boverture\b/i],
  ['finale', /\bfinale\b/i],
  ['coda', /\bcoda\b/i],
  ['medley', /\bmedley\b/i],

  // Recording
  ['original', /\boriginal\s+(?:version|ver\.?|mix)\b|[\[(]\s*original\s*[\])]/i],
  ['studio', /\bstudio\s+(?:version|ver\.?|recording|session)\b|[\[(]\s*studio\s*[\])]/i],
  ['live', /\blive\b/i],
  ['acoustic', /\bacoustic\b/i],
  ['unplugged', /\bunplugged\b/i],
  ['demo', /\bdemo\b/i],
  ['cover', /\bcover\b/i],
  ['re_recorded', /\bre[\s-]?recorded\b/i],
  ['session', /\bsession\s+(?:version|ver\.?|recording|mix)\b|[\[(]\s*session\s*[\])]/i],

  // Musical style
  ['sufi', /\bsufi\s+(?:version|ver\.?|mix)\b|[\[(]\s*sufi\s*[\])]/i],
  ['qawwali', /\bqawwali\s+(?:version|ver\.?|mix)\b|[\[(]\s*qawwali\s*[\])]/i],
  ['ghazal', /\bghazal\s+(?:version|ver\.?|mix)\b|[\[(]\s*ghazal\s*[\])]/i],
  ['folk', /\bfolk\s+(?:version|ver\.?|mix)\b|[\[(]\s*folk\s*[\])]/i],
  ['classical', /\bclassical\s+(?:version|ver\.?|mix)\b|[\[(]\s*classical\s*[\])]/i],
  ['orchestral', /\borchestral\s+(?:version|ver\.?|mix)\b|[\[(]\s*orchestral\s*[\])]/i],
  ['piano', /\bpiano\s+(?:version|ver\.?|mix|cover)\b|[\[(]\s*piano\s*[\])]/i],
  ['guitar', /\bguitar\s+(?:version|ver\.?|mix|cover)\b|[\[(]\s*guitar\s*[\])]/i],

  // Mix and editing
  ['remix', /\bremix(?:ed)?\b/i],
  ['extended', /\bextended(?:\s+(?:version|ver\.?|mix|edit))?\b/i],
  ['radio_edit', /\bradio\s+(?:edit|version|ver\.?|mix)\b/i],
  ['single_edit', /\bsingle\s+(?:edit|version|ver\.?|mix)\b/i],
  ['club_mix', /\bclub\s+(?:mix|edit|version|ver\.?)\b/i],
  ['dub_mix', /\bdub\s+(?:mix|edit|version|ver\.?)\b/i],
  ['karaoke', /\bkaraoke\b/i],
  ['clean', /\bclean\s+(?:version|ver\.?|edit|mix)\b|[\[(]\s*clean\s*[\])]/i],
  ['remastered', /\bremaster(?:ed)?(?:\s+\d{4})?(?:\s+(?:version|ver\.?|mix))?\b/i],

  // Existing audio/edit transforms
  ['lofi', /\blo[\s-]?fi\b/i],
  ['slowed', /\bslowed\b/i],
  ['reverb', /\breverb\b/i],
  ['mashup', /\bmash[\s-]?up\b/i],
  ['dj', /\bdj\b/i],
  ['sped_up', /\bsped[\s-]?up\b|\bspeed[\s-]?up\b/i],
  ['8d', /\b8d\b/i],
];

// Modifiers that prefer an exact match when both exist, without hard-rejecting
// otherwise identical studio masters across catalogs.
const SOFT_VERSION_MODIFIERS = new Set(['original', 'studio', 'remastered']);

export function extractVersionModifiers(text: string | null | undefined): Set<string> {
  const found = new Set<string>();
  if (!text) return found;
  const raw = String(text).toLowerCase();
  for (const [label, pattern] of VERSION_MODIFIER_PATTERNS) {
    if (pattern.test(raw)) {
      found.add(label);
    }
  }
  return found;
}

export function normalizeForMatch(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/\s*\|\s*.*$/, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\[(][^\])]*[\])]/g, ' ')
    .replace(/\b(feat|ft|featuring|official|video|audio|lyrics|lyric|mv|remaster|remastered|version|edit|explicit|hd|4k)\b/gi, ' ')
    .replace(/[^a-z0-9\u0900-\u097f\uac00-\ud7af\u3040-\u30ff\u4e00-\u9fff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArtistTokensFromTitle(title: string, artist: string): string {
  const normTitle = normalizeForMatch(title);
  if (!normTitle) return '';
  const artistTokens = new Set(normalizeForMatch(artist).split(' ').filter((t) => t.length >= 2));
  if (artistTokens.size === 0) return normTitle;
  const remaining = normTitle
    .split(' ')
    .filter((tok) => tok && !artistTokens.has(tok));
  return remaining.length > 0 ? remaining.join(' ') : normTitle;
}

export function tokenOverlapScore(
  a: string,
  b: string,
  allowContainment: boolean = false
): number {
  const na = normalizeForMatch(a);
  const nb = normalizeForMatch(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  if (allowContainment) {
    const shorter = na.length <= nb.length ? na : nb;
    const longer = na.length <= nb.length ? nb : na;
    const lenRatio = shorter.length / longer.length;
    if (
      lenRatio >= 0.55 &&
      ` ${longer} `.includes(` ${shorter} `)
    ) {
      return 0.85;
    }
  }

  const setA = new Set(na.split(' ').filter(Boolean));
  const setB = new Set(nb.split(' ').filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;

  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap++;
  }
  return (2 * overlap) / (setA.size + setB.size);
}

export interface TrackMatchDetails {
  score: number;
  titleScore: number;
  artistScore: number;
  durationDiffSec: number | null;
  candidateHasExtraModifier: boolean;
  queryHasExtraModifier: boolean;
}

export function getTrackMatchDetails(
  query: Pick<Track, 'title' | 'artist' | 'durationSec' | 'isrc'>,
  candidate: { title: string; artist: string; durationSec?: number; isrc?: string | null }
): TrackMatchDetails {
  if (query.isrc && candidate.isrc && query.isrc.toLowerCase() === candidate.isrc.toLowerCase()) {
    return {
      score: 100,
      titleScore: 1,
      artistScore: 1,
      durationDiffSec:
        query.durationSec > 0 && candidate.durationSec && candidate.durationSec > 0
          ? Math.abs(query.durationSec - candidate.durationSec)
          : null,
      candidateHasExtraModifier: false,
      queryHasExtraModifier: false,
    };
  }

  const rawTitleScore = tokenOverlapScore(query.title, candidate.title, false);
  const strippedQueryTitle = stripArtistTokensFromTitle(query.title, query.artist);
  const strippedCandidateTitle = stripArtistTokensFromTitle(candidate.title, candidate.artist);
  const titleScore = Math.max(
    rawTitleScore,
    tokenOverlapScore(strippedQueryTitle, strippedCandidateTitle, false)
  );
  // Artists frequently differ by featured credits / composer prefixes (e.g. "Pritam, Arijit Singh").
  const artistScore = tokenOverlapScore(query.artist, candidate.artist, true);

  const queryMods = extractVersionModifiers(query.title);
  const candidateMods = extractVersionModifiers(candidate.title);
  let candidateHasExtraModifier = false;
  let queryHasExtraModifier = false;
  let hasHardModifierConflict = false;
  let hasSoftModifierDiff = false;
  for (const mod of candidateMods) {
    if (!queryMods.has(mod)) {
      if (SOFT_VERSION_MODIFIERS.has(mod)) {
        hasSoftModifierDiff = true;
      } else {
        candidateHasExtraModifier = true;
        hasHardModifierConflict = true;
      }
    }
  }
  for (const mod of queryMods) {
    if (!candidateMods.has(mod)) {
      if (SOFT_VERSION_MODIFIERS.has(mod)) {
        hasSoftModifierDiff = true;
      } else {
        queryHasExtraModifier = true;
        hasHardModifierConflict = true;
      }
    }
  }

  let score = titleScore * 55 + artistScore * 35;

  let durationDiffSec: number | null = null;
  if (query.durationSec > 0 && candidate.durationSec && candidate.durationSec > 0) {
    const diff = Math.abs(query.durationSec - candidate.durationSec);
    durationDiffSec = diff;
    if (diff <= 2) score += 10;
    else if (diff <= 5) score += 6;
    else if (diff <= 10) score += 2;
    else if (diff > 30) score -= 32;
    else if (diff > 20) score -= 22;
    else if (diff > 12) score -= 12;
  }

  if (candidateHasExtraModifier) {
    score -= 35;
  }
  if (queryHasExtraModifier) {
    score -= 25;
  }
  if (hasSoftModifierDiff) {
    score -= 5;
  }

  const normalizedArtist = normalizeForMatch(query.artist);
  const hasRealArtist =
    Boolean(normalizedArtist) &&
    normalizedArtist !== 'unknown artist' &&
    normalizedArtist !== 'various artists';
  if (hasRealArtist && artistScore === 0) {
    score -= 18;
  }

  // Hard guard: never let strong artist/duration overlap match a different song title.
  if (titleScore < 0.65) {
    score = Math.min(score, 35);
  }

  // Hard guard: reject conflicting distinct versions (e.g. Female vs Male/normal, Reprise, Acoustic).
  if (hasHardModifierConflict) {
    score = Math.min(score, 40);
  }

  return {
    score,
    titleScore,
    artistScore,
    durationDiffSec,
    candidateHasExtraModifier,
    queryHasExtraModifier,
  };
}

export function scoreTrackMatch(
  query: Pick<Track, 'title' | 'artist' | 'durationSec' | 'isrc'>,
  candidate: { title: string; artist: string; durationSec?: number; isrc?: string | null }
): number {
  return getTrackMatchDetails(query, candidate).score;
}

export function uuidv4(uppercase: boolean = false): string {
  const template = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx';
  const uuid = template.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
  return uppercase ? uuid.toUpperCase() : uuid;
}

export function safeGet<T = unknown>(obj: unknown, path: ReadonlyArray<string | number>): T | undefined {
  let current: unknown = obj;
  for (const key of path) {
    if (current === null || current === undefined) return undefined;
    if (typeof key === 'number') {
      if (!Array.isArray(current)) return undefined;
      current = current[key];
    } else if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return current as T | undefined;
}
