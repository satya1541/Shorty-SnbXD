/**
 * Monochrome session manager (matching YumaPlayer's MonochromeSession.kt flow).
 *
 * The user completes the Cloudflare Turnstile check themselves inside a visible
 * WebView pointing at `https://monochrome.st/challenge`. This module exchanges
 * the resulting token with `https://apiv2.monochrome.st/session`, persists the
 * session token + expiry on-device, and attaches `?s=<session>` to requests to
 * `tracks.monochrome.st`.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { fetchWithTimeout } from '../utils';

export const MONOCHROME_CHALLENGE_URL = 'https://monochrome.st/challenge';
export const MONOCHROME_SESSION_URL = 'https://apiv2.monochrome.st/session';
export const MONOCHROME_TURNSTILE_FIELD = 'cf-turnstile-response';

const STORAGE_KEY_TOKEN = '@shorty_mono_session_v1';
const STORAGE_KEY_EXPIRES = '@shorty_mono_session_exp_v1';
const MILLIS_THRESHOLD = 10_000_000_000;
const FALLBACK_SESSION_TTL_SEC = 2_400; // 40 min fallback if server omits expiry
const MIN_VALID_MARGIN_SEC = 30;

export interface MonochromeSessionState {
  value: string;
  expiresAtSec: number;
}

export interface MonochromeSessionStatus {
  active: boolean;
  expiresAtSec: number | null;
  remainingSec: number;
}

const SESSION_HOSTS = new Set([
  'apiv2.monochrome.st',
  'apiv2n2.monochrome.st',
  'search-api.monochrome.st',
  'tracks.monochrome.st',
  'senl.monochrome.st',
]);

let cachedSession: MonochromeSessionState | null = null;
let hydrated = false;
let hydratePromise: Promise<MonochromeSessionState | null> | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Isolate listener errors.
    }
  }
}

export function subscribeMonochromeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function normalizeMonochromeExpirySec(token: string, rawExpires: unknown): number {
  const parsed =
    typeof rawExpires === 'number'
      ? rawExpires
      : typeof rawExpires === 'string'
        ? Number(rawExpires.trim())
        : NaN;
  if (Number.isFinite(parsed) && parsed > MILLIS_THRESHOLD) {
    return Math.floor(parsed / 1000);
  }
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.floor(parsed);
  }
  const prefix = Number(token.split('.')[0]);
  return Number.isFinite(prefix) && prefix > 0 ? Math.floor(prefix) : 0;
}

export async function hydrateMonochromeSession(): Promise<MonochromeSessionState | null> {
  if (hydrated) return getLiveMonochromeSession();
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const [token, expRaw] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEY_TOKEN),
        AsyncStorage.getItem(STORAGE_KEY_EXPIRES),
      ]);
      if (!hydrated) {
        const expSec = expRaw ? Number(expRaw) : 0;
        if (token && Number.isFinite(expSec) && expSec > nowSec() + MIN_VALID_MARGIN_SEC) {
          cachedSession = { value: token, expiresAtSec: expSec };
        } else {
          cachedSession = null;
        }
      }
    } catch {
      if (!hydrated) {
        cachedSession = null;
      }
    } finally {
      hydrated = true;
      hydratePromise = null;
    }
    notifyListeners();
    return getLiveMonochromeSession();
  })();
  return hydratePromise;
}

export function getLiveMonochromeSession(): MonochromeSessionState | null {
  if (!cachedSession) return null;
  if (cachedSession.expiresAtSec <= nowSec() + MIN_VALID_MARGIN_SEC) {
    return null;
  }
  return cachedSession;
}

export async function getMonochromeSessionToken(): Promise<string | null> {
  await hydrateMonochromeSession();
  return getLiveMonochromeSession()?.value ?? null;
}

export function getMonochromeSessionStatus(): MonochromeSessionStatus {
  const live = getLiveMonochromeSession();
  if (!live) {
    return { active: false, expiresAtSec: null, remainingSec: 0 };
  }
  return {
    active: true,
    expiresAtSec: live.expiresAtSec,
    remainingSec: Math.max(0, live.expiresAtSec - nowSec()),
  };
}

export function needsMonochromeSession(serverUrl: string): boolean {
  try {
    const host = new URL(serverUrl).hostname.toLowerCase();
    return SESSION_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function appendMonochromeSession(url: string, session: string | null | undefined): string {
  if (!session) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}s=${encodeURIComponent(session)}`;
}

export async function clearMonochromeSession(): Promise<void> {
  hydrated = true;
  cachedSession = null;
  notifyListeners();
  try {
    await Promise.all([
      AsyncStorage.removeItem(STORAGE_KEY_TOKEN),
      AsyncStorage.removeItem(STORAGE_KEY_EXPIRES),
    ]);
  } catch {
    // Ignore storage removal errors.
  }
  logPlaybackDebug('FLAC', 'Monochrome session cleared');
}

export async function exchangeMonochromeTurnstileToken(
  token: string
): Promise<{ ok: boolean; expiresAtSec?: number; error?: string }> {
  const trimmed = token.trim();
  if (!trimmed) {
    return { ok: false, error: 'Missing verification token.' };
  }

  try {
    const res = await fetchWithTimeout(
      MONOCHROME_SESSION_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({ token: trimmed }),
      },
      10_000
    );

    if (!res.ok) {
      logPlaybackDebug('FLAC', `session exchange HTTP ${res.status}`);
      return { ok: false, error: `Monochrome rejected the check (HTTP ${res.status}).` };
    }

    const data = (await res.json()) as { session?: string; expires?: number | string };
    const value = typeof data.session === 'string' ? data.session.trim() : '';
    if (!value) {
      return { ok: false, error: 'Server returned an empty session.' };
    }

    const current = nowSec();
    const normalizedExp = normalizeMonochromeExpirySec(value, data.expires);
    const expiresAtSec = normalizedExp > current ? normalizedExp : current + FALLBACK_SESSION_TTL_SEC;

    hydrated = true;
    cachedSession = { value, expiresAtSec };
    await Promise.all([
      AsyncStorage.setItem(STORAGE_KEY_TOKEN, value),
      AsyncStorage.setItem(STORAGE_KEY_EXPIRES, String(expiresAtSec)),
    ]);
    notifyListeners();
    logPlaybackDebug('FLAC', `Monochrome session saved (ttl=${expiresAtSec - current}s)`);
    return { ok: true, expiresAtSec };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error during session exchange.',
    };
  }
}
