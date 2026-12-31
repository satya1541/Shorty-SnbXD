/**
 * Lossless FLAC provider registry (Monochrome only).
 * Uses `tracks.monochrome.st` (plus optional custom relay URL) with the user's
 * verified Monochrome session token (`?s=<session>`).
 */

import type { FlacProviderId, StreamResult, Track } from '@/types/music';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { buildSearchQuery, fetchJsonWithTimeout, fetchWithTimeout, scoreTrackMatch } from '../utils';
import {
  appendMonochromeSession,
  clearMonochromeSession,
  getMonochromeSessionToken,
  needsMonochromeSession,
} from './monochromeSession';

export * from './monochromeSession';

export const DEFAULT_MONOCHROME_URL = 'https://tracks.monochrome.st';
export const MONOCHROME_CATALOG_URL = 'https://conductor.monochrome.st/catalog';
export const MONOCHROME_CONDUCTOR_STREAM_URL = 'https://conductor.monochrome.st/stream';
export const DEFAULT_FLAC_TIMEOUT_MS = 4_000;
const SEARCH_TIMEOUT_MS = 3_500;
const PROBE_TIMEOUT_MS = 4_000;
const PREWARM_PROBE_TIMEOUT_MS = 6_000;

const serverCooldownUntil = new Map<string, number>();
const PUBLIC_AUTH_FAIL_COOLDOWN_MS = 5 * 60 * 1000;
const CUSTOM_AUTH_FAIL_COOLDOWN_MS = 30 * 1000;

function isServerCoolingDown(url: string): boolean {
  const until = serverCooldownUntil.get(url);
  if (!until) return false;
  if (Date.now() >= until) {
    serverCooldownUntil.delete(url);
    return false;
  }
  return true;
}

export function clearMonochromeCooldown(): void {
  serverCooldownUntil.clear();
}

function markServerAuthFailure(url: string, isPublicDefault: boolean): void {
  logPlaybackDebug(
    'FLAC',
    `auth cooldown ${isPublicDefault ? '5m' : '30s'}`,
    url
  );
  serverCooldownUntil.set(
    url,
    Date.now() + (isPublicDefault ? PUBLIC_AUTH_FAIL_COOLDOWN_MS : CUSTOM_AUTH_FAIL_COOLDOWN_MS)
  );
}

export interface FlacRegistryConfig {
  providerOrder?: FlacProviderId[];
  monochromeUrl?: string;
  timeoutMs?: number;
  isPrewarm?: boolean;
}

interface CandidateMatch {
  id: string;
  title: string;
  artist: string;
  durationSec?: number;
  isrc?: string | null;
  score: number;
}

interface FlacAttemptDiag {
  reason: string;
  via?: 'conductor' | 'tracks' | 'relay';
  fallbackNote?: string;
  queriesTried: string[];
  searchMs: number;
  probeMs: number;
  rowCount: number;
  playableCount: number;
  bestRejected: { title: string; artist: string; durationSec?: number; score: number } | null;
  matched: { id: string; query: string; score: number; durationSec?: number } | null;
  probeStatus?: number;
  probeCt?: string;
  contentRangeBytes?: number;
  magicHex?: string;
  error?: string;
  server?: string;
}

function isFetchAbortError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true;
    if (/fetch request has been canceled|aborted/i.test(err.message)) return true;
  }
  return false;
}

