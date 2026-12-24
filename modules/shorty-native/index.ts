import { requireOptionalNativeModule, type EventSubscription, type NativeModule } from 'expo';

/**
 * Supported audio output routing / bit-perfect pass-through modes.
 * Matches `AudioPassMode` in `@/types/music`.
 */
export type AudioPassMode =
  | 'song_rate'
  | 'bit_perfect'
  | 'exclusive_usb'
  | 'exclusive_dac'
  | 'direct_usb';

export interface EqBandConfig {
  frequencyHz: number;
  gainDb: number;
  q: number;
}

/**
 * DSP configuration sent to the native AudioLab processor.
 * Structurally compatible with `AudioLabSettings` in `@/types/music`.
 */
export interface AudioLabDspConfig {
  eqEnabled: boolean;
  presetId?: string;
  bands: EqBandConfig[];
  /** Bass boost strength in range 0..1000. */
  bassBoost: number;
  /** Virtualizer strength in range 0..1000. */
  virtualizer: number;
  eightDEnabled: boolean;
  /** 8D orbit speed in range 0.1..2.0. */
  eightDSpeed: number;
  reverbEnabled: boolean;
  /** Reverb wet mix in range 0..1. */
  reverbWet: number;
  spatialEnabled: boolean;
  stageEnabled: boolean;
  /** EBU R128 loudness normalization. */
  loudnessNormalization: boolean;
  crossmixEnabled?: boolean;
  crossmixSeconds?: number;
  audioPassMode?: AudioPassMode;
  /** Optional Android audio session ID (defaults to global mix session 0). */
  audioSessionId?: number;
}

export interface ApplyDspResult {
  supported: boolean;
  mode: 'native' | 'preview';
  sessionId: number;
  eqBandCount: number;
  activeEffects: string[];
  warnings: string[];
}

export interface AudioPassModeResult {
  supported: boolean;
  requestedMode: AudioPassMode;
  appliedMode: AudioPassMode;
  exclusiveAvailable: boolean;
  sampleRateHz: number | null;
  reason?: string | null;
}

export type AudioDeviceType =
  | 'speaker'
  | 'bluetooth'
  | 'wired'
  | 'usb'
  | 'airplay'
  | 'hdmi'
  | 'unknown';

export interface AudioDeviceInfo {
  isConnected: boolean;
  type: AudioDeviceType;
  name: string;
  sampleRateHz: number | null;
  isBitPerfectCapable: boolean;
}

export interface NowPlayingWidgetPayload {
  trackId: string;
  title: string;
  artist: string;
  album?: string | null;
  artworkUri?: string | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  accentHex?: string | null;
  updatedAt?: number;
}

export interface ArtworkColors {
  primary: string;
  onPrimary: string;
  dominant: string | null;
  vibrant: string | null;
  lightVibrant: string | null;
  darkVibrant: string | null;
  muted: string | null;
  darkMuted: string | null;
}

export interface AudioFingerprintResult {
  ok: boolean;
  sampleRate: number;
  channels: number;
  encoding: 'pcm_16bit';
  durationMs: number;
  byteLength: number;
  base64Pcm: string | null;
  error: string | null;
}

export interface MediaNotificationPayload {
  title: string;
  artist: string;
  album?: string | null;
  artworkUrl?: string | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
}

export type RemoteMediaAction = 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek';

export interface RemoteMediaActionEvent {
  action: RemoteMediaAction;
  positionMs: number;
}

export type ShortyNativeEvents = {
  onAudioDeviceChanged: (event: AudioDeviceInfo) => void;
  onRemoteMediaAction: (event: RemoteMediaActionEvent) => void;
};

declare class ShortyNativeModuleType extends NativeModule<ShortyNativeEvents> {
  applyAudioLabDsp(config: AudioLabDspConfig): Promise<ApplyDspResult>;
  setAudioPassMode(mode: AudioPassMode): Promise<AudioPassModeResult>;
  openMediaOutputSwitcher(): Promise<boolean>;
  getConnectedAudioDevice(): AudioDeviceInfo;
  updateNowPlayingWidget(payload: NowPlayingWidgetPayload): Promise<boolean>;
  updateMediaNotification(payload: MediaNotificationPayload): Promise<boolean>;
  clearMediaNotification(): Promise<boolean>;
  extractArtworkColors(uri: string): Promise<ArtworkColors | null>;
  captureAudioFingerprint(durationMs: number): Promise<AudioFingerprintResult>;
}

