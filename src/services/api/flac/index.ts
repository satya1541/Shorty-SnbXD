/**
 * Lossless FLAC provider registry (Monochrome only).
 * Uses `tracks.monochrome.st` (plus optional custom relay URL) with the user's
 * verified Monochrome session token (`?s=<session>`).
 */

import type { FlacProviderId, StreamResult, Track } from '@/types/music';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { fetchJsonWithTimeout, fetchWithTimeout, scoreTrackMatch, stripTitleNoise } from '../utils';
import {
  appendMonochromeSession,
  clearMonochromeSession,
  getMonochromeSessionToken,
  needsMonochromeSession,
} from './monochromeSession';

export * from './monochromeSession';

export const DEFAULT_MONOCHROME_URL = 'https://tracks.monochrome.st';
export const DEFAULT_FLAC_TIMEOUT_MS = 4_000;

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
}

interface CandidateMatch {
  id: string;
  title: string;
  artist: string;
  durationSec?: number;
  isrc?: string | null;
  score: number;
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
): CandidateMatch | null {
  let best: CandidateMatch | null = null;
  for (const c of candidates) {
    const score = scoreTrackMatch(track, c);
    if (score >= minScore && (!best || score > best.score)) {
      best = { ...c, score };
    }
  }
  return best;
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

async function verifyFlacProbe(res: Response): Promise<{ ok: boolean; mimeType: string; isFlac: boolean }> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase().split(';')[0]?.trim() || '';
  if (ct.includes('text/html') || ct.includes('application/json')) {
    return { ok: false, mimeType: ct, isFlac: false };
  }
  const declaredLossy =
    ct.includes('audio/mpeg') ||
    ct.includes('audio/mp3') ||
    ct.includes('audio/mp4') ||
    ct.includes('audio/aac') ||
    ct.includes('audio/ogg');
  if (declaredLossy) {
    return { ok: false, mimeType: ct, isFlac: false };
  }
  try {
    const buf = new Uint8Array(await res.arrayBuffer());
    const hasMagic = isFlacMagicBytes(buf);
    if (!hasMagic && buf.length >= 4) {
      return { ok: false, mimeType: ct || 'application/octet-stream', isFlac: false };
    }
    return {
      ok: true,
      mimeType: ct || 'audio/flac',
      isFlac: hasMagic || ct.includes('flac'),
    };
  } catch {
    return { ok: ct.includes('flac'), mimeType: ct || 'audio/flac', isFlac: ct.includes('flac') };
  }
}

async function resolveMonochrome(
  track: Track,
  config: FlacRegistryConfig,
  signal: AbortSignal
): Promise<StreamResult | null> {
  const servers: Array<{ url: string; kind: 'streamer' | 'relay' }> = [];
  const custom = normalizeBaseUrl(config.monochromeUrl);
  if (custom && custom !== DEFAULT_MONOCHROME_URL) {
    servers.push({ url: custom, kind: 'relay' });
  }
  servers.push({ url: DEFAULT_MONOCHROME_URL, kind: 'streamer' });

  const primaryArtist = track.artist.split(',')[0]?.trim() || track.artist;
  const query = `${primaryArtist} ${stripTitleNoise(track.title)}`.trim();

  for (const server of servers) {
    if (signal.aborted) return null;
    if (isServerCoolingDown(server.url)) continue;

    const requiresSession = needsMonochromeSession(server.url);
    const session = requiresSession ? await getMonochromeSessionToken() : null;
    if (requiresSession && !session) {
      logPlaybackDebug(
        'FLAC',
        'Monochrome session missing — skipping (verify in Settings > AudioLab)',
        server.url
      );
      continue;
    }

    try {
      const baseSearchUrl =
        server.kind === 'streamer'
          ? `${server.url}/search/tracks?q=${encodeURIComponent(query)}&limit=8`
          : `${server.url}/search?q=${encodeURIComponent(query)}&n=8`;
      const searchUrl = appendMonochromeSession(baseSearchUrl, session);

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...(server.kind === 'relay' ? { 'X-Relay-Client': 'relay/2' } : {}),
      };

      const data = await fetchJsonWithTimeout<Record<string, unknown>>(
        searchUrl,
        { headers, signal },
        3_500
      );
      if (!data) continue;

      const rawRows =
        server.kind === 'streamer'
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

      const match = pickBestCandidate(track, candidates);
      if (!match) continue;

      if (server.kind === 'streamer') {
        const streamUrl = appendMonochromeSession(
          `${server.url}/track/${encodeURIComponent(match.id)}`,
          session
        );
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
          2_500
        );
        if (probe.status === 401 || probe.status === 403) {
          if (requiresSession) {
            await clearMonochromeSession();
          }
          markServerAuthFailure(server.url, server.url === DEFAULT_MONOCHROME_URL);
          continue;
        }
        if (!probe.ok) continue;
        const verified = await verifyFlacProbe(probe);
        if (!verified.ok) continue;
        return {
          url: streamUrl,
          source: 'flac',
          mimeType: verified.mimeType,
          codec: 'flac',
          bitrateKbps: 1000,
          durationSec: match.durationSec ?? track.durationSec,
          headers: { 'User-Agent': headers['User-Agent'] },
        };
      }

      // Custom relay server
      const relayProbeUrl = appendMonochromeSession(
        `${server.url}/s/${encodeURIComponent(match.id)}?q=flac`,
        session
      );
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
        2_500
      );
      if (relayProbe.status === 401 || relayProbe.status === 403) {
        if (requiresSession) {
          await clearMonochromeSession();
        }
        markServerAuthFailure(server.url, false);
        continue;
      }
      if (!relayProbe.ok) continue;
      const relayStream =
        relayProbe.headers.get('X-Relay-Stream') || relayProbe.headers.get('x-relay-stream');
      if (relayStream && relayStream.startsWith('http')) {
        const verified = await verifyFlacProbe(relayProbe);
        if (!verified.ok && relayProbe.headers.get('content-type')?.includes('audio/')) {
          continue;
        }
        return {
          url: relayStream,
          source: 'flac',
          mimeType: verified.ok ? verified.mimeType : 'audio/flac',
          codec: 'flac',
          bitrateKbps: 1000,
          durationSec: match.durationSec ?? track.durationSec,
        };
      }
    } catch {
      // Try next server
    }
  }

  return null;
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
      const winner = await resolveMonochrome(track, cfg, controller.signal);
      if (winner?.url) {
        logPlaybackDebug(
          'FLAC',
          `HIT "${track.title}" (${Date.now() - resolveStartedAt}ms)`,
          `${winner.codec ?? 'flac'} ${winner.bitrateKbps ?? '?'}kbps`,
          { elapsedMs: Date.now() - resolveStartedAt }
        );
        return winner;
      }
      logPlaybackDebug(
        'FLAC',
        `MISS "${track.title}" (${Date.now() - resolveStartedAt}ms)`,
        'provider=monochrome',
        { elapsedMs: Date.now() - resolveStartedAt }
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const defaultFlacRegistry = new FlacStreamRegistry();
