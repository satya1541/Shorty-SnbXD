import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type {
  AiConfig,
  AudioLabSettings,
  PlaybackSettings,
  QueueSnapshot,
  SavedAccount,
  ScrobbleConfig,
} from '@/types/music';

/**
 * Storage keys persisted in AsyncStorage (non-secret metadata & preferences).
 */
export const STORAGE_KEYS = {
  playbackSettings: '@shorty_playback_settings_v1',
  audioLabSettings: '@shorty_audio_lab_settings_v1',
  scrobbleConfig: '@shorty_scrobble_config_v1',
  aiConfig: '@shorty_ai_config_v1',
  queueSnapshot: '@shorty_queue_snapshot_v1',
  savedAccounts: '@shorty_saved_accounts_v1',
  speedDialPins: '@shorty_speed_dial_pins_v1',
} as const;

/**
 * Keys stored inside expo-secure-store (falls back to SafeStorage on web).
 * NOTE: SecureStore keys may only contain alphanumeric chars, '.', '-', and '_'.
 */
export const SECURE_KEYS = {
  youtubeCookie: 'shorty.youtube.cookie',
  poToken: 'shorty.youtube.po_token',
  lastFmApiKey: 'shorty.scrobble.lastfm.api_key',
  lastFmSecret: 'shorty.scrobble.lastfm.secret',
  lastFmSessionKey: 'shorty.scrobble.lastfm.session_key',
  libreFmSessionKey: 'shorty.scrobble.librefm.session_key',
  listenBrainzToken: 'shorty.scrobble.listenbrainz.token',
  aiApiKey: 'shorty.ai.api_key',
  qobuzAuthToken: 'shorty.audio_lab.qobuz.auth_token',
  qobuzAppSecret: 'shorty.audio_lab.qobuz.app_secret',
  accountCookiePrefix: 'shorty.account.cookie.',
} as const;

export type SpeedDialPinType = 'song' | 'album' | 'artist' | 'playlist';

export interface SpeedDialPin {
  id: string;
  type: SpeedDialPinType;
  pinnedAt?: number;
}

const DEFAULT_EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const DEFAULT_PLAYBACK_SETTINGS: PlaybackSettings = {
  crossfadeSeconds: 0,
  gaplessEnabled: true,
  autoLoadMore: true,
  hideExplicit: false,
  hideVideo: false,
  sponsorBlockEnabled: true,
  sponsorCategories: ['music_offtopic', 'intro', 'outro', 'sponsor', 'selfpromo'],
  streamingQuality: 'lossless',
  playbackSpeed: 1.0,
  pitchSemitones: 0,
  permanentShuffle: false,
  skipDisliked: false,
  preferJioSaavn: true,
};

export const DEFAULT_AUDIO_LAB_SETTINGS: AudioLabSettings = {
  eqEnabled: false,
  presetId: 'flat',
  bands: DEFAULT_EQ_FREQUENCIES.map((frequencyHz) => ({
    frequencyHz,
    gainDb: 0,
    q: 1.4,
  })),
  bassBoost: 0,
  virtualizer: 0,
  eightDEnabled: false,
  eightDSpeed: 0.5,
  reverbEnabled: false,
  reverbWet: 0.25,
  spatialEnabled: false,
  stageEnabled: false,
  loudnessNormalization: false,
  crossmixEnabled: false,
  crossmixSeconds: 6,
  audioPassMode: 'song_rate',
  flacEnabled: true,
  flacProviderOrder: ['monochrome'],
  monochromeUrl: 'https://tracks.monochrome.st',
  qobuzAppId: '',
  qobuzAppSecret: '',
  qobuzAuthToken: '',
  addonUrls: [],
};

export const DEFAULT_SCROBBLE_CONFIG: ScrobbleConfig = {
  lastFmEnabled: false,
  lastFmApiKey: '',
  lastFmSecret: '',
  lastFmSessionKey: '',
  lastFmUsername: '',
  libreFmEnabled: false,
  libreFmSessionKey: '',
  libreFmUsername: '',
  listenBrainzEnabled: false,
  listenBrainzToken: '',
  listenBrainzUsername: '',
  scrobblePercent: 50,
};

export const DEFAULT_AI_CONFIG: AiConfig = {
  provider: 'none',
  apiKey: '',
  baseUrl: '',
  model: '',
  targetLanguage: 'en',
};

