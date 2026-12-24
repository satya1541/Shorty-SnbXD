/**
 * Shorty Unified Debug Diagnostics Logger (default: OFF).
 *
 * CLEAN REMOVAL MANIFEST — searching `playbackDebugLog` finds 100% of hooks:
 * - src/services/diagnostics/playbackDebugLog.ts   (this file)
 * - src/app/settings/debug.tsx                     (viewer, toggle, JSON export)
 * - src/app/settings/index.tsx                     (Diagnostics row link)
 * - src/app/_layout.tsx                            (settings/debug route)
 * - src/contexts/AudioContext.tsx                  (TTFS, preload, slot, EOF, like, lockscreen, error)
 * - src/services/api/streamResolver.ts             (cache, hedge, JioSaavn 320k, FLAC, cross-match)
 * - src/services/api/innertube/index.ts            (visitorData, client errors, cooldowns, waves)
 * - src/services/api/jiosaavn.ts                   (search/getSong timings & failures)
 * - src/services/api/flac/index.ts                 (FLAC provider attempts, timeouts, 401 cooldowns)
 * - src/services/queue/queueManager.ts             (radio init, empty responses, pagination, skips)
 * - src/app/(tabs)/search.tsx                      (search query latency, counts, errors)
 * - src/components/yds/NetworkStatusBanner.tsx     (offline/reconnected transitions)
 * - plugins/withExpoAudioBackgroundFix.js          (native #8 PlaybackException errorCodeName/HTTP)
 * - scripts/patch-expo-audio.js                    (marker check for errorCodeName)
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

export type DebugLogTag =
  | 'TTFS'
  | 'RESOLVE'
  | 'INNERTUBE'
  | 'SAAVN'
  | 'FLAC'
  | 'PLAYER'
  | 'SLOT'
  | 'PRELOAD'
  | 'SKIP'
  | 'EOF'
  | 'QUEUE'
  | 'LOCKSCREEN'
  | 'SEARCH'
  | 'LIKE'
  | 'NETWORK'
  | 'FALLBACK'
  | 'ERROR';

export interface DebugLogEntry {
  id: number;
  ts: number;
  iso: string;
  tag: DebugLogTag;
  message: string;
  detail?: string;
  data?: Record<string, string | number | boolean | null>;
}

const STORAGE_KEY = '@shorty_debug_enabled_v1';
const MAX_ENTRIES = 500;

let debugEnabled = false;
let hydrated = false;
let nextId = 1;
const entries: DebugLogEntry[] = [];
const listeners = new Set<() => void>();
const stateListeners = new Set<(enabled: boolean) => void>();

function notifyLogListeners(): void {
  if (listeners.size === 0) return;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors.
    }
  }
}

function notifyStateListeners(): void {
  for (const listener of stateListeners) {
    try {
      listener(debugEnabled);
    } catch {
      // Isolate subscriber errors.
    }
  }
}

function sanitizeText(raw?: string): string | undefined {
  if (!raw) return undefined;
  return raw
    .replace(/([?&](?:sig|signature|lsig|token|po_token|cookie|api_key)=)[^&\s]+/gi, '$1<redacted>')
    .slice(0, 400);
}

/**
 * Hydrates persisted debug toggle state on app startup (default: false / OFF).
 */
export async function hydratePlaybackDebugEnabled(): Promise<boolean> {
  if (hydrated) return debugEnabled;
  hydrated = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    debugEnabled = raw === 'true';
  } catch {
    debugEnabled = false;
  }
  notifyStateListeners();
  return debugEnabled;
}

export function isPlaybackDebugEnabled(): boolean {
  return debugEnabled;
}

export async function setPlaybackDebugEnabled(enabled: boolean): Promise<void> {
  hydrated = true;
  debugEnabled = Boolean(enabled);
  notifyStateListeners();
  try {
    await AsyncStorage.setItem(STORAGE_KEY, debugEnabled ? 'true' : 'false');
  } catch {
    // Ignore storage write errors.
  }
  if (debugEnabled) {
    // Record an explicit marker when the user turns debugging on.
    const now = Date.now();
    entries.unshift({
      id: nextId++,
      ts: now,
      iso: new Date(now).toISOString(),
      tag: 'PLAYER',
      message: 'Debug recording enabled',
      detail: `v${Constants.expoConfig?.version ?? 'unknown'} (${Platform.OS} ${String(Platform.Version)})`,
    });
    if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
    notifyLogListeners();
  }
}

