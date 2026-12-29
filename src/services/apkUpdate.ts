import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { getBaseAppVersion } from '@/constants/version';

export const RELEASES_API_BASE = 'https://api.sevennova.in';
export const DEFAULT_RELEASE_CHANNEL: 'preview' | 'stable' = 'preview';

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const REQUEST_TIMEOUT_MS = 6_000;

const STORAGE_LAST_CHECK_AT = '@shorty_apk_last_check_at_v1';
const STORAGE_LAST_ETAG = '@shorty_apk_last_etag_v1';
const STORAGE_CACHED_RELEASE = '@shorty_apk_cached_release_v1';

export interface ApkReleaseInfo {
  version: string;
  versionCode: number;
  channel: 'stable' | 'preview';
  minVersion: string | null;
  forceUpdate: boolean;
  title: string | null;
  notes: string;
  fileName: string;
  sizeBytes: number | null;
  sha256: string | null;
  downloads: number;
  publishedAt: string;
  downloadUrl: string;
}

export interface ApkUpdateCheckResult {
  status: 'update-available' | 'up-to-date' | 'skipped' | 'error';
  release: ApkReleaseInfo | null;
  isForced: boolean;
  message?: string;
}

type ModalListener = (result: { release: ApkReleaseInfo; isForced: boolean } | null) => void;
const modalListeners = new Set<ModalListener>();

export function subscribeApkUpdateModal(listener: ModalListener): () => void {
  modalListeners.add(listener);
  return () => {
    modalListeners.delete(listener);
  };
}

export function showApkUpdateModal(release: ApkReleaseInfo, isForced: boolean): void {
  for (const listener of modalListeners) {
    try {
      listener({ release, isForced });
    } catch {
      // Isolate listener errors.
    }
  }
}

export function getInstalledVersionCode(): number {
  const code = Constants.expoConfig?.android?.versionCode;
  return typeof code === 'number' && Number.isFinite(code) ? code : 0;
}

export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function formatApkSize(sizeBytes: number | null | undefined): string | null {
  if (!sizeBytes || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return null;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function evaluateRelease(release: ApkReleaseInfo): { available: boolean; isForced: boolean } {
  const installedCode = getInstalledVersionCode();
  const installedVersion = getBaseAppVersion();
  const newerCode = release.versionCode > installedCode;
  const newerSemver =
    release.versionCode === installedCode &&
    compareVersions(release.version, installedVersion) > 0;
  const available = newerCode || newerSemver;
  const belowMin = Boolean(
    release.minVersion && compareVersions(installedVersion, release.minVersion) < 0
  );
  return { available, isForced: available && (release.forceUpdate || belowMin) };
}

export async function checkForApkUpdate(options?: {
  force?: boolean;
  channel?: 'preview' | 'stable';
  openModalIfAvailable?: boolean;
}): Promise<ApkUpdateCheckResult> {
  if (Platform.OS !== 'android') {
    return { status: 'skipped', release: null, isForced: false };
  }

  const force = Boolean(options?.force);
  const channel = options?.channel ?? DEFAULT_RELEASE_CHANNEL;

  if (!force) {
    try {
      const lastCheckRaw = await AsyncStorage.getItem(STORAGE_LAST_CHECK_AT);
      const lastCheck = lastCheckRaw ? Number(lastCheckRaw) : 0;
      if (Number.isFinite(lastCheck) && Date.now() - lastCheck < CHECK_INTERVAL_MS) {
        return { status: 'skipped', release: null, isForced: false };
      }
    } catch {
      // Proceed with check if storage fails.
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (!force) {
      const savedEtag = await AsyncStorage.getItem(STORAGE_LAST_ETAG).catch(() => null);
      if (savedEtag) {
        headers['If-None-Match'] = savedEtag;
      }
    }

    const res = await fetch(
      `${RELEASES_API_BASE}/v1/releases/latest?channel=${encodeURIComponent(channel)}`,
      { method: 'GET', headers, signal: controller.signal }
    );

    await AsyncStorage.setItem(STORAGE_LAST_CHECK_AT, String(Date.now())).catch(() => {});

    let release: ApkReleaseInfo | null = null;

    if (res.status === 304) {
      const cachedRaw = await AsyncStorage.getItem(STORAGE_CACHED_RELEASE).catch(() => null);
      if (cachedRaw) {
        try {
          release = JSON.parse(cachedRaw) as ApkReleaseInfo;
        } catch {
          release = null;
        }
      }
    } else if (res.ok) {
      const etag = res.headers.get('etag');
      if (etag) {
        await AsyncStorage.setItem(STORAGE_LAST_ETAG, etag).catch(() => {});
      }
      const data = (await res.json()) as Partial<ApkReleaseInfo>;
      if (
        typeof data.version === 'string' &&
        typeof data.versionCode === 'number' &&
        typeof data.downloadUrl === 'string'
      ) {
        release = {
          version: data.version,
          versionCode: data.versionCode,
          channel: data.channel === 'stable' ? 'stable' : 'preview',
          minVersion: typeof data.minVersion === 'string' ? data.minVersion : null,
          forceUpdate: Boolean(data.forceUpdate),
          title: typeof data.title === 'string' ? data.title : null,
          notes: typeof data.notes === 'string' ? data.notes : '',
          fileName: typeof data.fileName === 'string' ? data.fileName : `shorty-${data.version}.apk`,
          sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : null,
          sha256: typeof data.sha256 === 'string' ? data.sha256 : null,
          downloads: typeof data.downloads === 'number' ? data.downloads : 0,
          publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : '',
          downloadUrl: data.downloadUrl,
        };
        await AsyncStorage.setItem(STORAGE_CACHED_RELEASE, JSON.stringify(release)).catch(() => {});
      }
    } else if (res.status === 404) {
      return { status: 'up-to-date', release: null, isForced: false, message: 'No APK releases yet' };
    } else {
      return { status: 'error', release: null, isForced: false, message: `HTTP ${res.status}` };
    }

    if (!release) {
      return { status: 'up-to-date', release: null, isForced: false };
    }

    const { available, isForced } = evaluateRelease(release);
    if (available) {
      if (options?.openModalIfAvailable !== false) {
        showApkUpdateModal(release, isForced);
      }
      return { status: 'update-available', release, isForced };
    }

    return {
      status: 'up-to-date',
      release,
      isForced: false,
      message: `Up to date (v${getBaseAppVersion()})`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to check for updates';
    return { status: 'error', release: null, isForced: false, message };
  } finally {
    clearTimeout(timer);
  }
}