// In-memory fallback map used when native AsyncStorage is unavailable (web SSR, tests).
const memoryStore = new Map<string, string>();

function isNativeAsyncStorageUsable(): boolean {
  return (
    AsyncStorage !== null &&
    typeof AsyncStorage === 'object' &&
    typeof AsyncStorage.getItem === 'function'
  );
}

/**
 * Safe AsyncStorage wrapper with graceful in-memory Map fallback.
 */
export const SafeStorage = {
  async getItem(key: string): Promise<string | null> {
    if (isNativeAsyncStorageUsable()) {
      try {
        const value = await AsyncStorage.getItem(key);
        if (value !== null) {
          memoryStore.set(key, value);
        }
        return value;
      } catch (error) {
        console.warn('[SafeStorage] getItem failed, falling back to memory:', error);
      }
    }
    return memoryStore.get(key) ?? null;
  },

  async setItem(key: string, value: string): Promise<void> {
    memoryStore.set(key, value);
    if (isNativeAsyncStorageUsable()) {
      try {
        await AsyncStorage.setItem(key, value);
      } catch (error) {
        console.warn('[SafeStorage] setItem failed, falling back to memory:', error);
      }
    }
  },

  async removeItem(key: string): Promise<void> {
    memoryStore.delete(key);
    if (isNativeAsyncStorageUsable()) {
      try {
        await AsyncStorage.removeItem(key);
      } catch (error) {
        console.warn('[SafeStorage] removeItem failed, falling back to memory:', error);
      }
    }
  },

  async getAllKeys(): Promise<readonly string[]> {
    if (isNativeAsyncStorageUsable()) {
      try {
        return await AsyncStorage.getAllKeys();
      } catch (error) {
        console.warn('[SafeStorage] getAllKeys failed, falling back to memory:', error);
      }
    }
    return Array.from(memoryStore.keys());
  },

  async multiRemove(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      memoryStore.delete(key);
    }
    if (isNativeAsyncStorageUsable() && keys.length > 0) {
      try {
        await AsyncStorage.multiRemove(keys);
      } catch (error) {
        console.warn('[SafeStorage] multiRemove failed, falling back to memory:', error);
      }
    }
  },

  async clear(): Promise<void> {
    memoryStore.clear();
    if (isNativeAsyncStorageUsable()) {
      try {
        await AsyncStorage.clear();
      } catch (error) {
        console.warn('[SafeStorage] clear failed, falling back to memory:', error);
      }
    }
  },

  async getJson<T>(key: string, fallback: T): Promise<T> {
    const raw = await SafeStorage.getItem(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },

  async setJson<T>(key: string, value: T): Promise<void> {
    await SafeStorage.setItem(key, JSON.stringify(value));
  },
};

const SECURE_FALLBACK_PREFIX = '@shorty_secure_fallback_';
let secureStoreAvailability: Promise<boolean> | null = null;

function sanitizeSecureKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_');
}

async function isSecureStoreAvailable(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (!secureStoreAvailability) {
    secureStoreAvailability = SecureStore.isAvailableAsync().catch(() => false);
  }
  return secureStoreAvailability;
}

/**
 * Encrypted credential vault backed by expo-secure-store on iOS/Android,
 * falling back to SafeStorage on web or environments without Keychain/Keystore.
 */