function bytesToHex(bytes: Uint8Array, maxLen = 4): string {
  const len = Math.min(bytes.length, maxLen);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function formatFlacDiag(d: FlacAttemptDiag): string {
  const parts: string[] = [];
  if (d.via) parts.push(`via=${d.via}`);
  if (d.fallbackNote) parts.push(`fb=${d.fallbackNote}`);
  if (d.searchMs > 0 || d.probeMs > 0) {
    parts.push(`search=${d.searchMs}ms`);
    if (d.probeMs > 0) parts.push(`probe=${d.probeMs}ms`);
  }
  if (d.queriesTried.length > 0) {
    parts.push(`q="${d.queriesTried.join('" -> "')}"`);
  }
  if (d.matched) {
    parts.push(`id=${d.matched.id} score=${d.matched.score}`);
  } else if (d.rowCount > 0 || d.playableCount > 0) {
    parts.push(`rows=${d.rowCount} playable=${d.playableCount}`);
  }
  if (d.bestRejected) {
    parts.push(
      `best="${d.bestRejected.title}" by "${d.bestRejected.artist}" dur=${d.bestRejected.durationSec ?? '?'}s score=${d.bestRejected.score}`
    );
  }
  if (d.probeStatus !== undefined) parts.push(`http=${d.probeStatus}`);
  if (d.probeCt) parts.push(`ct=${d.probeCt}`);
  if (d.contentRangeBytes !== undefined) parts.push(`bytes=${d.contentRangeBytes}`);
  if (d.magicHex) parts.push(`magic=${d.magicHex}`);
  if (d.error) parts.push(`err=${d.error}`);
  return parts.join(' ');
}

function normalizeBaseUrl(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function pickBestCandidate(
  track: Track,
  candidates: Array<{ id: string; title: string; artist: string; durationSec?: number; isrc?: string | null }>,
  minScore: number = 55
): { match: CandidateMatch | null; top: CandidateMatch | null } {
  let best: CandidateMatch | null = null;
  let top: CandidateMatch | null = null;
  for (const c of candidates) {
    const score = scoreTrackMatch(track, c);
    if (!top || score > top.score) {
      top = { ...c, score };
    }
    if (score >= minScore && (!best || score > best.score)) {
      best = { ...c, score };
    }
  }
  return { match: best, top };
}

function isFlacMagicBytes(bytes: Uint8Array): boolean {
  // 'fLaC' = 0x66 0x4C 0x61 0x43
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x66 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x61 &&
    bytes[3] === 0x43
  );
}

function parseContentRangeTotalBytes(res: Response): number | undefined {
  const header = res.headers.get('content-range');
  if (!header) return undefined;
  const match = /\/(\d+)$/.exec(header.trim());
  if (!match) return undefined;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : undefined;
}

function estimateBitrateKbps(
  totalBytes: number | undefined,
  durationSec: number | undefined
): number | undefined {
  if (!totalBytes || !durationSec || durationSec <= 0) return undefined;
  const kbps = Math.round((totalBytes * 8) / durationSec / 1000);
  return kbps >= 32 && kbps <= 6_000 ? kbps : undefined;
}

function isMp3MagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 3) return false;
  // ID3v2 tag header: 'ID3' (0x49 0x44 0x33)
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return true;
  }
  // MPEG ADTS/frame sync: 11 set bits (0xFF followed by 0xE0..0xFF)
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return true;
  }
  return false;
}

const MAX_PROBE_BUFFERED_BYTES = 64 * 1024;

