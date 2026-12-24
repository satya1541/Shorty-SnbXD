/**
 * Scrobbling client for Last.fm, Libre.fm, and ListenBrainz (C4).
 * Uses crypto-js MD5 for `api_sig` and AsyncStorage for persistent offline retry queue.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import MD5 from 'crypto-js/md5';
import type { ScrobbleConfig, Track } from '@/types/music';
import { fetchWithTimeout } from './utils';

export const LASTFM_API_URL = 'https://ws.audioscrobbler.com/2.0/';
export const LIBREFM_API_URL = 'https://libre.fm/2.0/';
export const LISTENBRAINZ_SUBMIT_URL = 'https://api.listenbrainz.org/1/submit-listens';
export const LISTENBRAINZ_VALIDATE_URL = 'https://api.listenbrainz.org/1/validate-token';

const PENDING_STORAGE_KEY = '@shorty_scrobble_retry_queue_v1';
const MAX_PENDING_ITEMS = 200;

export type ScrobbleProviderId = 'lastfm' | 'librefm' | 'listenbrainz';

export interface ScrobblePayload {
  artist: string;
  track: string;
  album?: string;
  durationSec?: number;
  timestampSec: number;
}

export interface PendingScrobbleItem {
  id: string;
  provider: ScrobbleProviderId;
  payload: ScrobblePayload;
  queuedAtMs: number;
  attempts: number;
}

/**
 * Computes Last.fm / Libre.fm `api_sig`:
 * Sort keys alphabetically (excluding `format`, `callback`, `api_sig`),
 * concatenate `key + value`, append `apiSecret`, and return lowercase MD5 hex.
 */
export function computeApiSig(params: Record<string, string>, apiSecret: string): string {
  const excluded = new Set(['format', 'callback', 'api_sig']);
  const keys = Object.keys(params)
    .filter((k) => !excluded.has(k) && params[k] !== undefined && params[k] !== null)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let base = '';
  for (const k of keys) {
    base += k + params[k];
  }
  return MD5(base + apiSecret).toString().toLowerCase();
}

function buildSignedFormBody(params: Record<string, string>, apiSecret: string): string {
  const sig = computeApiSig(params, apiSecret);
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) sp.append(k, v);
  sp.append('api_sig', sig);
  sp.append('format', 'json');
  return sp.toString();
}

async function postAudioscrobbler(
  endpoint: string,
  params: Record<string, string>,
  apiSecret: string
): Promise<{ ok: boolean; retryable: boolean; data?: Record<string, unknown>; error?: string }> {
  try {
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          Accept: 'application/json',
        },
        body: buildSignedFormBody(params, apiSecret),
      },
      8_000
    );
    const text = await res.text();
    let json: Record<string, unknown> | undefined;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    } catch {
      json = undefined;
    }

    if (json && typeof json.error === 'number') {
      const code = json.error;
      return {
        ok: false,
        retryable: code === 11 || code === 16 || code === 29,
        data: json,
        error: typeof json.message === 'string' ? json.message : `API error ${code}`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        retryable: res.status >= 500 || res.status === 429 || res.status === 408,
        error: `HTTP ${res.status}`,
      };
    }

    return { ok: true, retryable: false, data: json };
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