let cachedNativeModule: ShortyNativeModuleType | null | undefined = undefined;

function getNativeModule(): ShortyNativeModuleType | null {
  if (cachedNativeModule !== undefined) {
    return cachedNativeModule;
  }
  try {
    const mod = requireOptionalNativeModule<ShortyNativeModuleType>('ShortyNative');
    if (mod) {
      cachedNativeModule = mod;
      return mod;
    }
  } catch {
    // Fallback to global registry below.
  }
  try {
    const expoGlobal = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo;
    const mod = (expoGlobal?.modules?.ShortyNative as ShortyNativeModuleType | undefined) ?? null;
    cachedNativeModule = mod;
    return mod;
  } catch {
    cachedNativeModule = null;
    return null;
  }
}

const DEFAULT_DEVICE_INFO: AudioDeviceInfo = {
  isConnected: false,
  type: 'speaker',
  name: 'Speaker',
  sampleRateHz: null,
  isBitPerfectCapable: false,
};

const NOOP_SUBSCRIPTION: EventSubscription = {
  remove: () => undefined,
};

function sanitizeDspConfig(config: AudioLabDspConfig): AudioLabDspConfig {
  return {
    ...config,
    bassBoost: Math.max(0, Math.min(1000, Math.round(config.bassBoost))),
    virtualizer: Math.max(0, Math.min(1000, Math.round(config.virtualizer))),
    eightDSpeed: Math.max(0.1, Math.min(2.0, config.eightDSpeed)),
    reverbWet: Math.max(0, Math.min(1, config.reverbWet)),
    bands: config.bands.map((band) => ({
      frequencyHz: band.frequencyHz,
      gainDb: Math.max(-15, Math.min(15, band.gainDb)),
      q: band.q,
    })),
  };
}

/**
 * Returns true when running in a development/production build where the
 * native `ShortyNative` Expo module is linked (false in Expo Go and Web).
 */
export function isNativeAvailable(): boolean {
  return getNativeModule() !== null;
}

/**
 * Applies the 10-band EQ, BassBoost, Virtualizer, 8D, Reverb, Spatial, Stage,
 * and EBU R128 loudness normalization settings to the native DSP engine.
 * Safely returns a preview fallback in Expo Go / Web.
 */
export async function applyAudioLabDsp(
  config: AudioLabDspConfig
): Promise<ApplyDspResult> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return {
      supported: false,
      mode: 'preview',
      sessionId: 0,
      eqBandCount: 0,
      activeEffects: [],
      warnings: ['Native AudioLab DSP module is unavailable in this runtime.'],
    };
  }

  try {
    return await nativeModule.applyAudioLabDsp(sanitizeDspConfig(config));
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to apply native DSP config.';
    return {
      supported: false,
      mode: 'preview',
      sessionId: 0,
      eqBandCount: 0,
      activeEffects: [],
      warnings: [message],
    };
  }
}

/**
 * Configures the requested audio pass-through / exclusive USB DAC mode.
 */
export async function setAudioPassMode(
  mode: AudioPassMode
): Promise<AudioPassModeResult> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return {
      supported: false,
      requestedMode: mode,
      appliedMode: 'song_rate',
      exclusiveAvailable: false,
      sampleRateHz: null,
      reason: 'Native audio routing module is unavailable in this runtime.',
    };
  }

  try {
    return await nativeModule.setAudioPassMode(mode);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to set audio pass mode.';
    return {
      supported: false,
      requestedMode: mode,
      appliedMode: 'song_rate',
      exclusiveAvailable: false,
      sampleRateHz: null,
      reason: message,
    };
  }
}

/**
 * Opens the OS media output switcher (Android Media Output dialog / volume panel).
 * Returns false on platforms where programmatic opening is unsupported (e.g. iOS/Web).
 */
export async function openMediaOutputSwitcher(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return false;
  }

  try {
    return await nativeModule.openMediaOutputSwitcher();
  } catch {
    return false;
  }
}