async function readProbePrefix(
  res: Response,
  maxBytes: number = 64
): Promise<{ bytes: Uint8Array; tooLargeUnranged: boolean }> {
  const clHeader = res.headers.get('content-length');
  const contentLength = clHeader ? Number(clHeader) : NaN;
  const isUnrangedFullBody =
    res.status === 200 &&
    (!Number.isFinite(contentLength) || contentLength > MAX_PROBE_BUFFERED_BYTES);

  if (isUnrangedFullBody) {
    const reader = res.body?.getReader?.();
    if (!reader) {
      return { bytes: new Uint8Array(0), tooLargeUnranged: true };
    }
    const collected = new Uint8Array(maxBytes);
    let offset = 0;
    try {
      while (offset < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value || value.length === 0) break;
        const take = Math.min(value.length, maxBytes - offset);
        collected.set(value.subarray(0, take), offset);
        offset += take;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return { bytes: collected.subarray(0, offset), tooLargeUnranged: false };
  }

  return { bytes: new Uint8Array(await res.arrayBuffer()), tooLargeUnranged: false };
}

async function verifyFlacProbe(
  res: Response,
  durationSec?: number
): Promise<{
  ok: boolean;
  mimeType: string;
  isFlac: boolean;
  isLossy?: boolean;
  codec: 'flac' | 'aac' | 'mp3';
  bitrateKbps?: number;
  contentRangeBytes?: number;
  rejectReason?: string;
  magicHex?: string;
}> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase().split(';')[0]?.trim() || '';
  const contentRangeBytes = parseContentRangeTotalBytes(res);
  if (ct.includes('text/html') || ct.includes('application/json')) {
    return {
      ok: false,
      mimeType: ct,
      isFlac: false,
      codec: 'flac',
      contentRangeBytes,
      rejectReason: 'probe-non-flac-ct',
    };
  }
  const isMp4Aac = ct.includes('audio/mp4') || ct.includes('audio/aac');
  if (isMp4Aac) {
    let magicHex: string | undefined;
    try {
      const { bytes: buf } = await readProbePrefix(res, 64);
      if (buf.length >= 4) magicHex = bytesToHex(buf, Math.min(buf.length, 8));
    } catch {
      // Ignore small probe body read error when headers already confirm audio/mp4.
    }
    const bitrateKbps = estimateBitrateKbps(contentRangeBytes, durationSec);
    return {
      ok: true,
      mimeType: ct,
      isFlac: false,
      isLossy: true,
      codec: 'aac',
      bitrateKbps,
      contentRangeBytes,
      magicHex,
    };
  }
  const isMp3 = ct.includes('audio/mpeg') || ct.includes('audio/mp3');
  if (isMp3) {
    let magicHex: string | undefined;
    try {
      const { bytes: buf } = await readProbePrefix(res, 64);
      if (buf.length >= 4) {
        magicHex = bytesToHex(buf, Math.min(buf.length, 8));
        if (!isMp3MagicBytes(buf)) {
          return {
            ok: false,
            mimeType: ct,
            isFlac: false,
            codec: 'mp3',
            contentRangeBytes,
            rejectReason: 'non-mp3-magic',
            magicHex,
          };
        }
      }
    } catch {
      // Ignore small probe body read error when headers already confirm audio/mpeg.
    }
    const bitrateKbps = estimateBitrateKbps(contentRangeBytes, durationSec);
    return {
      ok: true,
      mimeType: ct,
      isFlac: false,
      isLossy: true,
      codec: 'mp3',
      bitrateKbps,
      contentRangeBytes,
      magicHex,
    };
  }
  if (ct.includes('audio/ogg')) {
    return {
      ok: false,
      mimeType: ct,
      isFlac: false,
      codec: 'flac',
      contentRangeBytes,
      rejectReason: 'probe-lossy-ct',
    };
  }
  try {
    const { bytes: buf, tooLargeUnranged } = await readProbePrefix(res, 64);
    if (tooLargeUnranged) {
      return {
        ok: false,
        mimeType: ct || 'application/octet-stream',
        isFlac: false,
        codec: 'flac',
        contentRangeBytes,
        rejectReason: 'unranged-large-body',
      };
    }
    const hasMagic = isFlacMagicBytes(buf);
    if (buf.length < 4 || !hasMagic) {
      return {
        ok: false,
        mimeType: ct || 'application/octet-stream',
        isFlac: false,
        codec: 'flac',
        contentRangeBytes,
        rejectReason: buf.length < 4 ? 'empty-or-short-body' : 'non-flac-magic',
        magicHex: buf.length > 0 ? bytesToHex(buf, 4) : undefined,
      };
    }
    return {
      ok: true,
      mimeType: ct || 'audio/flac',
      isFlac: true,
      codec: 'flac',
      bitrateKbps: 1000,
      contentRangeBytes,
      magicHex: bytesToHex(buf, 4),
    };
  } catch (err) {
    return {
      ok: false,
      mimeType: ct || 'application/octet-stream',
      isFlac: false,
      codec: 'flac',
      contentRangeBytes,
      rejectReason: `probe-read-err:${err instanceof Error ? err.name : 'unknown'}`,
    };
  }
}

interface SearchBackendStep {
  via: 'conductor' | 'tracks' | 'relay';
  baseUrl: string;
  streamBaseUrl: string;
  parseMode: 'streamer' | 'relay';
  attachSession: boolean;
}

