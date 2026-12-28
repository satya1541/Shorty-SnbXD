import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import type {
  AcousticPresetId,
  AudioLabSettings,
  AudioPassMode,
  EqBand,
} from '@/types/music';

export const EQ_FREQUENCIES_HZ = [
  31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export const EQ_FREQUENCY_LABELS = [
  '31',
  '62',
  '125',
  '250',
  '500',
  '1k',
  '2k',
  '4k',
  '8k',
  '16k',
] as const;

export interface AcousticPresetDefinition {
  id: AcousticPresetId;
  label: string;
  description: string;
  gainsDb: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  bassBoost: number;
  virtualizer: number;
  spatialEnabled?: boolean;
  stageEnabled?: boolean;
}

export function createEqBands(gainsDb: readonly number[], q = 1.4): EqBand[] {
  return EQ_FREQUENCIES_HZ.map((frequencyHz, index) => ({
    frequencyHz,
    gainDb: clamp(gainsDb[index] ?? 0, -12, 12),
    q,
  }));
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export const AUDIO_LAB_PRESETS: Record<AcousticPresetId, AcousticPresetDefinition> = {
  flat: {
    id: 'flat',
    label: 'Flat',
    description: 'Reference neutral response with no coloration.',
    gainsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bassBoost: 0,
    virtualizer: 0,
  },
  'bass-punch': {
    id: 'bass-punch',
    label: 'Bass Punch',
    description: 'Tight sub-bass lift with crisp upper clarity.',
    gainsDb: [5.5, 5.0, 3.5, 1.5, 0, -0.5, 0.5, 1.5, 2.0, 1.5],
    bassBoost: 680,
    virtualizer: 220,
  },
  'vocal-clarity': {
    id: 'vocal-clarity',
    label: 'Vocal Clarity',
    description: 'Forward midrange tuned for vocals and podcasts.',
    gainsDb: [-2.0, -1.5, -0.5, 1.5, 3.0, 4.0, 3.5, 2.0, 0.5, -0.5],
    bassBoost: 120,
    virtualizer: 280,
  },
  'cinema-spatial': {
    id: 'cinema-spatial',
    label: 'Cinema Spatial',
    description: 'Wide soundstage with deep cinematic impact.',
    gainsDb: [3.0, 2.5, 1.0, -0.5, 0, 1.5, 2.5, 3.5, 3.0, 2.5],
    bassBoost: 420,
    virtualizer: 780,
    spatialEnabled: true,
    stageEnabled: true,
  },
  'lofi-warmth': {
    id: 'lofi-warmth',
    label: 'Lo-Fi Warmth',
    description: 'Rolled-off highs with cozy analog warmth.',
    gainsDb: [3.5, 3.0, 2.0, 1.0, 0.5, -0.5, -1.5, -2.5, -3.5, -4.5],
    bassBoost: 320,
    virtualizer: 180,
  },
  pop: {
    id: 'pop',
    label: 'Pop',
    description: 'Polished low-mid punch and airy treble sparkle.',
    gainsDb: [-1.0, 1.5, 3.0, 3.5, 1.5, -0.5, 0.5, 2.0, 2.5, 2.0],
    bassBoost: 340,
    virtualizer: 300,
  },
  rock: {
    id: 'rock',
    label: 'Rock',
    description: 'Dynamic V-curve built for guitars and drums.',
    gainsDb: [4.0, 3.0, 1.5, 0, -1.0, -0.5, 1.5, 3.0, 3.5, 3.5],
    bassBoost: 460,
    virtualizer: 360,
  },
  romantic: {
    id: 'romantic',
    label: 'Romantic',
    description: 'Silky warmth with intimate vocals and soft highs.',
    gainsDb: [2.0, 2.5, 1.5, 1.0, 2.0, 2.5, 1.5, 0.5, 1.0, 1.5],
    bassBoost: 240,
    virtualizer: 480,
  },
};

export const AUDIO_LAB_PRESET_LIST: readonly AcousticPresetDefinition[] = [
  AUDIO_LAB_PRESETS.flat,
  AUDIO_LAB_PRESETS['bass-punch'],
  AUDIO_LAB_PRESETS['vocal-clarity'],
  AUDIO_LAB_PRESETS['cinema-spatial'],
  AUDIO_LAB_PRESETS['lofi-warmth'],
  AUDIO_LAB_PRESETS.pop,
  AUDIO_LAB_PRESETS.rock,
  AUDIO_LAB_PRESETS.romantic,
];

export const DEFAULT_AUDIO_LAB_SETTINGS: AudioLabSettings = {
  eqEnabled: false,
  presetId: 'flat',
  bands: createEqBands(AUDIO_LAB_PRESETS.flat.gainsDb),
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

/**
 * Native payload contract shared with `modules/shorty-native`.
 */
export interface NativeAudioLabDspConfig {
  audioSessionId?: number;
  eqEnabled: boolean;
  bands: EqBand[];
  bassBoost: number;
  virtualizer: number;
  eightDEnabled: boolean;
  eightDSpeed: number;
  reverbEnabled: boolean;
  reverbWet: number;
  spatialEnabled: boolean;
  stageEnabled: boolean;
  loudnessNormalization: boolean;
  crossmixEnabled: boolean;
  crossmixSeconds: number;
  audioPassMode: AudioPassMode;
}

interface NativeApplyDspResult {
  supported: boolean;
  mode: 'native' | 'preview';
  sessionId?: number;
  eqBandCount?: number;
  activeEffects?: string[];
  warnings?: string[];
}

interface NativeAudioPassModeResult {
  supported: boolean;
  requestedMode: AudioPassMode;
  appliedMode: AudioPassMode;
  exclusiveAvailable?: boolean;
  sampleRateHz?: number | null;
  reason?: string | null;
}

interface NativeAudioDeviceInfo {
  isConnected?: boolean;
  type?: string;
  name?: string;
  sampleRateHz?: number | null;
  isBitPerfectCapable?: boolean;
}

interface ShortyNativeModuleShape {
  isNativeAvailable?: () => boolean;
  applyAudioLabDsp?: (
    config: NativeAudioLabDspConfig
  ) => Promise<NativeApplyDspResult | boolean> | NativeApplyDspResult | boolean;
  setAudioPassMode?: (
    mode: AudioPassMode
  ) => Promise<NativeAudioPassModeResult | boolean> | NativeAudioPassModeResult | boolean;
  openMediaOutputSwitcher?: () => Promise<boolean> | boolean;
  getConnectedAudioDevice?: () =>
    | Promise<NativeAudioDeviceInfo | string | null>
    | NativeAudioDeviceInfo
    | string
    | null;
}

export interface AudioLabBridgeStatus {
  supported: boolean;
  mode: 'native' | 'preview';
  platform: typeof Platform.OS;
}

export interface AudioLabApplyResult {
  applied: boolean;
  supported: boolean;
  mode: 'native' | 'preview';
  reason?: string;
}

export interface AudioPassModeResult extends AudioLabApplyResult {
  appliedMode: AudioPassMode;
  exclusiveAvailable?: boolean;
  sampleRateHz?: number | null;
}

export interface ConnectedDeviceResult {
  deviceName: string | null;
  supported: boolean;
  mode: 'native' | 'preview';
}

export interface OutputSwitcherResult {
  opened: boolean;
  supported: boolean;
  mode: 'native' | 'preview';
}

export interface ImportedEqPreset {
  name: string;
  patch: Partial<AudioLabSettings>;
}

export interface CrossmixTransitionPlan {
  fromBpm: number | null;
  toBpm: number | null;
  tempoRatio: number;
  incomingStartRate: number;
  outgoingEndRate: number;
  beatMatched: boolean;
  fadeBeats: number;
  durationSec: number;
  fadeCurve: 'equal_power' | 'bass_swap' | 'linear';
  eqSwapPoint: number;
  strategy: string;
}

const VALID_PRESET_IDS = new Set<AcousticPresetId>([
  'flat',
  'bass-punch',
  'vocal-clarity',
  'cinema-spatial',
  'lofi-warmth',
  'pop',
  'rock',
  'romantic',
]);

const VALID_AUDIO_PASS_MODES = new Set<AudioPassMode>([
  'song_rate',
  'bit_perfect',
  'exclusive_usb',
  'exclusive_dac',
  'direct_usb',
]);

let cachedShortyNative: ShortyNativeModuleShape | null | undefined;

function loadOptionalShortyNative(): ShortyNativeModuleShape | null {
  if (Platform.OS === 'web') {
    return null;
  }
  if (cachedShortyNative !== undefined) {
    return cachedShortyNative;
  }

  try {
    const mod = requireOptionalNativeModule<ShortyNativeModuleShape>('ShortyNative');
    if (!mod) {
      cachedShortyNative = null;
      return null;
    }
    if (typeof mod.isNativeAvailable === 'function' && !mod.isNativeAvailable()) {
      cachedShortyNative = null;
      return null;
    }
    cachedShortyNative = mod;
    return mod;
  } catch {
    cachedShortyNative = null;
    return null;
  }
}

function normalizeDspConfig(
  settings: AudioLabSettings,
  audioSessionId?: number
): NativeAudioLabDspConfig {
  const bands: EqBand[] = EQ_FREQUENCIES_HZ.map((frequencyHz, index) => {
    const existing = settings.bands[index];
    return {
      frequencyHz,
      gainDb: clamp(existing?.gainDb ?? 0, -12, 12),
      q: clamp(existing?.q ?? 1.4, 0.2, 8),
    };
  });

  return {
    ...(audioSessionId !== undefined ? { audioSessionId } : {}),
    eqEnabled: Boolean(settings.eqEnabled),
    bands,
    bassBoost: Math.round(clamp(settings.bassBoost, 0, 1000)),
    virtualizer: Math.round(clamp(settings.virtualizer, 0, 1000)),
    eightDEnabled: Boolean(settings.eightDEnabled),
    eightDSpeed: clamp(settings.eightDSpeed, 0.1, 2.0),
    reverbEnabled: Boolean(settings.reverbEnabled),
    reverbWet: clamp(settings.reverbWet, 0, 1),
    spatialEnabled: Boolean(settings.spatialEnabled),
    stageEnabled: Boolean(settings.stageEnabled),
    loudnessNormalization: Boolean(settings.loudnessNormalization),
    crossmixEnabled: Boolean(settings.crossmixEnabled),
    crossmixSeconds: clamp(settings.crossmixSeconds, 0, 16),
    audioPassMode: VALID_AUDIO_PASS_MODES.has(settings.audioPassMode)
      ? settings.audioPassMode
      : 'song_rate',
  };
}

/**
 * Safely bridges the optional `shorty-native` Expo Module for DSP, USB DAC pass-through,
 * and Android media output routing. Returns `{ supported: false, mode: 'preview' }`
 * cleanly in Expo Go, iOS stubs, and Web so UI controls never crash.
 */
export const AudioLabBridge = {
  isSupported(): boolean {
    return loadOptionalShortyNative() !== null;
  },

  getStatus(): AudioLabBridgeStatus {
    const supported = loadOptionalShortyNative() !== null;
    return {
      supported,
      mode: supported ? 'native' : 'preview',
      platform: Platform.OS,
    };
  },

  async applySettings(
    settings: AudioLabSettings,
    audioSessionId?: number
  ): Promise<AudioLabApplyResult> {
    const native = loadOptionalShortyNative();
    if (!native || typeof native.applyAudioLabDsp !== 'function') {
      return {
        applied: false,
        supported: false,
        mode: 'preview',
      };
    }

    try {
      const config = normalizeDspConfig(settings, audioSessionId);
      const result = await native.applyAudioLabDsp(config);
      if (typeof result === 'boolean') {
        return {
          applied: result,
          supported: true,
          mode: 'native',
        };
      }
      return {
        applied: result.supported && result.mode === 'native',
        supported: result.supported,
        mode: result.mode,
        ...(result.warnings && result.warnings.length > 0
          ? { reason: result.warnings.join(' ') }
          : {}),
      };
    } catch (error) {
      return {
        applied: false,
        supported: false,
        mode: 'preview',
        reason: error instanceof Error ? error.message : 'Native DSP call failed.',
      };
    }
  },

  async setAudioPassMode(mode: AudioPassMode): Promise<AudioPassModeResult> {
    const native = loadOptionalShortyNative();
    if (!native || typeof native.setAudioPassMode !== 'function') {
      return {
        applied: false,
        supported: false,
        mode: 'preview',
        appliedMode: 'song_rate',
        exclusiveAvailable: false,
      };
    }

    try {
      const result = await native.setAudioPassMode(mode);
      if (typeof result === 'boolean') {
        return {
          applied: result,
          supported: true,
          mode: 'native',
          appliedMode: result ? mode : 'song_rate',
        };
      }
      const isExclusiveRequest = mode !== 'song_rate';
      const trimmedReason =
        typeof result.reason === 'string' && result.reason.trim().length > 0
          ? result.reason.trim()
          : undefined;
      // Guard against older native builds returning appliedMode="bit_perfect"
      // with exclusiveAvailable=false or a rejection reason (e.g. Android < 14).
      const rejectedByPlatform =
        isExclusiveRequest &&
        (result.exclusiveAvailable === false || Boolean(trimmedReason));
      const applied =
        result.supported &&
        result.appliedMode === mode &&
        !rejectedByPlatform;
      const effectiveAppliedMode: AudioPassMode = applied
        ? result.appliedMode
        : 'song_rate';
      return {
        applied,
        supported: result.supported,
        mode: result.supported ? 'native' : 'preview',
        appliedMode: effectiveAppliedMode,
        ...(result.exclusiveAvailable !== undefined
          ? { exclusiveAvailable: result.exclusiveAvailable }
          : {}),
        ...(result.sampleRateHz !== undefined
          ? { sampleRateHz: result.sampleRateHz }
          : {}),
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      };
    } catch (error) {
      return {
        applied: false,
        supported: false,
        mode: 'preview',
        appliedMode: 'song_rate',
        exclusiveAvailable: false,
        reason: error instanceof Error ? error.message : 'Failed to set audio pass mode.',
      };
    }
  },

  async openOutputSwitcher(): Promise<OutputSwitcherResult> {
    const native = loadOptionalShortyNative();
    if (!native || typeof native.openMediaOutputSwitcher !== 'function') {
      return {
        opened: false,
        supported: false,
        mode: 'preview',
      };
    }

    try {
      const result = await native.openMediaOutputSwitcher();
      return {
        opened: result !== false,
        supported: true,
        mode: 'native',
      };
    } catch {
      return {
        opened: false,
        supported: false,
        mode: 'preview',
      };
    }
  },

  async getConnectedDeviceName(): Promise<ConnectedDeviceResult> {
    const native = loadOptionalShortyNative();
    if (!native || typeof native.getConnectedAudioDevice !== 'function') {
      return {
        deviceName: null,
        supported: false,
        mode: 'preview',
      };
    }

    try {
      const raw = await native.getConnectedAudioDevice();
      const deviceName =
        typeof raw === 'string'
          ? raw.trim() || null
          : raw && typeof raw.name === 'string'
            ? raw.name.trim() || null
            : null;
      return {
        deviceName,
        supported: true,
        mode: 'native',
      };
    } catch {
      return {
        deviceName: null,
        supported: false,
        mode: 'preview',
      };
    }
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Serializes current AudioLab EQ & DSP parameters into a portable JSON preset.
 */
export function exportEqPresetJson(
  settings: AudioLabSettings,
  name?: string
): string {
  const presetLabel =
    name?.trim() || AUDIO_LAB_PRESETS[settings.presetId]?.label || 'Custom AudioLab Preset';

  return JSON.stringify(
    {
      schema: 'shorty.audiolab.preset.v1',
      name: presetLabel,
      exportedAt: new Date().toISOString(),
      presetId: settings.presetId,
      bands: EQ_FREQUENCIES_HZ.map((frequencyHz, index) => ({
        frequencyHz,
        gainDb: clamp(settings.bands[index]?.gainDb ?? 0, -12, 12),
        q: clamp(settings.bands[index]?.q ?? 1.4, 0.2, 8),
      })),
      bassBoost: Math.round(clamp(settings.bassBoost, 0, 1000)),
      virtualizer: Math.round(clamp(settings.virtualizer, 0, 1000)),
      eightDEnabled: Boolean(settings.eightDEnabled),
      eightDSpeed: clamp(settings.eightDSpeed, 0.1, 2.0),
      reverbEnabled: Boolean(settings.reverbEnabled),
      reverbWet: clamp(settings.reverbWet, 0, 1),
      spatialEnabled: Boolean(settings.spatialEnabled),
      stageEnabled: Boolean(settings.stageEnabled),
      loudnessNormalization: Boolean(settings.loudnessNormalization),
      audioPassMode: settings.audioPassMode,
    },
    null,
    2
  );
}

/**
 * Parses and validates an exported AudioLab EQ preset JSON string.
 * Throws a descriptive error if malformed.
 */
export function importEqPresetJson(json: string): ImportedEqPreset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Preset file is not valid JSON.');
  }

  if (!isRecord(parsed)) {
    throw new Error('Preset JSON must be an object.');
  }

  const name =
    typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : 'Imported EQ Preset';

  const patch: Partial<AudioLabSettings> = {};

  if (typeof parsed.presetId === 'string' && VALID_PRESET_IDS.has(parsed.presetId as AcousticPresetId)) {
    patch.presetId = parsed.presetId as AcousticPresetId;
  }

  if (Array.isArray(parsed.bands) && parsed.bands.length > 0) {
    const rawBands: unknown[] = parsed.bands;
    const importedBands: EqBand[] = EQ_FREQUENCIES_HZ.map((frequencyHz, index) => {
      const candidate: unknown = rawBands[index];
      if (isRecord(candidate) && typeof candidate.gainDb === 'number') {
        return {
          frequencyHz,
          gainDb: clamp(candidate.gainDb, -12, 12),
          q: typeof candidate.q === 'number' ? clamp(candidate.q, 0.2, 8) : 1.4,
        };
      }
      if (typeof candidate === 'number') {
        return {
          frequencyHz,
          gainDb: clamp(candidate, -12, 12),
          q: 1.4,
        };
      }
      return { frequencyHz, gainDb: 0, q: 1.4 };
    });
    patch.bands = importedBands;
    patch.eqEnabled = true;
  }

  if (typeof parsed.bassBoost === 'number') {
    patch.bassBoost = Math.round(clamp(parsed.bassBoost, 0, 1000));
  }
  if (typeof parsed.virtualizer === 'number') {
    patch.virtualizer = Math.round(clamp(parsed.virtualizer, 0, 1000));
  }
  if (typeof parsed.eightDEnabled === 'boolean') {
    patch.eightDEnabled = parsed.eightDEnabled;
  }
  if (typeof parsed.eightDSpeed === 'number') {
    patch.eightDSpeed = clamp(parsed.eightDSpeed, 0.1, 2.0);
  }
  if (typeof parsed.reverbEnabled === 'boolean') {
    patch.reverbEnabled = parsed.reverbEnabled;
  }
  if (typeof parsed.reverbWet === 'number') {
    patch.reverbWet = clamp(parsed.reverbWet, 0, 1);
  }
  if (typeof parsed.spatialEnabled === 'boolean') {
    patch.spatialEnabled = parsed.spatialEnabled;
  }
  if (typeof parsed.stageEnabled === 'boolean') {
    patch.stageEnabled = parsed.stageEnabled;
  }
  if (typeof parsed.loudnessNormalization === 'boolean') {
    patch.loudnessNormalization = parsed.loudnessNormalization;
  }
  if (
    typeof parsed.audioPassMode === 'string' &&
    VALID_AUDIO_PASS_MODES.has(parsed.audioPassMode as AudioPassMode)
  ) {
    patch.audioPassMode = parsed.audioPassMode as AudioPassMode;
  }

  if (!patch.bands && patch.bassBoost === undefined && patch.virtualizer === undefined) {
    throw new Error('Preset JSON does not contain recognized EQ bands or DSP parameters.');
  }

  return { name, patch };
}

/**
 * Computes a smooth DJ-style Crossmix transition plan between two tracks.
 * Handles missing BPM gracefully and normalizes half/double-time tempo ratios.
 */
export function planCrossmixTransition(
  fromBpm: number | null | undefined,
  toBpm: number | null | undefined,
  crossmixSeconds: number
): CrossmixTransitionPlan {
  const safeSeconds = clamp(crossmixSeconds, 0, 16);
  const validFrom = typeof fromBpm === 'number' && Number.isFinite(fromBpm) && fromBpm > 20 ? fromBpm : null;
  const validTo = typeof toBpm === 'number' && Number.isFinite(toBpm) && toBpm > 20 ? toBpm : null;

  if (safeSeconds === 0) {
    return {
      fromBpm: validFrom,
      toBpm: validTo,
      tempoRatio: 1,
      incomingStartRate: 1,
      outgoingEndRate: 1,
      beatMatched: false,
      fadeBeats: 0,
      durationSec: 0,
      fadeCurve: 'linear',
      eqSwapPoint: 0.5,
      strategy: 'Direct gapless cut (crossmix disabled).',
    };
  }

  if (validFrom === null || validTo === null) {
    return {
      fromBpm: validFrom,
      toBpm: validTo,
      tempoRatio: 1,
      incomingStartRate: 1,
      outgoingEndRate: 1,
      beatMatched: false,
      fadeBeats: 0,
      durationSec: Number(safeSeconds.toFixed(2)),
      fadeCurve: 'equal_power',
      eqSwapPoint: 0.5,
      strategy: 'Equal-power harmonic crossfade (BPM metadata unavailable).',
    };
  }

  // Normalize half-time / double-time matches (e.g., 75 BPM vs 150 BPM).
  let effectiveTo = validTo;
  if (effectiveTo / validFrom > 1.65) {
    effectiveTo /= 2;
  } else if (validFrom / effectiveTo > 1.65) {
    effectiveTo *= 2;
  }

  const rawRatio = validFrom / effectiveTo;
  const clampedRatio = Number(clamp(rawRatio, 0.92, 1.08).toFixed(4));
  const beatMatched = Math.abs(1 - rawRatio) <= 0.12;

  const avgBpm = beatMatched ? validFrom : (validFrom + effectiveTo) / 2;
  const beatDurationSec = 60 / avgBpm;
  const candidateBeats = [4, 8, 16, 32] as const;

  let fadeBeats = 8;
  let smallestDelta = Number.POSITIVE_INFINITY;
  for (const beats of candidateBeats) {
    const duration = beats * beatDurationSec;
    const delta = Math.abs(duration - safeSeconds);
    if (delta < smallestDelta) {
      smallestDelta = delta;
      fadeBeats = beats;
    }
  }

  const durationSec = Number(clamp(fadeBeats * beatDurationSec, 1.5, Math.max(1.5, safeSeconds + 4)).toFixed(2));

  if (beatMatched) {
    const outgoingEndRate = Number(clamp(1 / clampedRatio, 0.96, 1.04).toFixed(4));
    return {
      fromBpm: validFrom,
      toBpm: validTo,
      tempoRatio: clampedRatio,
      incomingStartRate: clampedRatio,
      outgoingEndRate,
      beatMatched: true,
      fadeBeats,
      durationSec,
      fadeCurve: 'bass_swap',
      eqSwapPoint: 0.5,
      strategy: `Beat-matched ${fadeBeats}-beat bass-swap transition (${Math.round(validFrom)} -> ${Math.round(validTo)} BPM).`,
    };
  }

  return {
    fromBpm: validFrom,
    toBpm: validTo,
    tempoRatio: 1,
    incomingStartRate: 1,
    outgoingEndRate: 1,
    beatMatched: false,
    fadeBeats,
    durationSec: Number(safeSeconds.toFixed(2)),
    fadeCurve: 'equal_power',
    eqSwapPoint: 0.45,
    strategy: `Tempo delta too wide (${Math.round(validFrom)} -> ${Math.round(validTo)} BPM); using smooth equal-power blend.`,
  };
}