/**
 * Returns the currently active audio output device synchronously.
 */
export function getConnectedAudioDevice(): AudioDeviceInfo {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return DEFAULT_DEVICE_INFO;
  }

  try {
    const info = nativeModule.getConnectedAudioDevice();
    return {
      isConnected: Boolean(info?.isConnected),
      type: info?.type ?? 'speaker',
      name: info?.name ?? 'Speaker',
      sampleRateHz: typeof info?.sampleRateHz === 'number' ? info.sampleRateHz : null,
      isBitPerfectCapable: Boolean(info?.isBitPerfectCapable),
    };
  } catch {
    return DEFAULT_DEVICE_INFO;
  }
}

/**
 * Persists the current playback snapshot for native home-screen widgets
 * and triggers a widget refresh broadcast on Android.
 */
export async function updateNowPlayingWidget(
  payload: NowPlayingWidgetPayload
): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return false;
  }

  try {
    return await nativeModule.updateNowPlayingWidget({
      ...payload,
      updatedAt: payload.updatedAt ?? Date.now(),
    });
  } catch {
    return false;
  }
}

/**
 * Extracts a harmonious palette from a local, content, or remote artwork URI.
 * Uses AndroidX Palette on Android and CoreImage CIAreaAverage on iOS.
 */
export async function extractArtworkColors(
  uri: string
): Promise<ArtworkColors | null> {
  const nativeModule = getNativeModule();
  if (!nativeModule || !uri) {
    return null;
  }

  try {
    return await nativeModule.extractArtworkColors(uri);
  } catch {
    return null;
  }
}

/**
 * Captures a short mono 16kHz 16-bit PCM microphone sample for music recognition (Shazam).
 */
export async function captureAudioFingerprint(
  durationMs: number = 6000
): Promise<AudioFingerprintResult> {
  const clampedDurationMs = Math.max(1000, Math.min(12000, Math.round(durationMs)));
  const nativeModule = getNativeModule();

  if (!nativeModule) {
    return {
      ok: false,
      sampleRate: 16000,
      channels: 1,
      encoding: 'pcm_16bit',
      durationMs: 0,
      byteLength: 0,
      base64Pcm: null,
      error: 'Native audio fingerprint capture is unavailable in Expo Go / Web.',
    };
  }

  try {
    return await nativeModule.captureAudioFingerprint(clampedDurationMs);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to capture audio fingerprint.';
    return {
      ok: false,
      sampleRate: 16000,
      channels: 1,
      encoding: 'pcm_16bit',
      durationMs: 0,
      byteLength: 0,
      base64Pcm: null,
      error: message,
    };
  }
}

export async function updateMediaNotification(
  payload: MediaNotificationPayload
): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return false;
  }

  try {
    return await nativeModule.updateMediaNotification(payload);
  } catch {
    return false;
  }
}

export async function clearMediaNotification(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return false;
  }

  try {
    return await nativeModule.clearMediaNotification();
  } catch {
    return false;
  }
}

export function addRemoteMediaActionListener(
  cb: (event: RemoteMediaActionEvent) => void
): EventSubscription {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return NOOP_SUBSCRIPTION;
  }

  try {
    return nativeModule.addListener('onRemoteMediaAction', cb);
  } catch {
    return NOOP_SUBSCRIPTION;
  }
}

/**
 * Subscribes to native audio output route changes (Bluetooth / wired / USB / AirPlay).
 * Returns a no-op subscription in Expo Go / Web.
 */
export function addDeviceChangeListener(
  cb: (device: AudioDeviceInfo) => void
): EventSubscription {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    return NOOP_SUBSCRIPTION;
  }

  try {
    return nativeModule.addListener('onAudioDeviceChanged', (event) => {
      cb({
        isConnected: Boolean(event?.isConnected),
        type: event?.type ?? 'speaker',
        name: event?.name ?? 'Speaker',
        sampleRateHz: typeof event?.sampleRateHz === 'number' ? event.sampleRateHz : null,
        isBitPerfectCapable: Boolean(event?.isBitPerfectCapable),
      });
    });
  } catch {
    return NOOP_SUBSCRIPTION;
  }
}