export const SecureVault = {
  async getItem(key: string): Promise<string | null> {
    const safeKey = sanitizeSecureKey(key);
    const fallbackKey = `${SECURE_FALLBACK_PREFIX}${safeKey}`;
    if (await isSecureStoreAvailable()) {
      try {
        const val = await SecureStore.getItemAsync(safeKey);
        if (val !== null) return val;
      } catch {
        // Fall through to SafeStorage fallback.
      }
    }
    return SafeStorage.getItem(fallbackKey);
  },

  async setItem(key: string, value: string): Promise<void> {
    const safeKey = sanitizeSecureKey(key);
    const fallbackKey = `${SECURE_FALLBACK_PREFIX}${safeKey}`;
    if (!value) {
      await SecureVault.removeItem(safeKey);
      return;
    }
    if (await isSecureStoreAvailable()) {
      try {
        await SecureStore.setItemAsync(safeKey, value);
        await SafeStorage.removeItem(fallbackKey);
        return;
      } catch {
        try {
          await SecureStore.deleteItemAsync(safeKey);
        } catch {
          // Ignore deletion errors so fallback write still succeeds.
        }
        // Fall through to SafeStorage fallback.
      }
    }
    await SafeStorage.setItem(fallbackKey, value);
  },

  async removeItem(key: string): Promise<void> {
    const safeKey = sanitizeSecureKey(key);
    if (await isSecureStoreAvailable()) {
      try {
        await SecureStore.deleteItemAsync(safeKey);
      } catch {
        // Ignore deletion errors on missing keys.
      }
    }
    await SafeStorage.removeItem(`${SECURE_FALLBACK_PREFIX}${safeKey}`);
  },

  async getJson<T>(key: string, fallback: T): Promise<T> {
    const raw = await SecureVault.getItem(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },

  async setJson<T>(key: string, value: T): Promise<void> {
    await SecureVault.setItem(key, JSON.stringify(value));
  },
};

// ---------------------------------------------------------------------------
// Typed Settings Getters / Setters
// ---------------------------------------------------------------------------

export async function getPlaybackSettings(): Promise<PlaybackSettings> {
  const stored = await SafeStorage.getJson<Partial<PlaybackSettings>>(
    STORAGE_KEYS.playbackSettings,
    {}
  );
  return {
    ...DEFAULT_PLAYBACK_SETTINGS,
    ...stored,
    // Enforce raw playback defaults matching removed UI controls.
    streamingQuality: 'lossless',
    crossfadeSeconds: 0,
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    hideExplicit: false,
    hideVideo: false,
    skipDisliked: false,
    sponsorCategories: Array.isArray(stored.sponsorCategories)
      ? stored.sponsorCategories
      : DEFAULT_PLAYBACK_SETTINGS.sponsorCategories,
  };
}

export async function setPlaybackSettings(settings: PlaybackSettings): Promise<void> {
  await SafeStorage.setJson(STORAGE_KEYS.playbackSettings, settings);
}

export async function updatePlaybackSettings(
  patch: Partial<PlaybackSettings>
): Promise<PlaybackSettings> {
  const current = await getPlaybackSettings();
  const next: PlaybackSettings = { ...current, ...patch };
  await setPlaybackSettings(next);
  return next;
}

export async function getAudioLabSettings(): Promise<AudioLabSettings> {
  const [stored, qobuzAuthToken, qobuzAppSecret] = await Promise.all([
    SafeStorage.getJson<Partial<AudioLabSettings>>(STORAGE_KEYS.audioLabSettings, {}),
    SecureVault.getItem(SECURE_KEYS.qobuzAuthToken),
    SecureVault.getItem(SECURE_KEYS.qobuzAppSecret),
  ]);
  return {
    ...DEFAULT_AUDIO_LAB_SETTINGS,
    ...stored,
    // Keep all DSP/FX detached for raw uncompressed output.
    eqEnabled: false,
    bassBoost: 0,
    virtualizer: 0,
    eightDEnabled: false,
    reverbEnabled: false,
    spatialEnabled: false,
    stageEnabled: false,
    loudnessNormalization: false,
    crossmixEnabled: false,
    bands:
      Array.isArray(stored.bands) && stored.bands.length === DEFAULT_EQ_FREQUENCIES.length
        ? stored.bands
        : DEFAULT_AUDIO_LAB_SETTINGS.bands,
    flacProviderOrder:
      Array.isArray(stored.flacProviderOrder) && stored.flacProviderOrder.length > 0
        ? stored.flacProviderOrder
        : DEFAULT_AUDIO_LAB_SETTINGS.flacProviderOrder,
    addonUrls: Array.isArray(stored.addonUrls) ? stored.addonUrls : [],
    qobuzAppSecret: qobuzAppSecret ?? stored.qobuzAppSecret ?? '',
    qobuzAuthToken: qobuzAuthToken ?? stored.qobuzAuthToken ?? '',
  };
}

export async function setAudioLabSettings(settings: AudioLabSettings): Promise<void> {
  const { qobuzAuthToken, qobuzAppSecret, ...publicSettings } = settings;
  await Promise.all([
    SafeStorage.setJson(STORAGE_KEYS.audioLabSettings, {
      ...publicSettings,
      qobuzAppSecret: '',
      qobuzAuthToken: '',
    }),
    SecureVault.setItem(SECURE_KEYS.qobuzAppSecret, qobuzAppSecret ?? ''),
    SecureVault.setItem(SECURE_KEYS.qobuzAuthToken, qobuzAuthToken),
  ]);
}

export async function updateAudioLabSettings(
  patch: Partial<AudioLabSettings>
): Promise<AudioLabSettings> {
  const current = await getAudioLabSettings();
  const next: AudioLabSettings = { ...current, ...patch };
  await setAudioLabSettings(next);
  return next;
}

export async function getScrobbleConfig(): Promise<ScrobbleConfig> {
  const [stored, lastFmApiKey, lastFmSecret, lastFmSessionKey, libreFmSessionKey, listenBrainzToken] =
    await Promise.all([
      SafeStorage.getJson<Partial<ScrobbleConfig>>(STORAGE_KEYS.scrobbleConfig, {}),
      SecureVault.getItem(SECURE_KEYS.lastFmApiKey),
      SecureVault.getItem(SECURE_KEYS.lastFmSecret),
      SecureVault.getItem(SECURE_KEYS.lastFmSessionKey),
      SecureVault.getItem(SECURE_KEYS.libreFmSessionKey),
      SecureVault.getItem(SECURE_KEYS.listenBrainzToken),
    ]);

  return {
    ...DEFAULT_SCROBBLE_CONFIG,
    ...stored,
    lastFmApiKey: lastFmApiKey ?? stored.lastFmApiKey ?? '',
    lastFmSecret: lastFmSecret ?? stored.lastFmSecret ?? '',
    lastFmSessionKey: lastFmSessionKey ?? stored.lastFmSessionKey ?? '',
    libreFmSessionKey: libreFmSessionKey ?? stored.libreFmSessionKey ?? '',
    listenBrainzToken: listenBrainzToken ?? stored.listenBrainzToken ?? '',
  };
}

export async function setScrobbleConfig(config: ScrobbleConfig): Promise<void> {
  const {
    lastFmApiKey,
    lastFmSecret,
    lastFmSessionKey,
    libreFmSessionKey,
    listenBrainzToken,
    ...publicConfig
  } = config;

  await Promise.all([
    SafeStorage.setJson(STORAGE_KEYS.scrobbleConfig, {
      ...publicConfig,
      lastFmApiKey: '',
      lastFmSecret: '',
      lastFmSessionKey: '',
      libreFmSessionKey: '',
      listenBrainzToken: '',
    }),
    SecureVault.setItem(SECURE_KEYS.lastFmApiKey, lastFmApiKey),
    SecureVault.setItem(SECURE_KEYS.lastFmSecret, lastFmSecret),
    SecureVault.setItem(SECURE_KEYS.lastFmSessionKey, lastFmSessionKey),
    SecureVault.setItem(SECURE_KEYS.libreFmSessionKey, libreFmSessionKey),
    SecureVault.setItem(SECURE_KEYS.listenBrainzToken, listenBrainzToken),
  ]);
}

export async function updateScrobbleConfig(
  patch: Partial<ScrobbleConfig>
): Promise<ScrobbleConfig> {
  const current = await getScrobbleConfig();
  const next: ScrobbleConfig = { ...current, ...patch };
  await setScrobbleConfig(next);
  return next;
}

export async function getAiConfig(): Promise<AiConfig> {
  const [stored, apiKey] = await Promise.all([
    SafeStorage.getJson<Partial<AiConfig>>(STORAGE_KEYS.aiConfig, {}),
    SecureVault.getItem(SECURE_KEYS.aiApiKey),
  ]);
  return {
    ...DEFAULT_AI_CONFIG,
    ...stored,
    apiKey: apiKey ?? stored.apiKey ?? '',
  };
}

export async function setAiConfig(config: AiConfig): Promise<void> {
  const { apiKey, ...publicConfig } = config;
  await Promise.all([
    SafeStorage.setJson(STORAGE_KEYS.aiConfig, { ...publicConfig, apiKey: '' }),
    SecureVault.setItem(SECURE_KEYS.aiApiKey, apiKey),
  ]);
}

export async function updateAiConfig(patch: Partial<AiConfig>): Promise<AiConfig> {
  const current = await getAiConfig();
  const next: AiConfig = { ...current, ...patch };
  await setAiConfig(next);
  return next;
}

export async function getQueueSnapshot(): Promise<QueueSnapshot | null> {
  const snapshot = await SafeStorage.getJson<QueueSnapshot | null>(
    STORAGE_KEYS.queueSnapshot,
    null
  );
  if (!snapshot || !Array.isArray(snapshot.items)) return null;
  return snapshot;
}

export async function setQueueSnapshot(snapshot: QueueSnapshot): Promise<void> {
  await SafeStorage.setJson(STORAGE_KEYS.queueSnapshot, snapshot);
}

export async function clearQueueSnapshot(): Promise<void> {
  await SafeStorage.removeItem(STORAGE_KEYS.queueSnapshot);
}

function accountCookieKey(accountId: string): string {
  return `${SECURE_KEYS.accountCookiePrefix}${sanitizeSecureKey(accountId)}`;
}

export async function getSavedAccounts(): Promise<SavedAccount[]> {
  const stored = await SafeStorage.getJson<SavedAccount[]>(STORAGE_KEYS.savedAccounts, []);
  if (!Array.isArray(stored) || stored.length === 0) return [];

  const hydrated = await Promise.all(
    stored.map(async (account) => {
      const cookie = await SecureVault.getItem(accountCookieKey(account.id));
      return {
        ...account,
        innerTubeCookie: cookie ?? account.innerTubeCookie ?? '',
      };
    })
  );
  return hydrated;
}

export async function setSavedAccounts(accounts: SavedAccount[]): Promise<void> {
  const previous = await SafeStorage.getJson<SavedAccount[]>(STORAGE_KEYS.savedAccounts, []);
  const nextIds = new Set(accounts.map((a) => a.id));

  const removedCookies = previous
    .filter((a) => !nextIds.has(a.id))
    .map((a) => SecureVault.removeItem(accountCookieKey(a.id)));

  const savedCookies = accounts.map((a) =>
    SecureVault.setItem(accountCookieKey(a.id), a.innerTubeCookie)
  );

  const sanitized = accounts.map((a) => ({ ...a, innerTubeCookie: '' }));

  await Promise.all([
    SafeStorage.setJson(STORAGE_KEYS.savedAccounts, sanitized),
    ...savedCookies,
    ...removedCookies,
  ]);
}

export async function getYouTubeCookie(): Promise<string> {
  return (await SecureVault.getItem(SECURE_KEYS.youtubeCookie)) ?? '';
}

export async function setYouTubeCookie(cookie: string): Promise<void> {
  await SecureVault.setItem(SECURE_KEYS.youtubeCookie, cookie);
}

export async function getYouTubePoToken(): Promise<string> {
  return (await SecureVault.getItem(SECURE_KEYS.poToken)) ?? '';
}

export async function setYouTubePoToken(poToken?: string | null): Promise<void> {
  const normalized = poToken?.trim() ?? '';
  if (!normalized || normalized.toLowerCase() === 'null') {
    await SecureVault.removeItem(SECURE_KEYS.poToken);
    return;
  }
  await SecureVault.setItem(SECURE_KEYS.poToken, normalized);
}

export async function getSpeedDialPins(): Promise<SpeedDialPin[]> {
  const stored = await SafeStorage.getJson<SpeedDialPin[]>(STORAGE_KEYS.speedDialPins, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (pin): pin is SpeedDialPin =>
      typeof pin === 'object' &&
      pin !== null &&
      typeof pin.id === 'string' &&
      pin.id.length > 0 &&
      (pin.type === 'song' ||
        pin.type === 'album' ||
        pin.type === 'artist' ||
        pin.type === 'playlist')
  );
}

export async function setSpeedDialPins(pins: SpeedDialPin[]): Promise<void> {
  await SafeStorage.setJson(STORAGE_KEYS.speedDialPins, pins);
}

export async function toggleSpeedDialPin(pin: SpeedDialPin): Promise<SpeedDialPin[]> {
  const current = await getSpeedDialPins();
  const exists = current.some((p) => p.id === pin.id && p.type === pin.type);
  const next = exists
    ? current.filter((p) => !(p.id === pin.id && p.type === pin.type))
    : [{ ...pin, pinnedAt: pin.pinnedAt ?? Date.now() }, ...current];
  await setSpeedDialPins(next);
  return next;
}
