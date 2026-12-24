/**
 * Shazam audio recognition client (C6).
 * Ported from Inspiration/YumaPlayer-main/shazamkit/Shazam.kt.
 *
 * Uses optional native `shorty-native` signature generator when present in a dev build,
 * otherwise posts a pre-generated signature URI (or returns a clean graceful error when
 * raw PCM/audio cannot be fingerprinted in pure JS without the native module).
 */

import type { ShazamMatch } from '@/types/music';
import { fetchWithTimeout, upscaleThumbnailUrl, uuidv4 } from './utils';

const SHAZAM_ENDPOINT_BASE = 'https://amp.shazam.com/discovery/v5/en/US/android/-/tag';
const SHAZAM_USER_AGENTS = [
  'Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)',
  'Dalvik/1.6.0 (Linux; U; Android 4.4.2; SM-T210 Build/KOT49H)',
  'Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-P905V Build/LMY47X)',
  'Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)',
];
const SHAZAM_TIMEZONES = [
  'Europe/Paris',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Tokyo',
  'Asia/Dubai',
];

export interface ShazamRecognitionResult {
  ok: boolean;
  match: ShazamMatch | null;
  error?: string;
  requiresNativeModule?: boolean;
}

interface ShazamNativeModule {
  generateShazamSignature?: (base64Audio: string, sampleRate: number) => Promise<{
    uri: string;
    sampleMs: number;
  }>;
}

function getOptionalNativeShazam(): ShazamNativeModule | null {
  try {
    // Dynamic lookup avoids bundler failure when running in Expo Go / Web
    // without the optional `shorty-native` module compiled in.
    const req = (globalThis as Record<string, unknown>).__shortyNativeModules as
      | { shazam?: ShazamNativeModule }
      | undefined;
    if (req?.shazam?.generateShazamSignature) {
      return req.shazam;
    }
    return null;
  } catch {
    return null;
  }
}

function parseShazamResponse(payload: Record<string, unknown>): ShazamMatch | null {
  const track = payload.track as Record<string, unknown> | undefined;
  if (!track || typeof track !== 'object') return null;

  const title = typeof track.title === 'string' ? track.title.trim() : '';
  const artist = typeof track.subtitle === 'string' ? track.subtitle.trim() : '';
  if (!title) return null;

  const sections = Array.isArray(track.sections)
    ? (track.sections as Array<Record<string, unknown>>)
    : [];
  const songSection = sections.find((s) => s?.type === 'SONG');
  const metadata = Array.isArray(songSection?.metadata)
    ? (songSection.metadata as Array<Record<string, unknown>>)
    : [];
  const albumEntry = metadata.find((m) => m?.title === 'Album');
  const album = typeof albumEntry?.text === 'string' ? albumEntry.text : null;

  const images = track.images as Record<string, unknown> | undefined;
  const rawThumb =
    (typeof images?.coverarthq === 'string' ? images.coverarthq : null) ||
    (typeof images?.coverart === 'string' ? images.coverart : null);
  const thumbnailUrl = upscaleThumbnailUrl(rawThumb, 1200);

  let youtubeId: string | null = null;
  const hub = track.hub as Record<string, unknown> | undefined;
  const options = Array.isArray(hub?.options)
    ? (hub.options as Array<Record<string, unknown>>)
    : [];
  const videoOption = options.find(
    (o) => typeof o?.type === 'string' && o.type.toLowerCase().includes('video')
  );
  const actions = Array.isArray(videoOption?.actions)
    ? (videoOption.actions as Array<Record<string, unknown>>)
    : [];
  const uri = typeof actions[0]?.uri === 'string' ? actions[0].uri : '';
  if (uri) {
    const vMatch = uri.match(/[?&]v=([A-Za-z0-9_-]{11})/) || uri.match(/\/([A-Za-z0-9_-]{11})(?:$|\?)/);
    if (vMatch?.[1]) youtubeId = vMatch[1];
  }

  return {
    id:
      (typeof track.key === 'string' && track.key) ||
      (typeof payload.tagid === 'string' && payload.tagid) ||
      uuidv4(),
    title,
    artist: artist || 'Unknown Artist',
    album,
    thumbnailUrl,
    youtubeId,
    matchedAt: Date.now(),
  };
}

/**
 * Recognizes an audio sample using Shazam's discovery API.
 * If `base64Audio` is already a `data:audio/vnd.shazam.sig;base64,...` signature URI,
 * it is submitted directly. Otherwise, the function attempts to use the optional
 * `shorty-native` fingerprint bridge and returns a clean fallback error if absent.
 */
export async function recognizeAudioSample(
  base64Audio: string,
  sampleRate: number = 16000,
  opts?: { sampleDurationMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<ShazamRecognitionResult> {
  const input = (base64Audio ?? '').trim();
  if (!input) {
    return { ok: false, match: null, error: 'Audio sample is empty.' };
  }

  let signatureUri: string | null = null;
  let sampleMs = opts?.sampleDurationMs ?? 6000;

  if (input.startsWith('data:audio/vnd.shazam.sig;base64,')) {
    signatureUri = input;
  } else {
    const nativeBridge = getOptionalNativeShazam();
    if (!nativeBridge?.generateShazamSignature) {
      return {
        ok: false,
        match: null,
        requiresNativeModule: true,
        error:
          'Song recognition requires the native Shazam fingerprint module (shorty-native) in a custom development build.',
      };
    }
    try {
      const sig = await nativeBridge.generateShazamSignature(input, sampleRate);
      if (!sig?.uri) {
        return { ok: false, match: null, error: 'Failed to generate audio fingerprint.' };
      }
      signatureUri = sig.uri;
      if (sig.sampleMs > 0) sampleMs = sig.sampleMs;
    } catch (err) {
      return {
        ok: false,
        match: null,
        error: err instanceof Error ? err.message : 'Native audio fingerprinting failed.',
      };
    }
  }

  const uuid1 = uuidv4(true);
  const uuid2 = uuidv4(false);
  const timestamp = Math.floor(Date.now() / 1000);
  const url =
    `${SHAZAM_ENDPOINT_BASE}/${uuid1}/${uuid2}` +
    `?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3`;

  const body = {
    geolocation: {
      altitude: Math.random() * 400 + 100,
      latitude: Math.random() * 180 - 90,
      longitude: Math.random() * 360 - 180,
    },
    signature: {
      samplems: sampleMs,
      timestamp,
      uri: signatureUri,
    },
    timestamp,
    timezone: SHAZAM_TIMEZONES[Math.floor(Math.random() * SHAZAM_TIMEZONES.length)],
  };

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': SHAZAM_USER_AGENTS[Math.floor(Math.random() * SHAZAM_USER_AGENTS.length)],
          'Content-Language': 'en_US',
        },
        body: JSON.stringify(body),
      },
      opts?.timeoutMs ?? 15_000,
      opts?.fetchImpl
    );

    if (res.status === 429) {
      return { ok: false, match: null, error: 'Shazam rate limit reached. Please try again shortly.' };
    }
    if (res.status === 404) {
      return { ok: false, match: null, error: 'No matching song found.' };
    }
    if (!res.ok) {
      return { ok: false, match: null, error: `Shazam recognition failed (HTTP ${res.status}).` };
    }

    const payload = (await res.json()) as Record<string, unknown>;
    const match = parseShazamResponse(payload);
    if (!match) {
      return { ok: false, match: null, error: 'No matching song found.' };
    }
    return { ok: true, match };
  } catch (err) {
    return {
      ok: false,
      match: null,
      error: err instanceof Error ? err.message : 'Network error contacting Shazam.',
    };
  }
}