async function postListenBrainz(
  listenType: 'playing_now' | 'single',
  token: string,
  payload: ScrobblePayload
): Promise<{ ok: boolean; retryable: boolean; error?: string }> {
  const trackMetadata: Record<string, unknown> = {
    artist_name: payload.artist,
    track_name: payload.track,
    additional_info: {
      submission_client: 'Shorty',
      ...(payload.durationSec && payload.durationSec > 0
        ? { duration_ms: Math.round(payload.durationSec * 1000) }
        : {}),
    },
  };
  if (payload.album) trackMetadata.release_name = payload.album;

  const body =
    listenType === 'playing_now'
      ? { listen_type: 'playing_now', payload: [{ track_metadata: trackMetadata }] }
      : {
          listen_type: 'single',
          payload: [{ listened_at: Math.floor(payload.timestampSec), track_metadata: trackMetadata }],
        };

  try {
    const res = await fetchWithTimeout(
      LISTENBRAINZ_SUBMIT_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Token ${token.trim()}`,
        },
        body: JSON.stringify(body),
      },
      8_000
    );
    if (res.ok) return { ok: true, retryable: false };
    return {
      ok: false,
      retryable: res.status >= 500 || res.status === 429 || res.status === 408,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

function toPayload(track: Track, timestampSec?: number): ScrobblePayload {
  return {
    artist: track.artist.split(',')[0]?.trim() || track.artist,
    track: track.title,
    album: track.albumName ?? undefined,
    durationSec: track.durationSec > 0 ? Math.round(track.durationSec) : undefined,
    timestampSec: timestampSec ?? Math.floor(Date.now() / 1000),
  };
}

export async function getPendingScrobbles(): Promise<PendingScrobbleItem[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PendingScrobbleItem[]) : [];
  } catch {
    return [];
  }
}

async function savePendingScrobbles(items: PendingScrobbleItem[]): Promise<void> {
  try {
    await AsyncStorage.setItem(
      PENDING_STORAGE_KEY,
      JSON.stringify(items.slice(-MAX_PENDING_ITEMS))
    );
  } catch {
    // Ignore storage write failure
  }
}

async function enqueuePending(provider: ScrobbleProviderId, payload: ScrobblePayload): Promise<void> {
  const existing = await getPendingScrobbles();
  existing.push({
    id: `${provider}:${payload.timestampSec}:${payload.artist}:${payload.track}`,
    provider,
    payload,
    queuedAtMs: Date.now(),
    attempts: 1,
  });
  await savePendingScrobbles(existing);
}

export async function sendNowPlaying(
  track: Track,
  config: ScrobbleConfig
): Promise<Partial<Record<ScrobbleProviderId, boolean>>> {
  const out: Partial<Record<ScrobbleProviderId, boolean>> = {};
  const payload = toPayload(track);
  const jobs: Promise<void>[] = [];

  if (config.lastFmEnabled && config.lastFmApiKey && config.lastFmSecret && config.lastFmSessionKey) {
    jobs.push(
      postAudioscrobbler(
        LASTFM_API_URL,
        {
          method: 'track.updateNowPlaying',
          api_key: config.lastFmApiKey,
          sk: config.lastFmSessionKey,
          artist: payload.artist,
          track: payload.track,
          ...(payload.album ? { album: payload.album } : {}),
          ...(payload.durationSec ? { duration: String(payload.durationSec) } : {}),
        },
        config.lastFmSecret
      ).then((r) => {
        out.lastfm = r.ok;
      })
    );
  }

  if (config.libreFmEnabled && config.lastFmApiKey && config.lastFmSecret && config.libreFmSessionKey) {
    jobs.push(
      postAudioscrobbler(
        LIBREFM_API_URL,
        {
          method: 'track.updateNowPlaying',
          api_key: config.lastFmApiKey,
          sk: config.libreFmSessionKey,
          artist: payload.artist,
          track: payload.track,
          ...(payload.album ? { album: payload.album } : {}),
          ...(payload.durationSec ? { duration: String(payload.durationSec) } : {}),
        },
        config.lastFmSecret
      ).then((r) => {
        out.librefm = r.ok;
      })
    );
  }

  if (config.listenBrainzEnabled && config.listenBrainzToken) {
    jobs.push(
      postListenBrainz('playing_now', config.listenBrainzToken, payload).then((r) => {
        out.listenbrainz = r.ok;
      })
    );
  }

  await Promise.allSettled(jobs);
  return out;
}

export async function submitScrobble(
  track: Track,
  config: ScrobbleConfig,
  startedAtSec?: number
): Promise<{
  succeeded: ScrobbleProviderId[];
  queued: ScrobbleProviderId[];
}> {
  const succeeded: ScrobbleProviderId[] = [];
  const queued: ScrobbleProviderId[] = [];
  const payload = toPayload(track, startedAtSec);

  const sendAudioscrobblerScrobble = async (
    id: 'lastfm' | 'librefm',
    endpoint: string,
    sessionKey: string
  ) => {
    const res = await postAudioscrobbler(
      endpoint,
      {
        method: 'track.scrobble',
        api_key: config.lastFmApiKey,
        sk: sessionKey,
        'artist[0]': payload.artist,
        'track[0]': payload.track,
        'timestamp[0]': String(Math.floor(payload.timestampSec)),
        ...(payload.album ? { 'album[0]': payload.album } : {}),
        ...(payload.durationSec ? { 'duration[0]': String(payload.durationSec) } : {}),
      },
      config.lastFmSecret
    );
    if (res.ok) succeeded.push(id);
    else if (res.retryable) {
      await enqueuePending(id, payload);
      queued.push(id);
    }
  };

  if (config.lastFmEnabled && config.lastFmApiKey && config.lastFmSecret && config.lastFmSessionKey) {
    await sendAudioscrobblerScrobble('lastfm', LASTFM_API_URL, config.lastFmSessionKey);
  }
  if (config.libreFmEnabled && config.lastFmApiKey && config.lastFmSecret && config.libreFmSessionKey) {
    await sendAudioscrobblerScrobble('librefm', LIBREFM_API_URL, config.libreFmSessionKey);
  }
  if (config.listenBrainzEnabled && config.listenBrainzToken) {
    const res = await postListenBrainz('single', config.listenBrainzToken, payload);
    if (res.ok) succeeded.push('listenbrainz');
    else if (res.retryable) {
      await enqueuePending('listenbrainz', payload);
      queued.push('listenbrainz');
    }
  }

  return { succeeded, queued };
}

export async function flushPendingScrobbles(
  config: ScrobbleConfig
): Promise<{ flushed: number; remaining: number }> {
  const pending = await getPendingScrobbles();
  if (pending.length === 0) return { flushed: 0, remaining: 0 };

  const remaining: PendingScrobbleItem[] = [];
  let flushed = 0;

  for (const item of pending) {
    let outcome: { ok: boolean; retryable: boolean } = { ok: false, retryable: false };
    if (item.provider === 'lastfm' && config.lastFmSessionKey && config.lastFmApiKey && config.lastFmSecret) {
      outcome = await postAudioscrobbler(
        LASTFM_API_URL,
        {
          method: 'track.scrobble',
          api_key: config.lastFmApiKey,
          sk: config.lastFmSessionKey,
          'artist[0]': item.payload.artist,
          'track[0]': item.payload.track,
          'timestamp[0]': String(Math.floor(item.payload.timestampSec)),
        },
        config.lastFmSecret
      );
    } else if (item.provider === 'librefm' && config.libreFmSessionKey && config.lastFmApiKey && config.lastFmSecret) {
      outcome = await postAudioscrobbler(
        LIBREFM_API_URL,
        {
          method: 'track.scrobble',
          api_key: config.lastFmApiKey,
          sk: config.libreFmSessionKey,
          'artist[0]': item.payload.artist,
          'track[0]': item.payload.track,
          'timestamp[0]': String(Math.floor(item.payload.timestampSec)),
        },
        config.lastFmSecret
      );
    } else if (item.provider === 'listenbrainz' && config.listenBrainzToken) {
      outcome = await postListenBrainz('single', config.listenBrainzToken, item.payload);
    }

    if (outcome.ok) {
      flushed++;
    } else if (outcome.retryable && item.attempts < 5) {
      remaining.push({ ...item, attempts: item.attempts + 1 });
    }
  }

  await savePendingScrobbles(remaining);
  return { flushed, remaining: remaining.length };
}

export async function validateListenBrainzToken(
  token: string
): Promise<{ valid: boolean; username?: string }> {
  if (!token.trim()) return { valid: false };
  try {
    const res = await fetchWithTimeout(
      LISTENBRAINZ_VALIDATE_URL,
      {
        headers: {
          Accept: 'application/json',
          Authorization: `Token ${token.trim()}`,
        },
      },
      6_000
    );
    if (!res.ok) return { valid: false };
    const data = (await res.json()) as { valid?: boolean; user_name?: string };
    return { valid: Boolean(data.valid), username: data.user_name };
  } catch {
    return { valid: false };
  }
}

export async function authenticateMobileSession(
  provider: 'lastfm' | 'librefm',
  username: string,
  password: string,
  apiKey: string,
  apiSecret: string
): Promise<{ ok: boolean; sessionKey?: string; username?: string; error?: string }> {
  const endpoint = provider === 'librefm' ? LIBREFM_API_URL : LASTFM_API_URL;
  const res = await postAudioscrobbler(
    endpoint,
    {
      method: 'auth.getMobileSession',
      api_key: apiKey,
      username: username.trim(),
      password,
    },
    apiSecret
  );
  if (!res.ok) return { ok: false, error: res.error ?? 'Authentication failed' };
  const session = res.data?.session as { key?: string; name?: string } | undefined;
  if (!session?.key) return { ok: false, error: 'Missing session key in response' };
  return { ok: true, sessionKey: session.key, username: session.name ?? username.trim() };
}