function parseSearchCandidates(
  data: Record<string, unknown>,
  parseMode: 'streamer' | 'relay'
): {
  rawCount: number;
  candidates: Array<{ id: string; title: string; artist: string; durationSec?: number; isrc?: string | null }>;
} {
  const rawRows =
    parseMode === 'streamer'
      ? (Array.isArray(data.tracks) ? data.tracks : [])
      : (Array.isArray(data.data) ? data.data : []);
  const candidates = rawRows
    .map((row) => {
      const r = row as Record<string, unknown>;
      if (r.playable === false) return null;
      const id = String(r.trackId ?? r.id ?? '').trim();
      const title = String(r.title ?? '').trim();
      if (!id || !title) return null;
      const artistNames = Array.isArray(r.artistNames)
        ? r.artistNames.map(String).join(', ')
        : String(r.artist ?? '').replace(/(?<! )&(?! )/g, ', ');
      const durRaw = Number(r.duration ?? 0);
      const durationSec = durRaw > 10_000 ? Math.round(durRaw / 1000) : durRaw;
      return {
        id,
        title,
        artist: artistNames,
        durationSec: durationSec > 0 ? durationSec : undefined,
        isrc: typeof r.isrc === 'string' ? r.isrc : null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  return { rawCount: rawRows.length, candidates };
}

async function resolveMonochrome(
  track: Track,
  config: FlacRegistryConfig,
  signal: AbortSignal
): Promise<{ result: StreamResult | null; diag: FlacAttemptDiag }> {
  const diag: FlacAttemptDiag = {
    reason: 'no-server',
    queriesTried: [],
    searchMs: 0,
    probeMs: 0,
    rowCount: 0,
    playableCount: 0,
    bestRejected: null,
    matched: null,
  };
  const servers: Array<{ url: string; kind: 'streamer' | 'relay' }> = [];
  const custom = normalizeBaseUrl(config.monochromeUrl);
  if (custom && custom !== DEFAULT_MONOCHROME_URL) {
    servers.push({ url: custom, kind: 'relay' });
  }
  servers.push({ url: DEFAULT_MONOCHROME_URL, kind: 'streamer' });

  const probeTimeoutMs = config.isPrewarm ? PREWARM_PROBE_TIMEOUT_MS : PROBE_TIMEOUT_MS;
  const searchQuery = buildSearchQuery(track.artist, track.title);

  for (const server of servers) {
    diag.server = server.url;
    if (signal.aborted) {
      diag.reason = 'aborted';
      return { result: null, diag };
    }
    if (isServerCoolingDown(server.url)) {
      diag.reason = 'cooling-down';
      continue;
    }

    const requiresSession = needsMonochromeSession(server.url);
    const session = requiresSession ? await getMonochromeSessionToken() : null;
    if (requiresSession && !session) {
      diag.reason = 'session-missing';
      logPlaybackDebug(
        'FLAC',
        'Monochrome session missing — skipping (verify in Settings > AudioLab)',
        server.url
      );
      continue;
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...(server.kind === 'relay' ? { 'X-Relay-Client': 'relay/2' } : {}),
    };

    // For Monochrome's default streamer, search `conductor.monochrome.st/catalog` first
    // (the actual web catalog index) and fall back to `tracks.monochrome.st` if conductor
    // misses or if streaming an `x:` ID fails.
    const backends: SearchBackendStep[] =
      server.kind === 'streamer'
        ? [
            {
              via: 'conductor',
              baseUrl: MONOCHROME_CATALOG_URL,
              streamBaseUrl: MONOCHROME_CONDUCTOR_STREAM_URL,
              parseMode: 'streamer',
              attachSession: false,
            },
            {
              via: 'tracks',
              baseUrl: server.url,
              streamBaseUrl: `${server.url}/track`,
              parseMode: 'streamer',
              attachSession: true,
            },
          ]
        : [
            {
              via: 'relay',
              baseUrl: server.url,
              streamBaseUrl: `${server.url}/s`,
              parseMode: 'relay',
              attachSession: true,
            },
          ];

    for (let bi = 0; bi < backends.length; bi += 1) {
      const backend = backends[bi];
      if (signal.aborted) {
        diag.reason = 'aborted';
        return { result: null, diag };
      }
      if (!searchQuery) {
        diag.reason = 'empty-query';
        break;
      }

      diag.via = backend.via;
      let match: CandidateMatch | null = null;
      let stepReason = 'no-results';
      try {
        const label = `${backend.via}:${searchQuery}`;
        diag.queriesTried.push(label);
        const baseSearchUrl =
          backend.parseMode === 'streamer'
            ? `${backend.baseUrl}/search/tracks?q=${encodeURIComponent(searchQuery)}&limit=8`
            : `${backend.baseUrl}/search?q=${encodeURIComponent(searchQuery)}&n=8`;
        const searchUrl = backend.attachSession
          ? appendMonochromeSession(baseSearchUrl, session)
          : baseSearchUrl;

        const sStart = Date.now();
        const data = await fetchJsonWithTimeout<Record<string, unknown>>(
          searchUrl,
          { headers, signal },
          SEARCH_TIMEOUT_MS
        );
        diag.searchMs += Date.now() - sStart;

        if (!data) {
          stepReason = signal.aborted ? 'aborted' : 'search-timeout-or-null';
        } else {
          const parsed = parseSearchCandidates(data, backend.parseMode);
          diag.rowCount = Math.max(diag.rowCount, parsed.rawCount);
          diag.playableCount = Math.max(diag.playableCount, parsed.candidates.length);
          const picked = pickBestCandidate(track, parsed.candidates);
          if (picked.top && (!diag.bestRejected || picked.top.score > diag.bestRejected.score)) {
            diag.bestRejected = {
              title: picked.top.title,
              artist: picked.top.artist,
              durationSec: picked.top.durationSec,
              score: picked.top.score,
            };
          }
          if (picked.match) {
            match = picked.match;
          } else if (parsed.rawCount === 0) {
            stepReason = 'no-results';
          } else if (parsed.candidates.length === 0) {
            stepReason = 'none-playable';
          } else {
            stepReason = 'score-rejected';
          }
        }
      } catch (err) {
        const errName = err instanceof Error ? err.name : 'Error';
        const errMsg = err instanceof Error ? err.message : String(err);
        diag.error = `${errName}: ${errMsg.slice(0, 80)}`;
        stepReason = isFetchAbortError(err, signal) ? 'search-timeout' : 'network-error';
      }

      if (!match) {
        diag.reason = stepReason;
        if (bi < backends.length - 1 && !signal.aborted) {
          diag.fallbackNote = `${backend.via}-${stepReason}`;
          logPlaybackDebug(
            'FLAC',
            `${backend.via} search miss "${track.title}" -> trying ${backends[bi + 1].via}`,
            `reason=${stepReason} q="${searchQuery}"`
          );
          continue;
        }
        break;
      }

      diag.matched = {
        id: match.id,
        query: searchQuery,
        score: match.score,
        durationSec: match.durationSec,
      };
      diag.bestRejected = null;

      try {
        if (server.kind === 'streamer') {
          const streamUrl = appendMonochromeSession(
            `${backend.streamBaseUrl}/${encodeURIComponent(match.id)}`,
            session
          );
          const pStart = Date.now();
          const probe = await fetchWithTimeout(
            streamUrl,
            {
              method: 'GET',
              headers: {
                ...headers,
                Range: 'bytes=0-41',
              },
              signal,
            },
            probeTimeoutMs
          );
          diag.probeMs += Date.now() - pStart;
          diag.probeStatus = probe.status;
          diag.probeCt =
            (probe.headers.get('content-type') ?? '').toLowerCase().split(';')[0]?.trim() || '';
          if (probe.status === 401 || probe.status === 403) {
            diag.reason = `probe-${probe.status}`;
            // Only clear/cooldown session when the primary `tracks` host rejects it.
            // If `conductor/stream` rejects auth separately, fall back to `tracks` first.
            if (backend.via === 'conductor' && bi < backends.length - 1 && !signal.aborted) {
              diag.fallbackNote = `${backend.via}-${diag.reason}`;
              logPlaybackDebug(
                'FLAC',
                `conductor stream auth fallback "${track.title}" -> trying ${backends[bi + 1].via}`,
                `id=${match.id} reason=${diag.reason}`
              );
              diag.matched = null;
              continue;
            }
            if (requiresSession && probe.status === 401) {
              await clearMonochromeSession();
            }
            markServerAuthFailure(server.url, server.url === DEFAULT_MONOCHROME_URL);
            break;
          }
          if (!probe.ok) {
            diag.reason = `probe-http-${probe.status}`;
            let errBody = '';
            try {
              const raw = (await probe.text()).replace(/\s+/g, ' ').trim();
              if (raw) {
                errBody = raw
                  .replace(/([?&](?:s|session|token)=)[^&\s"']+/gi, '$1[redacted]')
                  .slice(0, 120);
              }
            } catch {
              // Ignore body read error on failed probe.
            }
            if (errBody) diag.error = errBody;
            // If stream probe rejected a conductor `x:` ID, fall back to `tracks` search.
            if (bi < backends.length - 1 && !signal.aborted) {
              diag.fallbackNote = `${backend.via}-${diag.reason}`;
              logPlaybackDebug(
                'FLAC',
                `conductor x-id fallback "${track.title}" -> trying ${backends[bi + 1].via}`,
                `id=${match.id} reason=${diag.reason}${errBody ? ` body=${errBody}` : ''}`
              );
              diag.matched = null;
              continue;
            }
            break;
          }
          const verified = await verifyFlacProbe(probe, match.durationSec ?? track.durationSec);
          if (verified.magicHex) diag.magicHex = verified.magicHex;
          if (verified.contentRangeBytes !== undefined) {
            diag.contentRangeBytes = verified.contentRangeBytes;
          }
          if (!verified.ok) {
            diag.reason = verified.rejectReason ?? 'probe-non-flac';
            // If conductor returned a non-audio/rejected entry, fall back to `tracks`.
            if (bi < backends.length - 1 && !signal.aborted) {
              diag.fallbackNote = `${backend.via}-${diag.reason}`;
              logPlaybackDebug(
                'FLAC',
                `conductor non-flac fallback "${track.title}" -> trying ${backends[bi + 1].via}`,
                `id=${match.id} reason=${diag.reason} ct=${diag.probeCt}`
              );
              diag.matched = null;
              continue;
            }
            break;
          }
          diag.reason = verified.isLossy ? `ok-${verified.codec}-lossy` : 'ok';
          diag.probeCt = verified.mimeType;
          return {
            result: {
              url: streamUrl,
              source: 'flac',
              mimeType: verified.mimeType,
              codec: verified.codec,
              bitrateKbps: verified.isLossy ? verified.bitrateKbps : 1000,
              durationSec: match.durationSec ?? track.durationSec,
              headers: { 'User-Agent': headers['User-Agent'] },
            },
            diag,
          };
        }

        // Custom relay server
        const relayProbeUrl = appendMonochromeSession(
          `${server.url}/s/${encodeURIComponent(match.id)}?q=flac`,
          session
        );
        const pStart = Date.now();
        const relayProbe = await fetchWithTimeout(
          relayProbeUrl,
          {
            method: 'GET',
            headers: {
              ...headers,
              Range: 'bytes=0-41',
            },
            signal,
          },
          probeTimeoutMs
        );
        diag.probeMs += Date.now() - pStart;
        diag.probeStatus = relayProbe.status;
        diag.probeCt =
          (relayProbe.headers.get('content-type') ?? '').toLowerCase().split(';')[0]?.trim() || '';
        if (relayProbe.status === 401 || relayProbe.status === 403) {
          diag.reason = `probe-${relayProbe.status}`;
          if (requiresSession) {
            await clearMonochromeSession();
          }
          markServerAuthFailure(server.url, false);
          break;
        }
        if (!relayProbe.ok) {
          diag.reason = `probe-http-${relayProbe.status}`;
          break;
        }
        const relayStream =
          relayProbe.headers.get('X-Relay-Stream') || relayProbe.headers.get('x-relay-stream');
        if (relayStream && relayStream.startsWith('http')) {
          const verified = await verifyFlacProbe(relayProbe, match.durationSec ?? track.durationSec);
          if (verified.magicHex) diag.magicHex = verified.magicHex;
          if (verified.contentRangeBytes !== undefined) {
            diag.contentRangeBytes = verified.contentRangeBytes;
          }
          if (!verified.ok && relayProbe.headers.get('content-type')?.includes('audio/')) {
            diag.reason = verified.rejectReason ?? 'probe-non-flac';
            break;
          }
          diag.reason = verified.isLossy ? `ok-${verified.codec}-lossy` : 'ok';
          return {
            result: {
              url: relayStream,
              source: 'flac',
              mimeType: verified.ok ? verified.mimeType : 'audio/flac',
              codec: verified.ok ? verified.codec : 'flac',
              bitrateKbps: verified.ok && verified.isLossy ? verified.bitrateKbps : 1000,
              durationSec: match.durationSec ?? track.durationSec,
            },
            diag,
          };
        }
        diag.reason = 'relay-no-stream';
      } catch (err) {
        const errName = err instanceof Error ? err.name : 'Error';
        const errMsg = err instanceof Error ? err.message : String(err);
        diag.error = `${errName}: ${errMsg.slice(0, 80)}`;
        diag.reason = isFetchAbortError(err, signal) ? 'probe-timeout' : 'network-error';
        break;
      }
    }
  }

  return { result: null, diag };
}

export class FlacStreamRegistry {
  private readonly config: FlacRegistryConfig;

  constructor(config: FlacRegistryConfig = {}) {
    this.config = config;
  }

  async resolve(
    track: Track,
    overrideConfig?: Partial<FlacRegistryConfig>
  ): Promise<StreamResult | null> {
    const cfg: FlacRegistryConfig = { ...this.config, ...overrideConfig };
    const timeoutMs = cfg.timeoutMs ?? DEFAULT_FLAC_TIMEOUT_MS;
    const controller = new AbortController();
    const resolveStartedAt = Date.now();
    const timer = setTimeout(() => {
      logPlaybackDebug('FLAC', `timeout ${timeoutMs}ms for "${track.title}"`);
      controller.abort();
    }, timeoutMs);

    try {
      const mode = cfg.isPrewarm ? 'prewarm' : 'play';
      const { result: winner, diag } = await resolveMonochrome(track, cfg, controller.signal);
      const elapsedMs = Date.now() - resolveStartedAt;
      if (winner?.url) {
        const hitCodec = winner.codec ?? 'flac';
        const hitLabel =
          hitCodec === 'aac'
            ? 'HIT(AAC-LOSSY)'
            : hitCodec === 'mp3'
              ? 'HIT(MP3-LOSSY)'
              : 'HIT';
        logPlaybackDebug(
          'FLAC',
          `${hitLabel} "${track.title}" (${elapsedMs}ms) [${mode}] via=${diag.via ?? '?'}`,
          `${hitCodec} ${winner.bitrateKbps ?? '?'}kbps ${formatFlacDiag(diag)}`,
          {
            elapsedMs,
            searchMs: diag.searchMs,
            probeMs: diag.probeMs,
            score: diag.matched?.score ?? null,
            via: diag.via ?? null,
            codec: hitCodec,
            bitrateKbps: winner.bitrateKbps ?? null,
            fallback: diag.fallbackNote ?? null,
            isPrewarm: Boolean(cfg.isPrewarm),
          }
        );
        return winner;
      }
      logPlaybackDebug(
        'FLAC',
        `MISS "${track.title}" (${elapsedMs}ms) [${mode}] via=${diag.via ?? '?'} reason=${diag.reason}`,
        formatFlacDiag(diag) || 'provider=monochrome',
        {
          elapsedMs,
          searchMs: diag.searchMs,
          probeMs: diag.probeMs,
          reason: diag.reason,
          via: diag.via ?? null,
          fallback: diag.fallbackNote ?? null,
          rowCount: diag.rowCount,
          playableCount: diag.playableCount,
          bestScore: diag.bestRejected?.score ?? null,
          probeStatus: diag.probeStatus ?? null,
          isPrewarm: Boolean(cfg.isPrewarm),
        }
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const defaultFlacRegistry = new FlacStreamRegistry();