export function subscribePlaybackDebugEnabled(
  listener: (enabled: boolean) => void
): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/**
 * Zero-overhead when disabled (`if (!debugEnabled) return;`).
 * When enabled, appends structured diagnostics to an in-memory ring buffer (max 500).
 */
export function logPlaybackDebug(
  tag: DebugLogTag,
  message: string,
  detail?: string,
  data?: Record<string, string | number | boolean | null>
): void {
  if (!debugEnabled) return;

  const now = Date.now();
  const entry: DebugLogEntry = {
    id: nextId++,
    ts: now,
    iso: new Date(now).toISOString(),
    tag,
    message: message.slice(0, 200),
    ...(detail ? { detail: sanitizeText(detail) } : {}),
    ...(data ? { data } : {}),
  };
  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) {
    entries.length = MAX_ENTRIES;
  }
  notifyLogListeners();
}

export function getPlaybackDebugLogs(): DebugLogEntry[] {
  return entries.slice();
}

export function clearPlaybackDebugLogs(): void {
  entries.length = 0;
  notifyLogListeners();
}

export function subscribePlaybackDebugLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function formatDebugTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function buildSummary(): Record<string, number | null> {
  let errorCount = 0;
  let fallbackCount = 0;
  let ttfsSum = 0;
  let ttfsCount = 0;
  let maxTtfs = 0;
  let resolveCount = 0;
  let cacheHits = 0;

  for (const e of entries) {
    if (e.tag === 'ERROR') errorCount += 1;
    if (e.tag === 'FALLBACK') fallbackCount += 1;
    if (e.tag === 'TTFS' && typeof e.data?.ttfsMs === 'number') {
      ttfsSum += e.data.ttfsMs;
      ttfsCount += 1;
      if (e.data.ttfsMs > maxTtfs) maxTtfs = e.data.ttfsMs;
    }
    if (e.tag === 'RESOLVE') {
      resolveCount += 1;
      if (e.data?.cacheHit === true) cacheHits += 1;
    }
  }

  return {
    totalEntries: entries.length,
    errorCount,
    fallbackCount,
    ttfsSamples: ttfsCount,
    avgTtfsMs: ttfsCount > 0 ? Math.round(ttfsSum / ttfsCount) : null,
    maxTtfsMs: ttfsCount > 0 ? maxTtfs : null,
    resolveCount,
    cacheHits,
  };
}

/**
 * Exports a clean, structured JSON log file (`schema: "shorty-debug-v1"`)
 * ordered chronologically so it is easy to inspect and diagnose directly.
 */
export function buildPlaybackDebugJsonExport(): string {
  const payload = {
    schema: 'shorty-debug-v1',
    exportedAt: new Date().toISOString(),
    meta: {
      appVersion: Constants.expoConfig?.version ?? 'unknown',
      runtimeVersion: Updates.runtimeVersion ?? null,
      channel: Updates.channel ?? null,
      updateId: Updates.updateId ?? null,
      platform: Platform.OS,
      osVersion: String(Platform.Version),
      debugEnabled,
    },
    summary: buildSummary(),
    entries: entries.slice().reverse(),
  };
  return JSON.stringify(payload, null, 2);
}

export function formatPlaybackDebugReport(): string {
  const summary = buildSummary();
  const header = [
    `Shorty Debug Report (v${Constants.expoConfig?.version ?? 'unknown'} | ${Platform.OS} ${String(Platform.Version)} | ch=${Updates.channel ?? 'none'})`,
    `Entries: ${summary.totalEntries} | Errors: ${summary.errorCount} | Fallbacks: ${summary.fallbackCount} | Avg TTFS: ${summary.avgTtfsMs ?? 'n/a'}ms (max ${summary.maxTtfsMs ?? 'n/a'}ms)`,
    `---`,
  ].join('\n');

  if (entries.length === 0) {
    return `${header}\n(no entries recorded)`;
  }

  const lines = entries
    .slice()
    .reverse()
    .map((e) => {
      const dataStr = e.data ? ` ${JSON.stringify(e.data)}` : '';
      return `[${formatDebugTime(e.ts)}] [${e.tag}] ${e.message}${e.detail ? ` | ${e.detail}` : ''}${dataStr}`;
    });

  return `${header}\n${lines.join('\n')}`;
}
