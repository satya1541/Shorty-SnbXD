import {
  createAudioPlayer,
  requestNotificationPermissionsAsync,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioSource,
  type AudioStatus,
} from 'expo-audio';
import { isRunningInExpoGo } from 'expo';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState, Platform } from 'react-native';

import { useTheme } from '@/contexts/ThemeContext';
import {
  hydratePlaybackDebugEnabled,
  logPlaybackDebug,
} from '@/services/diagnostics/playbackDebugLog';
import {
  deleteCachedLyrics,
  getCachedLyrics,
  initDatabase,
  isArtistBlocked,
  recordPlayEvent,
  refreshBlockedCache,
  saveLyrics,
  subscribeBlockedArtists,
  toggleDislike,
  toggleLike,
} from '@/db';
import {
  InnerTube,
  JioSaavn,
  explainLyricsWithAi,
  fetchCanvas,
  fetchLyrics,
  fetchSponsorSegments,
  findActiveSponsorSegment,
  flushPendingScrobbles,
  getCachedStreamForTrack,
  prewarmStreams,
  resolveStreamForTrack,
  romanizeLyricLines,
  searchSongs,
  sendNowPlaying,
  submitScrobble,
  translateLyrics,
  type ResolveStreamOptions,
} from '@/services/api';
import { parseLrc } from '@/services/api/lyrics/parsers';
import {
  AudioLabBridge,
  getCachedAudioUri,
  getOfflineUri,
  type AudioPassModeResult,
} from '@/services/media';
import {
  JioSaavnQueue,
  ListQueue,
  LocalMixQueue,
  YouTubeQueue,
  queueManager,
  recoverSong,
  type QueueApiDeps,
} from '@/services/queue';
import {
  DEFAULT_AUDIO_LAB_SETTINGS,
  DEFAULT_PLAYBACK_SETTINGS,
  DEFAULT_SCROBBLE_CONFIG,
  getAiConfig,
  getAudioLabSettings,
  getPlaybackSettings,
  getScrobbleConfig,
  setAudioLabSettings,
  setPlaybackSettings,
} from '@/services/storage';
import type {
  AudioLabSettings,
  AudioPassMode,
  CanvasResult,
  LyricsData,
  MusicSource,
  PlaybackSettings,
  RepeatMode,
  ScrobbleConfig,
  SponsorSegment,
  StreamResult,
  Track,
  WatchEndpoint,
} from '@/types/music';
import {
  addRemoteMediaActionListener,
  isNativeAvailable,
  updateNowPlayingWidget,
} from '../../modules/shorty-native';

type MediaActionEvent = { action: 'next' | 'previous' };
type MediaActionSubscribable = {
  addListener: (
    eventName: 'playbackMediaAction',
    listener: (event: MediaActionEvent) => void
  ) => { remove: () => void };
};

function sanitizeLockScreenArtworkUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('file://')
  ) {
    return trimmed;
  }
  return undefined;
}

export interface ActiveSponsorSkip {
  segment: SponsorSegment;
  fromSec: number;
}

export interface AudioProgressValue {
  positionSec: number;
  durationSec: number;
  bufferedSec: number;
  progressRatio: number;
}

interface ProgressStore {
  getSnapshot: () => AudioProgressValue;
  subscribe: (listener: () => void) => () => void;
  update: (next: AudioProgressValue, force?: boolean) => void;
}

const INITIAL_PROGRESS: AudioProgressValue = {
  positionSec: 0,
  durationSec: 0,
  bufferedSec: 0,
  progressRatio: 0,
};

function createProgressStore(): ProgressStore {
  let state: AudioProgressValue = INITIAL_PROGRESS;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: (next, force = false) => {
      if (!force) {
        const samePos = Math.abs(state.positionSec - next.positionSec) < 0.05;
        const sameDur = Math.abs(state.durationSec - next.durationSec) < 0.05;
        const sameBuf = Math.abs(state.bufferedSec - next.bufferedSec) < 0.1;
        const sameRatio = Math.abs(state.progressRatio - next.progressRatio) < 0.0005;
        if (samePos && sameDur && sameBuf && sameRatio) return;
      }

      state = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

const fallbackProgressStore = createProgressStore();
const AudioProgressContext = createContext<ProgressStore>(fallbackProgressStore);

export interface AudioProgressProviderProps {
  children: React.ReactNode;
  store?: ProgressStore;
}

export function AudioProgressProvider({
  children,
  store,
}: AudioProgressProviderProps) {
  const internalRef = useRef<ProgressStore | null>(null);
  if (!store && !internalRef.current) {
    internalRef.current = createProgressStore();
  }
  const activeStore = store ?? internalRef.current!;

  return (
    <AudioProgressContext.Provider value={activeStore}>
      {children}
    </AudioProgressContext.Provider>
  );
}

/**
 * Isolated high-frequency progress hook (~250ms updates).
 * Subscribes via `useSyncExternalStore` so `AudioContext` consumers
 * never re-render on playback ticks.
 */
export function useAudioProgress(): AudioProgressValue {
  const store = useContext(AudioProgressContext);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export interface AudioContextValue {
  currentTrack: Track | null;
  queue: Track[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  isLoadingStream: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  queueTitle: string | null;
  autoLoadMore: boolean;
  infiniteQueueLoading: boolean;
  activeSponsorSkip: ActiveSponsorSkip | null;
  currentLyrics: LyricsData | null;
  isLoadingLyrics: boolean;
  currentCanvas: CanvasResult | null;
  activeStreamSource: MusicSource | null;
  activeStreamCodec: string | null;
  activeStreamBitrateKbps: number | null;
  playbackSettings: PlaybackSettings;
  audioLab: AudioLabSettings;
  deviceName: string | null;
  trackActionTarget: Track | null;

  playTrack: (
    track: Track,
    queueContext?: Track[],
    title?: string | null
  ) => Promise<void>;
  playQueueList: (
    tracks: Track[],
    startIndex?: number,
    title?: string | null
  ) => Promise<void>;
  playYouTubeQueue: (
    endpoint: WatchEndpoint,
    preloadItem?: Track | null,
    followAutomixPreview?: boolean
  ) => Promise<void>;
  playLocalMix: (playlistId: string, queueTitle?: string) => Promise<void>;
  playNext: (tracks: Track | Track[]) => void;
  addToQueue: (tracks: Track | Track[]) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  removeQueueItem: (index: number) => void;
  clearQueue: (keepCurrent?: boolean) => void;
  startRadio: (seedTrack?: Track) => Promise<number>;
  togglePlayPause: () => Promise<void>;
  skipNext: () => Promise<void>;
  skipPrevious: () => Promise<void>;
  seekTo: (positionSec: number) => Promise<void>;
  setShuffle: (enabled: boolean) => void;
  cycleRepeatMode: () => RepeatMode;
  toggleLikeCurrent: () => Promise<boolean>;
  toggleDislikeCurrent: () => Promise<boolean>;
  undoSponsorSkip: () => Promise<void>;
  loadLyricsForCurrent: (force?: boolean) => Promise<LyricsData | null>;
  translateCurrentLyrics: (targetLang?: string) => Promise<LyricsData | null>;
  explainCurrentLyrics: () => Promise<string | null>;
  updateLyricsOffset: (offsetMs: number) => Promise<void>;
  saveCustomLyrics: (rawText: string) => Promise<LyricsData | null>;
  removeCustomLyrics: () => Promise<void>;
  updatePlaybackSettings: (patch: Partial<PlaybackSettings>) => Promise<void>;
  updateAudioLab: (patch: Partial<AudioLabSettings>) => Promise<void>;
  setAudioPassMode: (mode: AudioPassMode) => Promise<AudioPassModeResult>;
  refreshAudioDeviceName: () => Promise<string | null>;
  openOutputSwitcher: () => Promise<boolean>;
  openTrackActions: (track: Track) => void;
  closeTrackActions: () => void;
}

const AudioContext = createContext<AudioContextValue | null>(null);

type PlayerSlot = 'primary' | 'secondary';

const QUEUE_API_DEPS: QueueApiDeps = {
  fetchNext: (endpoint, continuation, followAutomixPreview) =>
    InnerTube.next(endpoint, continuation, followAutomixPreview),
  fetchRelated: (endpoint) => InnerTube.related(endpoint),
  fetchArtist: (browseId) => InnerTube.artist(browseId),
  searchFallback: (query) => searchSongs(query),
  fetchSaavnReco: (songId) => JioSaavn.getRecommendations(songId, 20),
  createSaavnStation: (songId) => JioSaavn.createRadioStation(songId),
  fetchSaavnStationSongs: (stationId, count) => JioSaavn.getRadioSongs(stationId, count),
};

// Use Expo's native `isRunningInExpoGo()` (checks the native `ExpoGo` module directly).
// NEVER check `Constants.expoGoConfig` — in SDK 58 standalone APKs with `expo-updates`,
// `expoGoConfig` returns the embedded manifest object (truthy!), which silently disabled
// ALL background playback, audio focus, notifications, and lock-screen controls!
const IS_EXPO_GO = isRunningInExpoGo();

const PLAYER_OPTIONS = {
  updateInterval: 250,
  keepAudioSessionActive: !IS_EXPO_GO,
  preferredForwardBufferDuration: 30,
};

const CROSSFADE_STEP_MS = 50;
const SPONSOR_BANNER_TIMEOUT_MS = 6000;
const PRELOAD_LEAD_SEC = 22;

function toAudioSource(stream: StreamResult, track: Track): AudioSource {
  if (Platform.OS !== 'web' && stream.headers && Object.keys(stream.headers).length > 0) {
    return {
      uri: stream.url,
      headers: stream.headers,
      name: track.title,
    };
  }
  return {
    uri: stream.url,
    name: track.title,
  };
}

function getYouTubeIdForTrack(track: Track | null): string | null {
  if (!track) return null;
  if (track.youtubeId && track.youtubeId.trim().length > 0) {
    return track.youtubeId.trim();
  }
  if (track.source === 'youtube' && track.id) {
    return track.id;
  }
  return null;
}

function clampPlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1.0;
  return Math.max(0.5, Math.min(2.0, rate));
}

function applyRateToPlayer(player: AudioPlayer | null, speed: number): void {
  if (!player) return;
  const clamped = clampPlaybackRate(speed);
  const isNormalSpeed = Math.abs(clamped - 1.0) < 0.001;
  try {
    if (isNormalSpeed) {
      // Bypass pitch-correction / time-stretching DSP completely at 1.0x for bit-clean output.
      player.shouldCorrectPitch = false;
      if (Math.abs((player.playbackRate ?? 1.0) - 1.0) >= 0.001) {
        player.setPlaybackRate(1.0);
      }
      return;
    }
    player.shouldCorrectPitch = true;
    if (Platform.OS === 'ios') {
      player.setPlaybackRate(clamped, 'high');
    } else {
      player.setPlaybackRate(clamped);
    }
  } catch {
    // Ignore on runtimes that reject rate updates before source load.
  }
}

function safePause(player: AudioPlayer | null): void {
  if (!player) return;
  try {
    player.pause();
  } catch {
    // Ignore released player errors.
  }
}

function safePlay(player: AudioPlayer | null): void {
  if (!player) return;
  try {
    player.play();
  } catch {
    // Ignore released player errors.
  }
}

function safeSetVolume(player: AudioPlayer | null, volume: number): void {
  if (!player) return;
  try {
    player.volume = Math.max(0, Math.min(1, volume));
  } catch {
    // Ignore released player errors.
  }
}

function normalizeTracksInput(tracks: Track | Track[]): Track[] {
  return Array.isArray(tracks) ? tracks : [tracks];
}

export interface AudioProviderProps {
  children: React.ReactNode;
}

export function AudioProvider({ children }: AudioProviderProps) {
  const { palette, appearance, setCoverArtUrl, updateAppearance } = useTheme();

  // Isolated high-frequency progress store so ticks never re-render AudioContext consumers.
  const progressStoreRef = useRef<ProgressStore | null>(null);
  if (!progressStoreRef.current) {
    progressStoreRef.current = createProgressStore();
  }
  const progressStore = progressStoreRef.current;

  // Dual expo-audio players for equal-power crossfade (1a) & 0ms gapless preloading.
  const primaryRef = useRef<AudioPlayer | null>(null);
  const secondaryRef = useRef<AudioPlayer | null>(null);
  const activeSlotRef = useRef<PlayerSlot>('primary');

  // Preload & crossfade coordination refs.
  const preloadedTrackIdRef = useRef<string | null>(null);
  const preloadedSlotRef = useRef<PlayerSlot | null>(null);
  const preloadedStreamRef = useRef<StreamResult | null>(null);
  const preloadInFlightTrackIdRef = useRef<string | null>(null);
  const preloadAttemptRef = useRef<{ key: string; at: number } | null>(null);
  const preloadGenerationRef = useRef(0);
  const crossfadeTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const enrichTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isCrossfadingRef = useRef(false);
  const skipNextAutoLoadTrackIdRef = useRef<string | null>(null);
  const loadRequestIdRef = useRef(0);
  const skipRequestIdRef = useRef(0);
  const loadedTrackIdRef = useRef<string | null>(null);
  const didHandleFinishForTrackIdRef = useRef<string | null>(null);
  const handleTrackFinishedRef = useRef<() => Promise<void>>(async () => undefined);
  const didFallbackAacForTrackIdRef = useRef<string | null>(null);
  const lastLockScreenDurTrackIdRef = useRef<string | null>(null);
  const ttfsStartRef = useRef<{ trackId: string; title: string; tappedAt: number; resolveMs: number | null; source: string | null; logged: boolean } | null>(null);
  const isLoadingStreamRef = useRef(false);
  const awaitingNewSourceStartRef = useRef(false);
  const hasPlayedCurrentSourceRef = useRef(false);
  const sourceReplacedAtRef = useRef(0);
  const lastSeekTargetRef = useRef<{ sec: number; until: number } | null>(null);
  const activeResolveAbortRef = useRef<AbortController | null>(null);
  const lastSyncedPlayingRef = useRef<boolean | null>(null);
  const lastSyncedTrackIdRef = useRef<string | null>(null);
  const backgroundModePromiseRef = useRef<Promise<void> | null>(null);
  const backgroundModeReadyRef = useRef(false);

  const ensureBackgroundAudioMode = useCallback(async (forceAwait: boolean = false): Promise<void> => {
    if (Platform.OS === 'web' || IS_EXPO_GO) return;
    // Only await on first initialization; re-assert fire-and-forget afterward so
    // Next/Previous/Play skips incur ZERO native audio-mode bridge latency.
    if (backgroundModeReadyRef.current && !forceAwait) {
      void setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMixPersistent',
      }).catch(() => undefined);
      return;
    }
    if (backgroundModePromiseRef.current && !forceAwait) {
      await backgroundModePromiseRef.current;
      return;
    }
    // Use `doNotMixPersistent` -> Android `AUDIOFOCUS_GAIN` (persistent music playback focus).
    // `'doNotMix'` maps to `AUDIOFOCUS_GAIN_TRANSIENT`, which loses focus on app switching!
    const call = setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMixPersistent',
    })
      .then(() => {
        backgroundModeReadyRef.current = true;
      })
      .catch(() => undefined)
      .finally(() => {
        if (backgroundModePromiseRef.current === call) {
          backgroundModePromiseRef.current = null;
        }
      });
    backgroundModePromiseRef.current = call;
    await call;
  }, []);

  // Playback / queue state.
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isLoadingStream, setIsLoadingStream] = useState(false);
  const [shuffle, setShuffleState] = useState(false);
  const [repeatMode, setRepeatModeState] = useState<RepeatMode>('off');
  const [queueTitle, setQueueTitle] = useState<string | null>(null);
  const [autoLoadMore, setAutoLoadMoreState] = useState(true);
  const [infiniteQueueLoading, setInfiniteQueueLoading] = useState(false);
  const [activeStreamSource, setActiveStreamSource] = useState<MusicSource | null>(null);
  const [activeStreamCodec, setActiveStreamCodec] = useState<string | null>(null);
  const [activeStreamBitrateKbps, setActiveStreamBitrateKbps] = useState<number | null>(null);

  // SponsorBlock (1e).
  const [activeSponsorSkip, setActiveSponsorSkip] = useState<ActiveSponsorSkip | null>(null);
  const sponsorSegmentsRef = useRef<SponsorSegment[]>([]);
  const dismissedSponsorUuidsRef = useRef<Set<string>>(new Set());
  const sponsorBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSponsorSkippedUuidRef = useRef<string | null>(null);

  // Lyrics (B1/B2) & Canvas (B3).
  const [currentLyrics, setCurrentLyrics] = useState<LyricsData | null>(null);
  const [isLoadingLyrics, setIsLoadingLyrics] = useState(false);
  const [currentCanvas, setCurrentCanvas] = useState<CanvasResult | null>(null);
  const lyricsRequestIdRef = useRef(0);
  const canvasRequestIdRef = useRef(0);

  // Settings, AudioLab DSP (1f Pro), and Track Actions Sheet.
  const [playbackSettings, setPlaybackSettingsState] = useState<PlaybackSettings>(
    DEFAULT_PLAYBACK_SETTINGS
  );
  const [audioLab, setAudioLabState] = useState<AudioLabSettings>(
    DEFAULT_AUDIO_LAB_SETTINGS
  );
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [trackActionTarget, setTrackActionTarget] = useState<Track | null>(null);

  // Mutable mirrors for event listeners / intervals without recreating closures.
  const currentTrackRef = useRef<Track | null>(null);
  const isPlayingRef = useRef(false);
  const playbackSettingsRef = useRef<PlaybackSettings>(DEFAULT_PLAYBACK_SETTINGS);
  const audioLabRef = useRef<AudioLabSettings>(DEFAULT_AUDIO_LAB_SETTINGS);
  const audioPassRequestIdRef = useRef(0);
  const scrobbleConfigRef = useRef<ScrobbleConfig>(DEFAULT_SCROBBLE_CONFIG);
  const appearanceRef = useRef(appearance);
  const palettePrimaryRef = useRef(palette.primary);
  const lastPositionSecRef = useRef(0);
  const lastDurationSecRef = useRef(0);
  const lastStatusEventAtRef = useRef(0);
  const appStateRef = useRef<string>(AppState.currentState ?? 'active');

  // Listening time & scrobble tracking.
  const activePlayTrackRef = useRef<Track | null>(null);
  const accumulatedPlayMsRef = useRef(0);
  const scrobbleAccumulatedMsRef = useRef(0);
  const lastTickTimestampRef = useRef<number | null>(null);
  const playStartedEpochSecRef = useRef<number>(0);
  const scrobbledTrackIdRef = useRef<string | null>(null);
  const nowPlayingSentTrackIdRef = useRef<string | null>(null);

  currentTrackRef.current = currentTrack;
  isPlayingRef.current = isPlaying;
  playbackSettingsRef.current = playbackSettings;
  audioLabRef.current = audioLab;
  appearanceRef.current = appearance;
  palettePrimaryRef.current = palette.primary;

  const getActivePlayer = useCallback((): AudioPlayer | null => {
    return activeSlotRef.current === 'primary' ? primaryRef.current : secondaryRef.current;
  }, []);

  const getInactiveSlot = useCallback((): PlayerSlot => {
    return activeSlotRef.current === 'primary' ? 'secondary' : 'primary';
  }, []);

  const getPlayerBySlot = useCallback((slot: PlayerSlot): AudioPlayer | null => {
    return slot === 'primary' ? primaryRef.current : secondaryRef.current;
  }, []);

  const primaryMediaActionSubRef = useRef<{ remove: () => void } | null>(null);
  const secondaryMediaActionSubRef = useRef<{ remove: () => void } | null>(null);

  const attachMediaActionListener = useCallback(
    (slot: PlayerSlot, player: AudioPlayer) => {
      if (Platform.OS === 'web' || IS_EXPO_GO) return;
      const targetRef =
        slot === 'primary' ? primaryMediaActionSubRef : secondaryMediaActionSubRef;
      try {
        targetRef.current?.remove();
        targetRef.current = (player as unknown as MediaActionSubscribable).addListener(
          'playbackMediaAction',
          (event) => {
            if (slot !== activeSlotRef.current) return;
            logPlaybackDebug('LOCKSCREEN', `remote action: ${event?.action ?? '?'}`, `slot=${slot}`);
            if (event?.action === 'next') {
              void remoteHandlersRef.current.skipNext();
            } else if (event?.action === 'previous') {
              void remoteHandlersRef.current.skipPrevious();
            }
          }
        );
      } catch {
        targetRef.current = null;
      }
    },
    []
  );

  const ensurePrimaryPlayer = useCallback((): AudioPlayer | null => {
    if (!primaryRef.current) {
      try {
        primaryRef.current = createAudioPlayer(null, PLAYER_OPTIONS);
        primaryRef.current.addListener('playbackStatusUpdate', (status) => {
          handleStatusUpdateRef.current('primary', status);
        });
        attachMediaActionListener('primary', primaryRef.current);
      } catch (err) {
        console.warn('[AudioContext] Failed to create primary player:', err);
        primaryRef.current = null;
      }
    }
    return primaryRef.current;
  }, [attachMediaActionListener]);

  const ensureSecondaryPlayer = useCallback((): AudioPlayer | null => {
    if (!secondaryRef.current) {
      try {
        secondaryRef.current = createAudioPlayer(null, PLAYER_OPTIONS);
        safeSetVolume(secondaryRef.current, 0);
        secondaryRef.current.addListener('playbackStatusUpdate', (status) => {
          handleStatusUpdateRef.current('secondary', status);
        });
        attachMediaActionListener('secondary', secondaryRef.current);
      } catch (err) {
        console.warn('[AudioContext] Failed to create secondary player:', err);
        secondaryRef.current = null;
      }
    }
    return secondaryRef.current;
  }, [attachMediaActionListener]);

  const ensurePlayers = useCallback((): {
    primary: AudioPlayer | null;
    secondary: AudioPlayer | null;
  } => {
    return { primary: ensurePrimaryPlayer(), secondary: secondaryRef.current };
  }, [ensurePrimaryPlayer]);

  const handleStatusUpdateRef = useRef<(slot: PlayerSlot, status: AudioStatus) => void>(
    () => undefined
  );
  const preloadNextTrackRef = useRef<() => Promise<void>>(async () => undefined);

  const cancelCrossfade = useCallback(() => {
    if (crossfadeTimerRef.current) {
      clearInterval(crossfadeTimerRef.current);
      crossfadeTimerRef.current = null;
    }
    isCrossfadingRef.current = false;
  }, []);

  const clearSponsorBannerTimer = useCallback(() => {
    if (sponsorBannerTimerRef.current) {
      clearTimeout(sponsorBannerTimerRef.current);
      sponsorBannerTimerRef.current = null;
    }
  }, []);

  const syncWidget = useCallback(
    (track: Track | null, playing: boolean, positionSec: number, durationSec: number) => {
      if (!track) return;
      if (Platform.OS === 'web' || IS_EXPO_GO || !isNativeAvailable()) return;

      const posMs = Math.max(0, Math.round(positionSec * 1000));
      const durMs = Math.max(0, Math.round((durationSec || track.durationSec || 0) * 1000));

      void updateNowPlayingWidget({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.albumName ?? null,
        artworkUri: sanitizeLockScreenArtworkUrl(track.thumbnailUrl) ?? null,
        isPlaying: playing,
        positionMs: posMs,
        durationMs: durMs,
        accentHex: palettePrimaryRef.current,
      }).catch(() => {});
    },
    []
  );

  const syncLockScreen = useCallback((player: AudioPlayer | null, track: Track | null) => {
    if (!player) return;
    // Expo Go does not include the background playback service required for
    // lock-screen controls; calling setActiveForLockScreen emits a native JS error log.
    if (Platform.OS === 'web' || IS_EXPO_GO) {
      return;
    }
    // Single owner: expo-audio SDK 58 Media3 AudioControlsService (Android) / MPNowPlayingInfoCenter (iOS).
    try {
      if (!track) {
        player.clearLockScreenControls();
        return;
      }
      player.setActiveForLockScreen(
        true,
        {
          title: track.title,
          artist: track.artist,
          albumTitle: track.albumName ?? undefined,
          artworkUrl: sanitizeLockScreenArtworkUrl(track.thumbnailUrl),
        },
        {
          showNextTrack: true,
          showPreviousTrack: true,
          showSeekForward: false,
          showSeekBackward: false,
          isLiveStream: false,
        }
      );
    } catch {
      // Lock screen controls may be unsupported in some runtimes.
    }
  }, []);

  const flushPlayEvent = useCallback(() => {
    const tracked = activePlayTrackRef.current;
    const elapsed = Math.round(accumulatedPlayMsRef.current);
    if (tracked && elapsed >= 3000) {
      void recordPlayEvent(tracked, elapsed).catch(() => {});
    }
    accumulatedPlayMsRef.current = 0;
    lastTickTimestampRef.current = null;
  }, []);

  const maybeScrobble = useCallback((track: Track, durationSec: number) => {
    const cfg = scrobbleConfigRef.current;
    const anyEnabled =
      cfg.lastFmEnabled || cfg.libreFmEnabled || cfg.listenBrainzEnabled;
    if (!anyEnabled) return;
    if (scrobbledTrackIdRef.current === track.id) return;

    const effectiveDurSec = durationSec > 0 ? durationSec : track.durationSec;
    if (effectiveDurSec < 10) return;

    const percent = Math.max(10, Math.min(100, cfg.scrobblePercent || 50));
    const thresholdMs =
      effectiveDurSec < 30
        ? effectiveDurSec * 1000 * (percent / 100)
        : Math.min(240_000, Math.max(30_000, effectiveDurSec * 1000 * (percent / 100)));

    if (scrobbleAccumulatedMsRef.current >= thresholdMs) {
      scrobbledTrackIdRef.current = track.id;
      void submitScrobble(
        track,
        cfg,
        playStartedEpochSecRef.current || Math.floor(Date.now() / 1000)
      ).catch(() => {});
    }
  }, []);

  const buildResolveOptions = useCallback((): ResolveStreamOptions => {
    const pb = playbackSettingsRef.current;
    const lab = audioLabRef.current;
    return {
      preferredQuality: pb.streamingQuality,
      preferJioSaavn: pb.preferJioSaavn,
      flacEnabled: lab.flacEnabled,
      flacProviderOrder: lab.flacProviderOrder,
      monochromeUrl: lab.monochromeUrl,
      qobuzAppId: lab.qobuzAppId,
      qobuzAppSecret: lab.qobuzAppSecret,
      qobuzAuthToken: lab.qobuzAuthToken,
      addonUrls: lab.addonUrls,
      getOfflineUri: async (t) => {
        const [offline, cached] = await Promise.all([
          getOfflineUri(t.id),
          getCachedAudioUri(t.id),
        ]);
        return offline ?? cached;
      },
    };
  }, []);

  const resolveTrackStream = useCallback(
    async (track: Track, signal?: AbortSignal): Promise<StreamResult | null> => {
      return resolveStreamForTrack(track, {
        ...buildResolveOptions(),
        ...(signal ? { signal } : {}),
      });
    },
    [buildResolveOptions]
  );

  const loadLyricsInternal = useCallback(
    async (track: Track, force: boolean = false): Promise<LyricsData | null> => {
      const reqId = ++lyricsRequestIdRef.current;
      setIsLoadingLyrics(true);

      try {
        if (!force) {
          const cached = await getCachedLyrics(track.id);
          if (reqId !== lyricsRequestIdRef.current) return null;
          if (cached) {
            const hydrated: LyricsData =
              appearanceRef.current.romanizeLyrics &&
              cached.lines.some(
                (line) => !line.romanized || /[\u093C\uFFFD]/.test(line.romanized)
              )
                ? { ...cached, lines: romanizeLyricLines(cached.lines) }
                : cached;
            setCurrentLyrics(hydrated);
            return hydrated;
          }
        }

        const fetched = await fetchLyrics(track, {
          romanize: appearanceRef.current.romanizeLyrics,
        });
        if (reqId !== lyricsRequestIdRef.current) return null;

        if (fetched) {
          const withOffset: LyricsData = {
            ...fetched,
            offsetMs: fetched.offsetMs ?? appearanceRef.current.lyricsOffsetMs,
          };
          setCurrentLyrics(withOffset);
          void saveLyrics(withOffset).catch(() => {});
          return withOffset;
        }

        setCurrentLyrics(null);
        return null;
      } catch {
        if (reqId === lyricsRequestIdRef.current) {
          setCurrentLyrics(null);
        }
        return null;
      } finally {
        if (reqId === lyricsRequestIdRef.current) {
          setIsLoadingLyrics(false);
        }
      }
    },
    []
  );

  const loadCanvasInternal = useCallback(async (track: Track): Promise<void> => {
    const reqId = ++canvasRequestIdRef.current;
    if (!appearanceRef.current.canvasEnabled) {
      setCurrentCanvas(null);
      return;
    }

    try {
      const result = await fetchCanvas(track);
      if (reqId !== canvasRequestIdRef.current) return;
      setCurrentCanvas(result);
    } catch {
      if (reqId === canvasRequestIdRef.current) {
        setCurrentCanvas(null);
      }
    }
  }, []);

  const loadSponsorSegmentsInternal = useCallback(async (track: Track): Promise<void> => {
    sponsorSegmentsRef.current = [];
    dismissedSponsorUuidsRef.current.clear();
    lastSponsorSkippedUuidRef.current = null;
    clearSponsorBannerTimer();
    setActiveSponsorSkip(null);

    const pb = playbackSettingsRef.current;
    if (!pb.sponsorBlockEnabled) return;

    const ytId = getYouTubeIdForTrack(track);
    if (!ytId) return;

    try {
      const segments = await fetchSponsorSegments(ytId, pb.sponsorCategories);
      if (currentTrackRef.current?.id === track.id) {
        sponsorSegmentsRef.current = segments;
      }
    } catch {
      // Non-fatal enrichment failure.
    }
  }, [clearSponsorBannerTimer]);

  const enrichForTrack = useCallback(
    (track: Track) => {
      setCoverArtUrl(track.thumbnailUrl ?? null);
      void loadSponsorSegmentsInternal(track);
      void loadLyricsInternal(track, false);
      void loadCanvasInternal(track);
      void recoverSong(track, QUEUE_API_DEPS).catch(() => {});

      const cfg = scrobbleConfigRef.current;
      if (
        (cfg.lastFmEnabled || cfg.libreFmEnabled || cfg.listenBrainzEnabled) &&
        nowPlayingSentTrackIdRef.current !== track.id
      ) {
        nowPlayingSentTrackIdRef.current = track.id;
        void sendNowPlaying(track, cfg).catch(() => {});
      }
    },
    [loadCanvasInternal, loadLyricsInternal, loadSponsorSegmentsInternal, setCoverArtUrl]
  );

  const clearTrackTimers = useCallback(() => {
    if (enrichTimerRef.current) {
      clearTimeout(enrichTimerRef.current);
      enrichTimerRef.current = null;
    }
    if (preloadTimerRef.current) {
      clearTimeout(preloadTimerRef.current);
      preloadTimerRef.current = null;
    }
  }, []);

  const loadAndPlayTrack = useCallback(
    async (
      track: Track,
      autoPlay: boolean = true,
      startPositionSec: number = 0
    ): Promise<boolean> => {
      const reqId = ++loadRequestIdRef.current;
      preloadGenerationRef.current += 1;
      preloadInFlightTrackIdRef.current = null;
      if (activeResolveAbortRef.current) {
        activeResolveAbortRef.current.abort();
        activeResolveAbortRef.current = null;
      }
      cancelCrossfade();
      clearTrackTimers();

      isLoadingStreamRef.current = true;
      awaitingNewSourceStartRef.current = true;
      hasPlayedCurrentSourceRef.current = false;
      sourceReplacedAtRef.current = 0;
      lastSeekTargetRef.current =
        startPositionSec > 0
          ? { sec: startPositionSec, until: Date.now() + 1200 }
          : null;
      lastStatusEventAtRef.current = 0;
      lastLockScreenDurTrackIdRef.current =
        track.durationSec > 0 ? track.id : null;

      // Immediately stop & mute BOTH players so zero residual PCM tail from the previous song
      // can ever bleed through after tapping Next/Previous.
      safePause(primaryRef.current);
      safePause(secondaryRef.current);
      safeSetVolume(primaryRef.current, 0);
      safeSetVolume(secondaryRef.current, 0);
      setIsPlaying(false);
      setActiveStreamSource(null);
      setActiveStreamCodec(null);
      setActiveStreamBitrateKbps(null);
      didFallbackAacForTrackIdRef.current = null;
      ttfsStartRef.current = {
        trackId: track.id,
        title: track.title,
        tappedAt: Date.now(),
        resolveMs: null,
        source: null,
        logged: false,
      };
      currentTrackRef.current = track;
      setCurrentTrack(track);
      logPlaybackDebug(
        'SKIP',
        `load "${track.title}"`,
        `${track.source}:${track.id} dur=${track.durationSec || 0}s preload=${preloadedTrackIdRef.current === track.id}`
      );

      // Update lock-screen/notification metadata on the player that will actually own this track
      // (avoid binding the OLD active player when a different slot already preloaded this track).
      const preloadedStreamForCheck = preloadedStreamRef.current;
      const isPreloadedFresh =
        preloadedStreamForCheck !== null &&
        (!preloadedStreamForCheck.expiresAt ||
          Date.now() < preloadedStreamForCheck.expiresAt - 30_000);
      const willUsePreloadedSlot =
        preloadedTrackIdRef.current === track.id &&
        preloadedSlotRef.current !== null &&
        isPreloadedFresh &&
        startPositionSec <= 0.1;
      if (!willUsePreloadedSlot) {
        const immediatePlayer = getActivePlayer() ?? ensurePrimaryPlayer();
        if (immediatePlayer) {
          syncLockScreen(immediatePlayer, track);
        }
      }

      // Flush listening stats for previous track.
      if (activePlayTrackRef.current && activePlayTrackRef.current.id !== track.id) {
        flushPlayEvent();
      }
      activePlayTrackRef.current = track;
      accumulatedPlayMsRef.current = 0;
      scrobbleAccumulatedMsRef.current = 0;
      playStartedEpochSecRef.current = Math.floor(Date.now() / 1000);
      lastTickTimestampRef.current = autoPlay ? Date.now() : null;
      scrobbledTrackIdRef.current = null;
      didHandleFinishForTrackIdRef.current = null;

      // Clear loadedTrackIdRef BEFORE resolving/replacing so:
      // 1) handleStatusUpdate/poller can NEVER leak the previous track's progress or playing state,
      // 2) togglePlayPause can NEVER call safePlay() on the old track if resolution fails or lags!
      loadedTrackIdRef.current = null;
      lastPositionSecRef.current = startPositionSec;
      lastDurationSecRef.current = track.durationSec || 0;
      progressStore.update(
        {
          positionSec: startPositionSec,
          durationSec: track.durationSec || 0,
          bufferedSec: 0,
          progressRatio:
            track.durationSec > 0 ? Math.min(1, startPositionSec / track.durationSec) : 0,
        },
        true
      );

      setCurrentLyrics(null);
      setCurrentCanvas(null);
      setActiveSponsorSkip(null);
      setIsLoadingStream(true);
      setIsBuffering(true);

      // Await background audio mode ONLY if not yet initialized; otherwise fire-and-forget.
      if (!backgroundModeReadyRef.current) {
        await ensureBackgroundAudioMode();
        if (
          reqId !== loadRequestIdRef.current ||
          currentTrackRef.current?.id !== track.id
        ) {
          return true;
        }
      } else {
        void ensureBackgroundAudioMode();
      }

      const schedulePostPlayWork = (durSec: number) => {
        if (autoPlay) {
          lastSyncedPlayingRef.current = true;
          lastSyncedTrackIdRef.current = track.id;
          syncWidget(track, true, startPositionSec, durSec);
        }
        // Defer non-critical enrichment (lyrics, canvas, sponsorblock, graph) briefly
        // so the audio decoder and first buffer get full network + JS-thread priority.
        enrichTimerRef.current = setTimeout(() => {
          enrichTimerRef.current = null;
          if (reqId === loadRequestIdRef.current && currentTrackRef.current?.id === track.id) {
            enrichForTrack(track);
          }
        }, 120);

        if (autoPlay) {
          // Eagerly preload NEXT track into inactive player + warm stream cache for PREV track.
          preloadTimerRef.current = setTimeout(() => {
            preloadTimerRef.current = null;
            if (reqId === loadRequestIdRef.current && currentTrackRef.current?.id === track.id) {
              void preloadNextTrackRef.current();
            }
          }, 500);
        }
      };

      try {
        const { primary } = ensurePlayers();
        if (!primary) {
          isLoadingStreamRef.current = false;
          setIsLoadingStream(false);
          setIsBuffering(false);
          return false;
        }

        // Fast-path: if the inactive slot already preloaded & loaded this exact track, swap in 0ms!
        const candidatePreload = preloadedStreamRef.current;
        if (
          preloadedTrackIdRef.current === track.id &&
          preloadedSlotRef.current !== null &&
          candidatePreload !== null &&
          (!candidatePreload.expiresAt || Date.now() < candidatePreload.expiresAt - 30_000) &&
          startPositionSec <= 0.1
        ) {
          const oldPlayer = getActivePlayer();
          const newSlot = preloadedSlotRef.current;
          const newPlayer = getPlayerBySlot(newSlot);
          const preloadedStream = candidatePreload;

          preloadedTrackIdRef.current = null;
          preloadedSlotRef.current = null;
          preloadedStreamRef.current = null;

          if (newPlayer && newPlayer.isLoaded) {
            safePause(oldPlayer);
            safeSetVolume(oldPlayer, 0);
            activeSlotRef.current = newSlot;
            loadedTrackIdRef.current = track.id;
            logPlaybackDebug(
              'SLOT',
              `preloaded swap "${track.title}" -> ${newSlot}`,
              `${preloadedStream.source} ${preloadedStream.codec ?? '?'} ${preloadedStream.bitrateKbps ?? '?'}kbps`
            );
            safeSetVolume(newPlayer, 1);
            applyRateToPlayer(newPlayer, playbackSettingsRef.current.playbackSpeed);
            syncLockScreen(newPlayer, track);
            setActiveStreamSource(preloadedStream.source);
            setActiveStreamCodec(preloadedStream.codec ?? null);
            setActiveStreamBitrateKbps(preloadedStream.bitrateKbps ?? null);
            const preloadedDur = preloadedStream.durationSec ?? track.durationSec;
            if (preloadedDur && preloadedDur > 0) {
              lastDurationSecRef.current = preloadedDur;
              lastLockScreenDurTrackIdRef.current = track.id;
              progressStore.update(
                {
                  positionSec: 0,
                  durationSec: preloadedDur,
                  bufferedSec: 0,
                  progressRatio: 0,
                },
                true
              );
            }
            sourceReplacedAtRef.current = Date.now();
            awaitingNewSourceStartRef.current = !newPlayer.isLoaded;
            isLoadingStreamRef.current = false;
            setIsLoadingStream(false);
            setIsBuffering(false);
            if (autoPlay) {
              if (newPlayer.isLoaded && Number.isFinite(newPlayer.currentTime) && newPlayer.currentTime > 0.5) {
                await newPlayer.seekTo(0).catch(() => {});
              }
              safePlay(newPlayer);
              hasPlayedCurrentSourceRef.current = true;
              setIsPlaying(true);
            }
            schedulePostPlayWork(preloadedDur);
            return true;
          }
        }

        const cachedStream =
          startPositionSec <= 0.1
            ? getCachedStreamForTrack(track, buildResolveOptions())
            : null;
        let resolved: StreamResult | null = cachedStream;
        const resolveCallStart = Date.now();
        if (!resolved?.url) {
          const abortController = new AbortController();
          activeResolveAbortRef.current = abortController;
          try {
            resolved = await resolveTrackStream(track, abortController.signal);
          } finally {
            if (activeResolveAbortRef.current === abortController) {
              activeResolveAbortRef.current = null;
            }
          }
        }
        if (ttfsStartRef.current?.trackId === track.id) {
          ttfsStartRef.current.resolveMs = cachedStream ? 0 : Date.now() - resolveCallStart;
          ttfsStartRef.current.source = resolved?.source ?? null;
        }
        if (
          reqId !== loadRequestIdRef.current ||
          currentTrackRef.current?.id !== track.id
        ) {
          return true;
        }

        if (!resolved?.url) {
          logPlaybackDebug(
            'ERROR',
            `no stream for "${track.title}"`,
            `${track.source}:${track.id}`
          );
          console.warn(
            `[AudioContext] No playable stream resolved for "${track.title}" (${track.source}:${track.id})`
          );
          isLoadingStreamRef.current = false;
          awaitingNewSourceStartRef.current = false;
          setIsLoadingStream(false);
          setIsBuffering(false);
          setIsPlaying(false);
          setActiveStreamSource(null);
          setActiveStreamCodec(null);
          setActiveStreamBitrateKbps(null);
          return false;
        }

        // Clear stale preload slot if it does not match.
        const inactive = getPlayerBySlot(getInactiveSlot());
        safePause(inactive);
        safeSetVolume(inactive, 0);
        preloadedTrackIdRef.current = null;
        preloadedSlotRef.current = null;
        preloadedStreamRef.current = null;

        const player = getActivePlayer();
        if (
          !player ||
          reqId !== loadRequestIdRef.current ||
          currentTrackRef.current?.id !== track.id
        ) {
          isLoadingStreamRef.current = false;
          return true;
        }

        const source = toAudioSource(resolved, track);
        sourceReplacedAtRef.current = Date.now();
        awaitingNewSourceStartRef.current = true;
        hasPlayedCurrentSourceRef.current = false;
        // Clear any stale position guard from the previous track before replacing source
        // so ExoPlayer's old currentTime never bleeds into the new track's progress bar.
        lastSeekTargetRef.current = {
          sec: startPositionSec,
          until: Date.now() + 900,
        };
        player.replace(source);
        loadedTrackIdRef.current = track.id;
        logPlaybackDebug(
          'PLAYER',
          `replace(${activeSlotRef.current}) "${track.title}"`,
          `${resolved.source} ${resolved.codec ?? '?'} ${resolved.bitrateKbps ?? '?'}kbps hdr=${Boolean(resolved.headers && Object.keys(resolved.headers).length > 0)}`
        );
        safeSetVolume(player, 1);
        applyRateToPlayer(player, playbackSettingsRef.current.playbackSpeed);
        if (resolved.durationSec && resolved.durationSec > 0 && lastDurationSecRef.current <= 0) {
          lastDurationSecRef.current = resolved.durationSec;
          lastLockScreenDurTrackIdRef.current = track.id;
          progressStore.update(
            {
              positionSec: startPositionSec,
              durationSec: resolved.durationSec,
              bufferedSec: 0,
              progressRatio: Math.min(1, startPositionSec / resolved.durationSec),
            },
            true
          );
        }
        // Re-sync lock-screen metadata now that source/duration are attached (reuses MediaSession).
        syncLockScreen(player, track);
        setActiveStreamSource(resolved.source);
        setActiveStreamCodec(resolved.codec ?? null);
        setActiveStreamBitrateKbps(resolved.bitrateKbps ?? null);

        if (startPositionSec > 0) {
          await player.seekTo(startPositionSec).catch(() => {});
        }

        if (
          reqId !== loadRequestIdRef.current ||
          currentTrackRef.current?.id !== track.id
        ) {
          return true;
        }

        isLoadingStreamRef.current = false;
        if (autoPlay) {
          safePlay(player);
          setIsPlaying(true);
        } else {
          safePause(player);
          setIsPlaying(false);
        }

        schedulePostPlayWork(resolved.durationSec ?? track.durationSec);
        return true;
      } catch (err) {
        console.warn(`[AudioContext] Playback error for "${track.title}":`, err);
        if (
          reqId === loadRequestIdRef.current &&
          currentTrackRef.current?.id === track.id
        ) {
          isLoadingStreamRef.current = false;
          awaitingNewSourceStartRef.current = false;
          setIsPlaying(false);
          setActiveStreamSource(null);
          setActiveStreamCodec(null);
          setActiveStreamBitrateKbps(null);
          return false;
        }
        return true;
      } finally {
        if (reqId === loadRequestIdRef.current) {
          isLoadingStreamRef.current = false;
          setIsLoadingStream(false);
          setIsBuffering(false);
        }
      }
    },
    [
      buildResolveOptions,
      cancelCrossfade,
      clearTrackTimers,
      enrichForTrack,
      ensureBackgroundAudioMode,
      ensurePlayers,
      ensurePrimaryPlayer,
      flushPlayEvent,
      getActivePlayer,
      getInactiveSlot,
      getPlayerBySlot,
      progressStore,
      resolveTrackStream,
      syncLockScreen,
      syncWidget,
    ]
  );

  const preloadNextTrack = useCallback(async () => {
    const pb = playbackSettingsRef.current;
    if (!pb.gaplessEnabled && pb.crossfadeSeconds <= 0) return;
    if (isCrossfadingRef.current || isLoadingStreamRef.current) return;

    const preloadGen = preloadGenerationRef.current;
    const state = queueManager.getState();
    const activeId = currentTrackRef.current?.id;

    // Non-blocking bounded-concurrency LRU prewarm for [next1, prev1, next2]
    // so Next, Previous, and rapid double-Next skips resolve instantly from cache.
    const nextIdx = queueManager.getNextIndex();
    if (nextIdx === null) return;
    const nextTrack = state.items[nextIdx];
    if (!nextTrack || nextTrack.id === activeId) return;
    if (
      preloadedTrackIdRef.current === nextTrack.id ||
      preloadInFlightTrackIdRef.current === nextTrack.id
    ) {
      return;
    }

    // Prevent spamming prewarmStreams & failed resolves every 250ms tick.
    const attemptKey = `${activeId ?? ''}:${nextTrack.id}`;
    const lastAttempt = preloadAttemptRef.current;
    if (lastAttempt && lastAttempt.key === attemptKey && Date.now() - lastAttempt.at < 30_000) {
      return;
    }
    preloadAttemptRef.current = { key: attemptKey, at: Date.now() };

    const prevIdx = queueManager.getPreviousIndex();
    const prewarmCandidates: Track[] = [];
    const seenPrewarmIds = new Set<string>();
    if (activeId) seenPrewarmIds.add(activeId);

    const pushCandidate = (candidate: Track | undefined) => {
      if (!candidate || seenPrewarmIds.has(candidate.id)) return;
      seenPrewarmIds.add(candidate.id);
      prewarmCandidates.push(candidate);
    };

    pushCandidate(nextTrack);
    if (prevIdx !== null) pushCandidate(state.items[prevIdx]);
    if (state.playOrder.length > 0) {
      const nextPos = state.playOrder.indexOf(nextIdx);
      const next2OrderIdx = nextPos >= 0 ? nextPos + 1 : -1;
      if (next2OrderIdx >= 0 && next2OrderIdx < state.playOrder.length) {
        pushCandidate(state.items[state.playOrder[next2OrderIdx]]);
      } else if (state.repeatMode === 'all' && state.playOrder.length > 2) {
        pushCandidate(state.items[state.playOrder[0]]);
      }
    }

    if (prewarmCandidates.length > 0) {
      void prewarmStreams(prewarmCandidates, buildResolveOptions(), 2);
    }

    preloadInFlightTrackIdRef.current = nextTrack.id;
    try {
      const resolved = await resolveTrackStream(nextTrack);
      if (!resolved?.url) return;
      if (
        preloadGen !== preloadGenerationRef.current ||
        preloadInFlightTrackIdRef.current !== nextTrack.id ||
        isCrossfadingRef.current ||
        isLoadingStreamRef.current
      ) {
        return;
      }

      const targetSlot = getInactiveSlot();
      const inactivePlayer =
        targetSlot === 'secondary' ? ensureSecondaryPlayer() : ensurePrimaryPlayer();
      if (!inactivePlayer) return;

      inactivePlayer.replace(toAudioSource(resolved, nextTrack));
      safePause(inactivePlayer);
      safeSetVolume(inactivePlayer, 0);
      applyRateToPlayer(inactivePlayer, playbackSettingsRef.current.playbackSpeed);

      preloadedTrackIdRef.current = nextTrack.id;
      preloadedSlotRef.current = targetSlot;
      preloadedStreamRef.current = resolved;
    } catch {
      // Preload failures are non-fatal; normal resolution happens on track advance.
    } finally {
      if (preloadInFlightTrackIdRef.current === nextTrack.id) {
        preloadInFlightTrackIdRef.current = null;
      }
    }
  }, [
    buildResolveOptions,
    ensurePrimaryPlayer,
    ensureSecondaryPlayer,
    getInactiveSlot,
    resolveTrackStream,
  ]);

  preloadNextTrackRef.current = preloadNextTrack;

  const startEqualPowerCrossfade = useCallback(
    (fadeSeconds: number) => {
      if (isCrossfadingRef.current) return;
      const nextIdx = queueManager.getNextIndex();
      if (nextIdx === null) return;
      const nextTrack = queueManager.getState().items[nextIdx];
      if (!nextTrack) return;
      if (
        preloadedTrackIdRef.current !== nextTrack.id ||
        preloadedSlotRef.current === null ||
        preloadedStreamRef.current === null
      ) {
        return;
      }

      const outgoingSlot = activeSlotRef.current;
      const incomingSlot = preloadedSlotRef.current;
      if (outgoingSlot === incomingSlot) return;

      const outgoing = getPlayerBySlot(outgoingSlot);
      const incoming = getPlayerBySlot(incomingSlot);
      const incomingStream = preloadedStreamRef.current;
      if (
        !outgoing ||
        !incoming ||
        !incoming.isLoaded ||
        !incomingStream ||
        (incomingStream.expiresAt && Date.now() >= incomingStream.expiresAt - 30_000)
      ) {
        return;
      }

      const durationMs = Math.max(1000, Math.min(12000, fadeSeconds * 1000));
      const startedAt = Date.now();
      isCrossfadingRef.current = true;

      safeSetVolume(incoming, 0);
      applyRateToPlayer(incoming, playbackSettingsRef.current.playbackSpeed);
      safePlay(incoming);

      crossfadeTimerRef.current = setInterval(() => {
        const elapsed = Date.now() - startedAt;
        const progress = Math.min(1, elapsed / durationMs);

        // Equal-power curves preserve perceived loudness through the midpoint.
        const outGain = Math.cos(progress * Math.PI * 0.5);
        const inGain = Math.sin(progress * Math.PI * 0.5);
        safeSetVolume(outgoing, outGain);
        safeSetVolume(incoming, inGain);

        if (progress >= 1) {
          cancelCrossfade();
          safePause(outgoing);
          safeSetVolume(outgoing, 0);
          safeSetVolume(incoming, 1);

          // Promote incoming slot without reloading audio.
          flushPlayEvent();
          activeSlotRef.current = incomingSlot;
          sourceReplacedAtRef.current = Date.now();
          awaitingNewSourceStartRef.current = false;
          hasPlayedCurrentSourceRef.current = true;
          lastPositionSecRef.current = 0;
          lastDurationSecRef.current = incomingStream.durationSec ?? nextTrack.durationSec ?? 0;
          lastSeekTargetRef.current = null;
          preloadedTrackIdRef.current = null;
          preloadedSlotRef.current = null;
          preloadedStreamRef.current = null;

          currentTrackRef.current = nextTrack;
          activePlayTrackRef.current = nextTrack;
          loadedTrackIdRef.current = nextTrack.id;
          accumulatedPlayMsRef.current = 0;
          scrobbleAccumulatedMsRef.current = 0;
          playStartedEpochSecRef.current = Math.floor(Date.now() / 1000);
          lastTickTimestampRef.current = Date.now();
          scrobbledTrackIdRef.current = null;
          didHandleFinishForTrackIdRef.current = null;

          progressStore.update(
            {
              positionSec: 0,
              durationSec: lastDurationSecRef.current,
              bufferedSec: 0,
              progressRatio: 0,
            },
            true
          );

          setActiveStreamSource(incomingStream.source);
          setActiveStreamCodec(incomingStream.codec ?? null);
          setActiveStreamBitrateKbps(incomingStream.bitrateKbps ?? null);
          setIsPlaying(true);
          syncLockScreen(incoming, nextTrack);
          syncWidget(nextTrack, true, 0, incomingStream.durationSec ?? nextTrack.durationSec);
          enrichForTrack(nextTrack);

          clearTrackTimers();
          preloadTimerRef.current = setTimeout(() => {
            preloadTimerRef.current = null;
            if (currentTrackRef.current?.id === nextTrack.id) {
              void preloadNextTrackRef.current();
            }
          }, 500);

          skipNextAutoLoadTrackIdRef.current = nextTrack.id;
          queueManager.skipToIndex(nextIdx);
        }
      }, CROSSFADE_STEP_MS);
    },
    [
      cancelCrossfade,
      clearTrackTimers,
      enrichForTrack,
      flushPlayEvent,
      getPlayerBySlot,
      progressStore,
      syncLockScreen,
      syncWidget,
    ]
  );

  const handleTrackFinished = useCallback(async () => {
    const activeTrack = currentTrackRef.current;
    if (!activeTrack) return;
    if (didHandleFinishForTrackIdRef.current === activeTrack.id) return;
    didHandleFinishForTrackIdRef.current = activeTrack.id;

    flushPlayEvent();

    // Repeat one: restart cleanly in place.
    if (queueManager.getState().repeatMode === 'one') {
      didHandleFinishForTrackIdRef.current = null;
      const player = getActivePlayer();
      if (player) {
        const reqId = loadRequestIdRef.current;
        lastSeekTargetRef.current = { sec: 0, until: Date.now() + 800 };
        sourceReplacedAtRef.current = Date.now();
        await player.seekTo(0).catch(() => {});
        if (
          reqId !== loadRequestIdRef.current ||
          currentTrackRef.current?.id !== activeTrack.id
        ) {
          return;
        }
        safePlay(player);
        setIsPlaying(true);
      }
      scrobbleAccumulatedMsRef.current = 0;
      playStartedEpochSecRef.current = Math.floor(Date.now() / 1000);
      lastTickTimestampRef.current = Date.now();
      return;
    }

    // 0ms gapless handoff when next track is already preloaded in inactive player.
    const nextIdx = queueManager.getNextIndex();
    const nextCandidate = nextIdx !== null ? queueManager.getState().items[nextIdx] : null;
    const gaplessPreload = preloadedStreamRef.current;
    if (
      nextCandidate &&
      preloadedTrackIdRef.current === nextCandidate.id &&
      preloadedSlotRef.current !== null &&
      gaplessPreload !== null &&
      (!gaplessPreload.expiresAt || Date.now() < gaplessPreload.expiresAt - 30_000)
    ) {
      const outgoing = getActivePlayer();
      const incomingSlot = preloadedSlotRef.current;
      const incoming = getPlayerBySlot(incomingSlot);
      const stream = gaplessPreload;

      if (incoming && incoming.isLoaded) {
        safePause(outgoing);
        safeSetVolume(outgoing, 0);
        activeSlotRef.current = incomingSlot;
        sourceReplacedAtRef.current = Date.now();
        awaitingNewSourceStartRef.current = false;
        hasPlayedCurrentSourceRef.current = true;
        lastPositionSecRef.current = 0;
        lastDurationSecRef.current = stream.durationSec ?? nextCandidate.durationSec ?? 0;
        lastSeekTargetRef.current = null;
        preloadedTrackIdRef.current = null;
        preloadedSlotRef.current = null;
        preloadedStreamRef.current = null;

        safeSetVolume(incoming, 1);
        applyRateToPlayer(incoming, playbackSettingsRef.current.playbackSpeed);
        safePlay(incoming);

        currentTrackRef.current = nextCandidate;
        activePlayTrackRef.current = nextCandidate;
        loadedTrackIdRef.current = nextCandidate.id;
        accumulatedPlayMsRef.current = 0;
        scrobbleAccumulatedMsRef.current = 0;
        playStartedEpochSecRef.current = Math.floor(Date.now() / 1000);
        lastTickTimestampRef.current = Date.now();
        scrobbledTrackIdRef.current = null;
        didHandleFinishForTrackIdRef.current = null;

        progressStore.update(
          {
            positionSec: 0,
            durationSec: lastDurationSecRef.current,
            bufferedSec: 0,
            progressRatio: 0,
          },
          true
        );

        setActiveStreamSource(stream.source);
        setActiveStreamCodec(stream.codec ?? null);
        setActiveStreamBitrateKbps(stream.bitrateKbps ?? null);
        setIsPlaying(true);
        syncLockScreen(incoming, nextCandidate);
        syncWidget(nextCandidate, true, 0, stream.durationSec ?? nextCandidate.durationSec);
        enrichForTrack(nextCandidate);

        clearTrackTimers();
        preloadTimerRef.current = setTimeout(() => {
          preloadTimerRef.current = null;
          if (currentTrackRef.current?.id === nextCandidate.id) {
            void preloadNextTrackRef.current();
          }
        }, 500);

        skipNextAutoLoadTrackIdRef.current = nextCandidate.id;
        queueManager.skipToIndex(nextIdx!);
        return;
      }
    }

    const triedIds = new Set<string>([activeTrack.id]);
    const MAX_EOF_RETRIES = 3;
    let expectedLoadReqId = loadRequestIdRef.current;

    for (let attempt = 0; attempt < MAX_EOF_RETRIES; attempt += 1) {
      const advancedTrack = await queueManager.onTrackEnded();
      if (!advancedTrack) {
        if (loadRequestIdRef.current === expectedLoadReqId) {
          setIsPlaying(false);
          syncWidget(activeTrack, false, lastDurationSecRef.current, lastDurationSecRef.current);
        }
        return;
      }

      // If user already started a different track while onTrackEnded was awaiting, abort retry.
      if (loadRequestIdRef.current !== expectedLoadReqId) {
        return;
      }

      // Always replay when queue loops back to the same track (e.g. 1-track queue with repeat all).
      if (loadedTrackIdRef.current === advancedTrack.id && attempt === 0) {
        const player = getActivePlayer();
        if (player && player.isLoaded) {
          didHandleFinishForTrackIdRef.current = null;
          lastSeekTargetRef.current = { sec: 0, until: Date.now() + 800 };
          sourceReplacedAtRef.current = Date.now();
          await player.seekTo(0).catch(() => {});
          safePlay(player);
          setIsPlaying(true);
          playStartedEpochSecRef.current = Math.floor(Date.now() / 1000);
          lastTickTimestampRef.current = Date.now();
          return;
        }
      }

      if (triedIds.has(advancedTrack.id)) {
        // Avoid looping indefinitely over already-failed tracks.
        setIsPlaying(false);
        syncWidget(activeTrack, false, lastDurationSecRef.current, lastDurationSecRef.current);
        return;
      }
      triedIds.add(advancedTrack.id);

      const ok = await loadAndPlayTrack(advancedTrack, true, 0);
      if (ok) {
        return;
      }
      expectedLoadReqId = loadRequestIdRef.current;
      // Mark failed track finished so any trailing status event doesn't double-trigger.
      didHandleFinishForTrackIdRef.current = advancedTrack.id;
    }

    setIsPlaying(false);
    syncWidget(activeTrack, false, lastDurationSecRef.current, lastDurationSecRef.current);
  }, [
    clearTrackTimers,
    enrichForTrack,
    flushPlayEvent,
    getActivePlayer,
    getPlayerBySlot,
    loadAndPlayTrack,
    progressStore,
    syncLockScreen,
    syncWidget,
  ]);

  handleTrackFinishedRef.current = handleTrackFinished;

  const handleStatusUpdate = useCallback(
    (slot: PlayerSlot, status: AudioStatus) => {
      if (slot !== activeSlotRef.current) return;
      // Ignore stale status events emitted by the old source while a new track is resolving/loading
      // or whenever the active ExoPlayer does not yet hold `currentTrack`.
      if (isLoadingStreamRef.current) return;
      if (
        !currentTrackRef.current ||
        loadedTrackIdRef.current !== currentTrackRef.current.id
      ) {
        return;
      }

      const now = Date.now();
      lastStatusEventAtRef.current = now;

      if (awaitingNewSourceStartRef.current && status.isLoaded) {
        awaitingNewSourceStartRef.current = false;
      }

      const track = currentTrackRef.current;

      // Auto-recover when Android ExoPlayer fails on a stream (e.g. YouTube WebM/Opus 251 error/block):
      // transparently retry ONCE bypassing cache with `preferAac: true` (audio/mp4 AAC 141/140).
      const errStatus = status as AudioStatus & {
        error?: string | null;
        errorCode?: string | null;
        errorHttpStatus?: number | null;
        errorCause?: string | null;
      };
      const nativeError = errStatus.error;
      if (nativeError) {
        logPlaybackDebug(
          'ERROR',
          `ExoPlayer ${errStatus.errorCode ?? 'ERROR'} "${track?.title ?? '?'}"`,
          `http=${errStatus.errorHttpStatus ?? 'n/a'} ${errStatus.errorCause ?? nativeError}`,
          {
            errorCode: errStatus.errorCode ?? null,
            httpStatus: errStatus.errorHttpStatus ?? null,
          }
        );
      }
      if (nativeError && track && didFallbackAacForTrackIdRef.current !== track.id) {
        const isTransientNetworkError =
          errStatus.errorCode === 'ERROR_CODE_IO_NETWORK_CONNECTION_FAILED' ||
          errStatus.errorCode === 'ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT' ||
          /UnknownHostException|Unable to resolve host|SocketTimeoutException/i.test(
            String(errStatus.errorCause ?? nativeError)
          );
        logPlaybackDebug(
          'FALLBACK',
          `ExoPlayer error on "${track.title}" -> ${isTransientNetworkError ? 'retry stream (network backoff)' : 'retry AAC'}`,
          String(nativeError)
        );
        didFallbackAacForTrackIdRef.current = track.id;
        const retryReqId = ++loadRequestIdRef.current;
        const fallbackDur =
          lastDurationSecRef.current > 0 ? lastDurationSecRef.current : track.durationSec ?? 0;
        const resumeSec =
          lastPositionSecRef.current > 1 &&
          (fallbackDur <= 0 || lastPositionSecRef.current < fallbackDur - 2)
            ? lastPositionSecRef.current
            : 0;
        isLoadingStreamRef.current = true;
        setIsBuffering(true);
        setIsPlaying(false);
        const startRetry = () => {
          if (
            retryReqId !== loadRequestIdRef.current ||
            currentTrackRef.current?.id !== track.id
          ) {
            return Promise.resolve(null);
          }
          return resolveStreamForTrack(track, {
            ...buildResolveOptions(),
            // On transient DNS/network drops, keep cached URL and avoid preferAac=true
            // blasting 10 InnerTube clients into an offline socket.
            flacEnabled: isTransientNetworkError ? buildResolveOptions().flacEnabled : false,
            preferredQuality: isTransientNetworkError
              ? playbackSettingsRef.current.streamingQuality
              : 'very_high',
            bypassCache: !isTransientNetworkError,
            preferAac: !isTransientNetworkError,
            preferJioSaavn: true,
          });
        };
        void (isTransientNetworkError
          ? new Promise<void>((r) => setTimeout(r, 1_500)).then(startRetry)
          : startRetry())
          .then(async (fallbackStream) => {
            if (
              retryReqId !== loadRequestIdRef.current ||
              currentTrackRef.current?.id !== track.id
            ) {
              return;
            }
            const activePlayer = getActivePlayer();
            if (!fallbackStream?.url || !activePlayer) {
              isLoadingStreamRef.current = false;
              setIsBuffering(false);
              setIsLoadingStream(false);
              setIsPlaying(false);
              setActiveStreamSource(null);
              setActiveStreamCodec(null);
              setActiveStreamBitrateKbps(null);
              return;
            }
            const targetSeekSec =
              resumeSec > 0 &&
              fallbackStream.durationSec &&
              fallbackStream.durationSec > 2
                ? Math.min(resumeSec, fallbackStream.durationSec - 2)
                : resumeSec;
            sourceReplacedAtRef.current = Date.now();
            awaitingNewSourceStartRef.current = true;
            hasPlayedCurrentSourceRef.current = false;
            lastSeekTargetRef.current = { sec: targetSeekSec, until: Date.now() + 1200 };
            activePlayer.replace(toAudioSource(fallbackStream, track));
            loadedTrackIdRef.current = track.id;
            safeSetVolume(activePlayer, 1);
            applyRateToPlayer(activePlayer, playbackSettingsRef.current.playbackSpeed);
            if (fallbackStream.durationSec && fallbackStream.durationSec > 0) {
              lastDurationSecRef.current = fallbackStream.durationSec;
              lastLockScreenDurTrackIdRef.current = track.id;
            }
            setActiveStreamSource(fallbackStream.source);
            setActiveStreamCodec(fallbackStream.codec ?? 'aac');
            setActiveStreamBitrateKbps(fallbackStream.bitrateKbps ?? null);
            syncLockScreen(activePlayer, track);
            if (targetSeekSec > 0) {
              await activePlayer.seekTo(targetSeekSec).catch(() => {});
              if (
                retryReqId !== loadRequestIdRef.current ||
                currentTrackRef.current?.id !== track.id
              ) {
                return;
              }
            }
            isLoadingStreamRef.current = false;
            safePlay(activePlayer);
            setIsPlaying(true);
            setIsBuffering(false);
            setIsLoadingStream(false);
          })
          .catch(() => {
            if (retryReqId === loadRequestIdRef.current) {
              isLoadingStreamRef.current = false;
              setIsBuffering(false);
              setIsLoadingStream(false);
              setIsPlaying(false);
            }
          });
        return;
      }

      const rawPos = Number.isFinite(status.currentTime) ? Math.max(0, status.currentTime) : 0;
      const durationSec =
        Number.isFinite(status.duration) && status.duration > 0
          ? status.duration
          : lastDurationSecRef.current > 0
            ? lastDurationSecRef.current
            : track?.durationSec ?? 0;

      // Guard against scrubber snap-back from stale native position immediately after seekTo().
      const seekGuard = lastSeekTargetRef.current;
      const isStaleSeekPos =
        seekGuard !== null &&
        now < seekGuard.until &&
        Math.abs(rawPos - seekGuard.sec) > 2.0;
      if (seekGuard !== null && (now >= seekGuard.until || !isStaleSeekPos)) {
        lastSeekTargetRef.current = null;
      }
      const positionSec = isStaleSeekPos ? lastPositionSecRef.current : rawPos;

      if (status.playing || (!awaitingNewSourceStartRef.current && rawPos > 0.25)) {
        hasPlayedCurrentSourceRef.current = true;
      }

      // Measure exact Time-to-First-Sound (tap -> first audible frame).
      const ttfs = ttfsStartRef.current;
      if (
        ttfs &&
        !ttfs.logged &&
        track &&
        ttfs.trackId === track.id &&
        status.playing &&
        positionSec > 0.08
      ) {
        ttfs.logged = true;
        const totalMs = now - ttfs.tappedAt;
        const bufferMs =
          ttfs.resolveMs !== null ? Math.max(0, totalMs - ttfs.resolveMs) : null;
        logPlaybackDebug(
          'TTFS',
          `"${ttfs.title}" started in ${totalMs}ms`,
          `src=${ttfs.source ?? '?'} resolve=${ttfs.resolveMs ?? '?'}ms buffer=${bufferMs ?? '?'}ms`,
          { ttfsMs: totalMs, resolveMs: ttfs.resolveMs, bufferMs }
        );
      }

      lastPositionSecRef.current = positionSec;
      if (durationSec > 0) {
        lastDurationSecRef.current = durationSec;
        // Refresh lock-screen metadata once real duration arrives (MediaSession is reused, zero flicker).
        if (track && lastLockScreenDurTrackIdRef.current !== track.id) {
          lastLockScreenDurTrackIdRef.current = track.id;
          syncLockScreen(getActivePlayer(), track);
        }
      }

      if (!isCrossfadingRef.current) {
        setIsPlaying((prev) => (prev === status.playing ? prev : status.playing));
        // Keep Android foreground media service & wake locks synced on real play/pause transitions
        // (e.g. resume after buffering, Bluetooth play, or transient focus recovery).
        if (
          track &&
          !status.isBuffering &&
          (lastSyncedPlayingRef.current !== status.playing ||
            lastSyncedTrackIdRef.current !== track.id)
        ) {
          lastSyncedPlayingRef.current = status.playing;
          lastSyncedTrackIdRef.current = track.id;
          syncWidget(track, status.playing, positionSec, durationSec);
        }
      }
      setIsBuffering((prev) => (prev === status.isBuffering ? prev : status.isBuffering));

      progressStore.update({
        positionSec,
        durationSec,
        bufferedSec: status.isLoaded ? Math.min(durationSec, positionSec + 10) : 0,
        progressRatio: durationSec > 0 ? Math.min(1, Math.max(0, positionSec / durationSec)) : 0,
      });

      queueManager.setPositionMs(positionSec * 1000);

      // Accumulate real play time & check scrobble threshold.
      if (status.playing && track) {
        if (lastTickTimestampRef.current !== null) {
          const delta = Math.min(2000, Math.max(0, now - lastTickTimestampRef.current));
          accumulatedPlayMsRef.current += delta;
          scrobbleAccumulatedMsRef.current += delta;
        }
        lastTickTimestampRef.current = now;
        maybeScrobble(track, durationSec);
      } else {
        lastTickTimestampRef.current = null;
      }

      // SponsorBlock auto-skip (1e).
      const pb = playbackSettingsRef.current;
      if (pb.sponsorBlockEnabled && status.playing && sponsorSegmentsRef.current.length > 0) {
        const hit = findActiveSponsorSegment(
          sponsorSegmentsRef.current,
          positionSec,
          dismissedSponsorUuidsRef.current
        );
        if (hit && lastSponsorSkippedUuidRef.current !== hit.uuid) {
          lastSponsorSkippedUuidRef.current = hit.uuid;
          lastSeekTargetRef.current = { sec: hit.endSec, until: Date.now() + 800 };
          const activePlayer = getActivePlayer();
          if (activePlayer) {
            void activePlayer.seekTo(hit.endSec).catch(() => {});
          }
          clearSponsorBannerTimer();
          setActiveSponsorSkip({ segment: hit, fromSec: positionSec });
          sponsorBannerTimerRef.current = setTimeout(() => {
            setActiveSponsorSkip(null);
            sponsorBannerTimerRef.current = null;
          }, SPONSOR_BANNER_TIMEOUT_MS);
        }
      }

      // Gapless preload & equal-power crossfade trigger.
      if (status.playing && durationSec > 0) {
        const remainingSec = durationSec - positionSec;
        const preloadThreshold = Math.max(PRELOAD_LEAD_SEC, pb.crossfadeSeconds + 10);
        if (remainingSec <= preloadThreshold && remainingSec > 0.5) {
          void preloadNextTrack();
        }
        if (
          pb.crossfadeSeconds > 0 &&
          remainingSec <= pb.crossfadeSeconds &&
          remainingSec > 0.2 &&
          !isCrossfadingRef.current &&
          queueManager.getState().repeatMode !== 'one'
        ) {
          startEqualPowerCrossfade(pb.crossfadeSeconds);
        }
      }

      // Strictly ignore stale/spurious didJustFinish/ended events right after replace()
      // or before the newly loaded source has actually played.
      const elapsedSinceReplaceMs =
        sourceReplacedAtRef.current > 0 ? now - sourceReplacedAtRef.current : Number.POSITIVE_INFINITY;
      const isNaturalEnd =
        status.didJustFinish ||
        (!status.playing &&
          !status.isBuffering &&
          durationSec > 1 &&
          positionSec >= durationSec - 0.35 &&
          status.playbackState === 'ended');
      if (isNaturalEnd && !isCrossfadingRef.current && !awaitingNewSourceStartRef.current && hasPlayedCurrentSourceRef.current && elapsedSinceReplaceMs >= 1200) {
        logPlaybackDebug(
          'EOF',
          `natural end "${track?.title ?? '?'}"`,
          `didJustFinish=${Boolean(status.didJustFinish)} state=${status.playbackState ?? '?'} pos=${positionSec.toFixed(1)}/${durationSec.toFixed(1)}s`
        );
        void handleTrackFinished();
      }
    },
    [
      buildResolveOptions,
      clearSponsorBannerTimer,
      getActivePlayer,
      handleTrackFinished,
      maybeScrobble,
      preloadNextTrack,
      progressStore,
      startEqualPowerCrossfade,
      syncLockScreen,
      syncWidget,
    ]
  );

  handleStatusUpdateRef.current = handleStatusUpdate;

  // Initialize background audio mode, DB, settings, primary player, and queueManager.
  // (Secondary player is created lazily when preload/crossfade actually needs it.)
  useEffect(() => {
    let mounted = true;

    void hydratePlaybackDebugEnabled();
    void ensureBackgroundAudioMode();
    // Pre-warm InnerTube guest visitorData immediately so the first cold song pick doesn't wait.
    void InnerTube.ensureVisitorData().catch(() => {});

    // Request Android 13+ notification permission so the lock screen & media output
    // notification controls can be displayed.
    if (Platform.OS === 'android' && !IS_EXPO_GO) {
      void requestNotificationPermissionsAsync().catch(() => {});
    }

    ensurePrimaryPlayer();

    queueManager.setApiDeps(QUEUE_API_DEPS);
    const unsubscribeQueue = queueManager.subscribe((state) => {
      if (!mounted) return;
      setQueue(state.items);
      setCurrentIndex(state.currentIndex);
      setCurrentTrack(state.currentTrack);
      setShuffleState(state.shuffle);
      setRepeatModeState(state.repeatMode);
      setQueueTitle(state.title);
      setAutoLoadMoreState(state.autoLoadMore);
      setInfiniteQueueLoading(state.isInfiniteQueueLoading);

      const nextTrack = state.currentTrack;
      if (nextTrack && skipNextAutoLoadTrackIdRef.current === nextTrack.id) {
        skipNextAutoLoadTrackIdRef.current = null;
      }
    });

    const unsubscribeBlocked = subscribeBlockedArtists((ids, names) => {
      queueManager.evictBlockedArtists(ids, names);
    });

    // Hydrate DB, persisted settings, AudioLab device name, and pending scrobbles.
    void (async () => {
      await initDatabase().catch(() => {});
      void refreshBlockedCache().catch(() => {});
      const [pb, lab, scrobble] = await Promise.all([
        getPlaybackSettings().catch(() => DEFAULT_PLAYBACK_SETTINGS),
        getAudioLabSettings().catch(() => DEFAULT_AUDIO_LAB_SETTINGS),
        getScrobbleConfig().catch(() => DEFAULT_SCROBBLE_CONFIG),
      ]);
      if (!mounted) return;

      setPlaybackSettingsState(pb);
      const needsPassReapply = lab.audioPassMode !== 'song_rate';
      const initialLab: AudioLabSettings = needsPassReapply
        ? { ...lab, audioPassMode: 'song_rate' }
        : lab;
      audioLabRef.current = initialLab;
      setAudioLabState(initialLab);
      scrobbleConfigRef.current = scrobble;

      queueManager.setAutoLoadMore(pb.autoLoadMore);
      queueManager.setSkipDisliked(pb.skipDisliked);
      queueManager.setPermanentShuffle(pb.permanentShuffle);
      queueManager.setFilterPolicy({
        hideExplicit: pb.hideExplicit,
        hideVideo: pb.hideVideo,
      });

      void AudioLabBridge.applySettings(initialLab).catch(() => {});
      void AudioLabBridge.getConnectedDeviceName()
        .then((res) => {
          if (mounted && res.supported) setDeviceName(res.deviceName);
        })
        .catch(() => {});

      if (needsPassReapply) {
        const startupReqId = ++audioPassRequestIdRef.current;
        void AudioLabBridge.setAudioPassMode(lab.audioPassMode)
          .then(async (res) => {
            if (!mounted || startupReqId !== audioPassRequestIdRef.current) return;
            const genuinelyApplied =
              res.applied &&
              res.supported &&
              res.mode === 'native' &&
              res.appliedMode === lab.audioPassMode;
            if (genuinelyApplied) {
              const confirmed: AudioLabSettings = {
                ...audioLabRef.current,
                audioPassMode: res.appliedMode,
              };
              audioLabRef.current = confirmed;
              setAudioLabState(confirmed);
              await setAudioLabSettings(confirmed).catch(() => {});
            } else {
              const reverted: AudioLabSettings = {
                ...audioLabRef.current,
                audioPassMode: 'song_rate',
              };
              audioLabRef.current = reverted;
              setAudioLabState(reverted);
              await setAudioLabSettings(reverted).catch(() => {});
            }
          })
          .catch(async () => {
            if (!mounted || startupReqId !== audioPassRequestIdRef.current) return;
            const reverted: AudioLabSettings = {
              ...audioLabRef.current,
              audioPassMode: 'song_rate',
            };
            audioLabRef.current = reverted;
            setAudioLabState(reverted);
            await setAudioLabSettings(reverted).catch(() => {});
          });
      }

      if (
        scrobble.lastFmEnabled ||
        scrobble.libreFmEnabled ||
        scrobble.listenBrainzEnabled
      ) {
        void flushPendingScrobbles(scrobble).catch(() => {});
      }

      const restored = await queueManager.restoreSnapshot().catch(() => false);
      if (restored && mounted) {
        const snapState = queueManager.getState();
        if (snapState.currentTrack) {
          // Leave loadedTrackIdRef null so pressing Play after cold start resolves
          // and loads the stream, resuming cleanly at the saved position.
          loadedTrackIdRef.current = null;
          lastPositionSecRef.current = snapState.positionMs / 1000;
          progressStore.update({
            positionSec: snapState.positionMs / 1000,
            durationSec: snapState.currentTrack.durationSec || 0,
            bufferedSec: 0,
            progressRatio:
              snapState.currentTrack.durationSec > 0
                ? Math.min(1, snapState.positionMs / 1000 / snapState.currentTrack.durationSec)
                : 0,
          });
          setCoverArtUrl(snapState.currentTrack.thumbnailUrl ?? null);
        }
      }
    })();

    const appStateSub = AppState.addEventListener('change', (state) => {
      appStateRef.current = state;
      if (state === 'background' || state === 'inactive') {
        flushPlayEvent();
        void queueManager.saveSnapshot(lastPositionSecRef.current * 1000).catch(() => {});
        const active = currentTrackRef.current;
        if (active && isPlayingRef.current) {
          lastSyncedPlayingRef.current = true;
          lastSyncedTrackIdRef.current = active.id;
          syncWidget(active, true, lastPositionSecRef.current, lastDurationSecRef.current);
        }
      } else if (state === 'active') {
        // Immediately sync progress & playing state when returning from background/lockscreen
        // so the full-screen scrubber never looks frozen after app resume.
        const player = getActivePlayer();
        const active = currentTrackRef.current;
        if (player && active && !isLoadingStreamRef.current) {
          const pos = Number.isFinite(player.currentTime)
            ? Math.max(0, player.currentTime)
            : lastPositionSecRef.current;
          const dur =
            Number.isFinite(player.duration) && player.duration > 0
              ? player.duration
              : lastDurationSecRef.current || active.durationSec || 0;
          lastPositionSecRef.current = pos;
          if (dur > 0) lastDurationSecRef.current = dur;
          setIsPlaying((prev) => (prev === player.playing ? prev : player.playing));
          progressStore.update(
            {
              positionSec: pos,
              durationSec: dur,
              bufferedSec: player.isLoaded ? Math.min(dur, pos + 10) : 0,
              progressRatio: dur > 0 ? Math.min(1, Math.max(0, pos / dur)) : 0,
            },
            true
          );
        }
      }
    });

    return () => {
      mounted = false;
      if (activeResolveAbortRef.current) {
        activeResolveAbortRef.current.abort();
        activeResolveAbortRef.current = null;
      }
      cancelCrossfade();
      clearTrackTimers();
      clearSponsorBannerTimer();
      flushPlayEvent();
      void queueManager.saveSnapshot(lastPositionSecRef.current * 1000).catch(() => {});
      unsubscribeQueue();
      unsubscribeBlocked();
      appStateSub.remove();
      primaryMediaActionSubRef.current?.remove();
      primaryMediaActionSubRef.current = null;
      secondaryMediaActionSubRef.current?.remove();
      secondaryMediaActionSubRef.current = null;
      try {
        primaryRef.current?.remove();
      } catch {
        // Ignore teardown error.
      }
      try {
        secondaryRef.current?.remove();
      } catch {
        // Ignore teardown error.
      }
      primaryRef.current = null;
      secondaryRef.current = null;
    };
    // Intentionally run once on provider mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch or clear Canvas when user toggles appearance.canvasEnabled.
  useEffect(() => {
    const track = currentTrackRef.current;
    if (!appearance.canvasEnabled) {
      setCurrentCanvas(null);
      return;
    }
    if (track) {
      void loadCanvasInternal(track);
    }
  }, [appearance.canvasEnabled, loadCanvasInternal]);

  // Fallback polling if native playbackStatusUpdate stalls (>500ms foreground, >1500ms background),
  // keeping the scrubber & play state synchronized smoothly even on Android ExoPlayer quirks.
  // In background/screen-off, polls every 1500ms instead of 250ms and skips UI progress fan-out
  // while keeping EOF recovery active so auto-advance still works reliably.
  useEffect(() => {
    if (!isPlaying && !isBuffering) return;
    let timer: ReturnType<typeof setInterval> | null = null;

    const runFallbackTick = () => {
      if (isLoadingStreamRef.current) return;
      if (
        !currentTrackRef.current ||
        loadedTrackIdRef.current !== currentTrackRef.current.id
      ) {
        return;
      }
      const isBackground = appStateRef.current !== 'active';
      const staleThresholdMs = isBackground ? 1500 : 500;
      if (Date.now() - lastStatusEventAtRef.current < staleThresholdMs) return;
      const player = getActivePlayer();
      if (!player) return;
      const pos = Number.isFinite(player.currentTime)
        ? Math.max(0, player.currentTime)
        : lastPositionSecRef.current;
      const dur =
        Number.isFinite(player.duration) && player.duration > 0
          ? player.duration
          : lastDurationSecRef.current > 0
            ? lastDurationSecRef.current
            : currentTrackRef.current?.durationSec ?? 0;

      const seekGuard = lastSeekTargetRef.current;
      const isStaleSeekPos =
        seekGuard !== null &&
        Date.now() < seekGuard.until &&
        Math.abs(pos - seekGuard.sec) > 2.0;
      const effectivePos = isStaleSeekPos ? lastPositionSecRef.current : pos;

      lastPositionSecRef.current = effectivePos;
      if (dur > 0) lastDurationSecRef.current = dur;

      if (!isCrossfadingRef.current && player.playing !== isPlayingRef.current) {
        setIsPlaying(player.playing);
      }
      if (player.isLoaded && awaitingNewSourceStartRef.current) {
        awaitingNewSourceStartRef.current = false;
      }

      if (!isBackground) {
        progressStore.update({
          positionSec: effectivePos,
          durationSec: dur,
          bufferedSec: player.isLoaded ? Math.min(dur, effectivePos + 10) : 0,
          progressRatio: dur > 0 ? Math.min(1, Math.max(0, effectivePos / dur)) : 0,
        });
      }

      // EOF recovery when native ended/didJustFinish event is missed or delayed on Android.
      const activeId = currentTrackRef.current?.id;
      if (
        !player.playing &&
        !isLoadingStreamRef.current &&
        !isCrossfadingRef.current &&
        hasPlayedCurrentSourceRef.current &&
        !awaitingNewSourceStartRef.current &&
        dur > 1 &&
        effectivePos >= dur - 0.4 &&
        activeId !== undefined &&
        didHandleFinishForTrackIdRef.current !== activeId
      ) {
        void handleTrackFinishedRef.current();
      }
    };

    const scheduleTimer = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      const intervalMs = appStateRef.current === 'active' ? 250 : 1500;
      timer = setInterval(runFallbackTick, intervalMs);
    };

    scheduleTimer();
    const sub = AppState.addEventListener('change', (state) => {
      appStateRef.current = state;
      scheduleTimer();
    });

    return () => {
      sub.remove();
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, [getActivePlayer, isBuffering, isPlaying, progressStore]);

  // -------------------------------------------------------------------------
  // Public Playback & Queue Actions
  // -------------------------------------------------------------------------

  const playQueueList = useCallback(
    async (tracks: Track[], startIndex: number = 0, title: string | null = null) => {
      if (tracks.length === 0) return;
      const safeIdx = Math.max(0, Math.min(startIndex, tracks.length - 1));
      const target = tracks[safeIdx];
      if (!target) return;

      await queueManager.playQueue(
        new ListQueue({
          items: tracks,
          startIndex: safeIdx,
          title,
        })
      );

      const active = queueManager.getCurrentTrack() ?? target;
      await loadAndPlayTrack(active, true, 0);
    },
    [loadAndPlayTrack]
  );

  const playTrack = useCallback(
    async (track: Track, queueContext?: Track[], title?: string | null) => {
      const primaryArtist = track.artists[0]?.id || track.artist;
      if (primaryArtist) {
        const blocked = await isArtistBlocked(primaryArtist).catch(() => false);
        if (blocked && (!queueContext || queueContext.length <= 1)) {
          return;
        }
      }

      if (queueContext && queueContext.length > 0) {
        const foundIdx = queueContext.findIndex((t) => t.id === track.id);
        const list = foundIdx >= 0 ? queueContext : [track, ...queueContext];
        const startIdx = foundIdx >= 0 ? foundIdx : 0;
        await playQueueList(list, startIdx, title ?? null);
        return;
      }

      // Single-track play starts with preload fast-path and spawns native radio:
      // JioSaavn songs use JioSaavnQueue (`reco.getreco` + `webradio.*`) instead of
      // sending a JioSaavn ID to YouTube's `next` endpoint.
      if (!track.isLocal && track.source !== 'local') {
        const radioQueue =
          track.source === 'jiosaavn' && !track.youtubeId
            ? JioSaavnQueue.radio(track, QUEUE_API_DEPS)
            : YouTubeQueue.radio(track, QUEUE_API_DEPS);
        const playPromise = queueManager.playQueue(radioQueue);
        await loadAndPlayTrack(track, true, 0);
        await playPromise;
        return;
      }

      await playQueueList([track], 0, title ?? track.title);
    },
    [loadAndPlayTrack, playQueueList]
  );

  const playYouTubeQueue = useCallback(
    async (
      endpoint: WatchEndpoint,
      preloadItem: Track | null = null,
      followAutomixPreview: boolean = false
    ) => {
      const ytQueue = new YouTubeQueue(
        endpoint,
        preloadItem,
        followAutomixPreview,
        QUEUE_API_DEPS
      );
      if (preloadItem) {
        const queuePromise = queueManager.playQueue(ytQueue);
        await loadAndPlayTrack(preloadItem, true, 0);
        await queuePromise;
        return;
      }

      await queueManager.playQueue(ytQueue);
      const active = queueManager.getCurrentTrack();
      if (active) {
        await loadAndPlayTrack(active, true, 0);
      }
    },
    [loadAndPlayTrack]
  );

  const playLocalMix = useCallback(
    async (playlistId: string, title: string = 'Local Mix') => {
      const mixQueue = new LocalMixQueue({
        playlistId,
        queueTitle: title,
        deps: QUEUE_API_DEPS,
      });
      await queueManager.playQueue(mixQueue);
      const active = queueManager.getCurrentTrack();
      if (active) {
        await loadAndPlayTrack(active, true, 0);
      }
    },
    [loadAndPlayTrack]
  );

  const playNext = useCallback((tracks: Track | Track[]) => {
    queueManager.playNext(normalizeTracksInput(tracks));
  }, []);

  const addToQueue = useCallback((tracks: Track | Track[]) => {
    queueManager.addToQueue(normalizeTracksInput(tracks));
  }, []);

  const moveQueueItem = useCallback((fromIndex: number, toIndex: number) => {
    queueManager.moveItem(fromIndex, toIndex);
  }, []);

  const removeQueueItem = useCallback((index: number) => {
    queueManager.removeItem(index);
  }, []);

  const clearQueue = useCallback((keepCurrent: boolean = true) => {
    queueManager.clearQueue(keepCurrent);
    if (!keepCurrent) {
      loadRequestIdRef.current += 1;
      preloadGenerationRef.current += 1;
      preloadInFlightTrackIdRef.current = null;
      if (activeResolveAbortRef.current) {
        activeResolveAbortRef.current.abort();
        activeResolveAbortRef.current = null;
      }
      preloadedTrackIdRef.current = null;
      preloadedSlotRef.current = null;
      preloadedStreamRef.current = null;
      isLoadingStreamRef.current = false;
      awaitingNewSourceStartRef.current = false;
      hasPlayedCurrentSourceRef.current = false;
      sourceReplacedAtRef.current = 0;
      lastSeekTargetRef.current = null;
      cancelCrossfade();
      clearTrackTimers();
      const activePlayer = getActivePlayer();
      safePause(activePlayer);
      safePause(getPlayerBySlot(getInactiveSlot()));
      if (activePlayer && Platform.OS !== 'web' && !IS_EXPO_GO) {
        try {
          activePlayer.clearLockScreenControls();
        } catch {
          // Ignore if player already cleared.
        }
      }
      setIsPlaying(false);
      setCurrentLyrics(null);
      setCurrentCanvas(null);
      setActiveStreamSource(null);
      progressStore.update(INITIAL_PROGRESS, true);
    }
  }, [cancelCrossfade, clearTrackTimers, getActivePlayer, getInactiveSlot, getPlayerBySlot, progressStore]);

  const startRadio = useCallback(
    async (seedTrack?: Track): Promise<number> => {
      if (seedTrack && seedTrack.id !== currentTrackRef.current?.id) {
        await playYouTubeQueue(
          { videoId: getYouTubeIdForTrack(seedTrack) ?? seedTrack.id },
          seedTrack,
          true
        );
        return queueManager.getState().items.length;
      }
      return queueManager.startRadioSeamlessly();
    },
    [playYouTubeQueue]
  );

  const togglePlayPause = useCallback(async () => {
    const player = getActivePlayer();
    const track = currentTrackRef.current;
    if (!track) return;

    if (!player || loadedTrackIdRef.current !== track.id || !player.isLoaded) {
      await loadAndPlayTrack(track, true, lastPositionSecRef.current);
      return;
    }

    if (isPlayingRef.current || player.playing) {
      safePause(player);
      setIsPlaying(false);
      lastSyncedPlayingRef.current = false;
      lastSyncedTrackIdRef.current = track.id;
      flushPlayEvent();
      syncWidget(track, false, lastPositionSecRef.current, lastDurationSecRef.current);
    } else {
      if (!backgroundModeReadyRef.current) {
        await ensureBackgroundAudioMode();
      } else {
        void ensureBackgroundAudioMode();
      }
      // If user pressed Play on an ended (or nearly ended) track, seek back to 0 first
      // so ExoPlayer replays cleanly instead of immediately halting at EOF.
      const effectiveDur =
        Number.isFinite(player.duration) && player.duration > 0
          ? player.duration
          : lastDurationSecRef.current;
      const effectivePos = Number.isFinite(player.currentTime)
        ? Math.max(0, player.currentTime)
        : lastPositionSecRef.current;
      const atEof =
        (lastDurationSecRef.current > 1 &&
          lastPositionSecRef.current >= lastDurationSecRef.current - 0.6) ||
        (effectiveDur > 1 && effectivePos >= effectiveDur - 0.6);

      if (atEof) {
        didHandleFinishForTrackIdRef.current = null;
        lastSeekTargetRef.current = { sec: 0, until: Date.now() + 900 };
        lastPositionSecRef.current = 0;
        sourceReplacedAtRef.current = Date.now();
        progressStore.update(
          {
            positionSec: 0,
            durationSec: effectiveDur > 0 ? effectiveDur : lastDurationSecRef.current,
            bufferedSec: Math.min(effectiveDur, 10),
            progressRatio: 0,
          },
          true
        );
        queueManager.setPositionMs(0);
        await player.seekTo(0).catch(() => {});
      }

      safePlay(player);
      hasPlayedCurrentSourceRef.current = true;
      setIsPlaying(true);
      lastSyncedPlayingRef.current = true;
      lastSyncedTrackIdRef.current = track.id;
      lastTickTimestampRef.current = Date.now();
      syncWidget(track, true, lastPositionSecRef.current, lastDurationSecRef.current);
    }
  }, [ensureBackgroundAudioMode, flushPlayEvent, getActivePlayer, loadAndPlayTrack, progressStore, syncWidget]);

  const skipNext = useCallback(async () => {
    const skipId = ++skipRequestIdRef.current;
    let next = queueManager.skipNext();
    if (next) {
      await loadAndPlayTrack(next, true, 0);
      return;
    }

    // If initial radio queue is still loading, wait for it instead of spawning a duplicate fetch.
    if (queueManager.getState().isInitializing) {
      await queueManager.waitForPendingInit();
      if (skipId !== skipRequestIdRef.current) return;
      next = queueManager.skipNext();
      if (next) {
        await loadAndPlayTrack(next, true, 0);
        return;
      }
    }

    if (queueManager.getState().hasNextPage) {
      await queueManager.triggerPagination();
      if (skipId !== skipRequestIdRef.current) return;
      const after = queueManager.skipNext();
      if (after) await loadAndPlayTrack(after, true, 0);
    } else if (playbackSettingsRef.current.autoLoadMore) {
      await queueManager.onInfiniteQueueEnabled();
      if (skipId !== skipRequestIdRef.current) return;
      const after = queueManager.skipNext();
      if (after) await loadAndPlayTrack(after, true, 0);
    }
  }, [loadAndPlayTrack]);

  const skipPrevious = useCallback(async () => {
    ++skipRequestIdRef.current;
    const player = getActivePlayer();
    if (player && player.isLoaded && lastPositionSecRef.current > 3) {
      lastSeekTargetRef.current = { sec: 0, until: Date.now() + 800 };
      lastPositionSecRef.current = 0;
      progressStore.update(
        {
          positionSec: 0,
          durationSec: lastDurationSecRef.current,
          bufferedSec: Math.min(lastDurationSecRef.current, 10),
          progressRatio: 0,
        },
        true
      );
      queueManager.setPositionMs(0);
      await player.seekTo(0).catch(() => {});
      return;
    }

    const prev = queueManager.skipPrevious();
    if (prev) {
      await loadAndPlayTrack(prev, true, 0);
    } else if (player && player.isLoaded) {
      // No previous track: restart current cleanly from 0:00.
      lastSeekTargetRef.current = { sec: 0, until: Date.now() + 800 };
      lastPositionSecRef.current = 0;
      progressStore.update(
        {
          positionSec: 0,
          durationSec: lastDurationSecRef.current,
          bufferedSec: Math.min(lastDurationSecRef.current, 10),
          progressRatio: 0,
        },
        true
      );
      queueManager.setPositionMs(0);
      await player.seekTo(0).catch(() => {});
    }
  }, [getActivePlayer, loadAndPlayTrack, progressStore]);

  const seekTo = useCallback(
    async (positionSec: number) => {
      const player = getActivePlayer();
      const duration = lastDurationSecRef.current;
      const clamped = Math.max(0, duration > 0 ? Math.min(duration, positionSec) : positionSec);
      lastSeekTargetRef.current = { sec: clamped, until: Date.now() + 750 };
      lastPositionSecRef.current = clamped;
      progressStore.update(
        {
          positionSec: clamped,
          durationSec: duration,
          bufferedSec: player?.isLoaded ? Math.min(duration, clamped + 10) : 0,
          progressRatio: duration > 0 ? Math.min(1, clamped / duration) : 0,
        },
        true
      );
      queueManager.setPositionMs(clamped * 1000);
      if (player) {
        await player.seekTo(clamped).catch(() => {});
      }
      if (currentTrackRef.current) {
        syncWidget(currentTrackRef.current, isPlayingRef.current, clamped, duration);
      }
    },
    [getActivePlayer, progressStore, syncWidget]
  );

  const remoteHandlersRef = useRef({
    togglePlayPause,
    skipNext,
    skipPrevious,
    seekTo,
  });
  useEffect(() => {
    remoteHandlersRef.current = {
      togglePlayPause,
      skipNext,
      skipPrevious,
      seekTo,
    };
  }, [togglePlayPause, skipNext, skipPrevious, seekTo]);

  // Handle home-screen widget & native remote media broadcast actions.
  useEffect(() => {
    if (Platform.OS === 'web' || !isNativeAvailable()) return;
    const sub = addRemoteMediaActionListener((event) => {
      const action = event?.action;
      if (action === 'next') {
        void remoteHandlersRef.current.skipNext();
      } else if (action === 'previous') {
        void remoteHandlersRef.current.skipPrevious();
      } else if (action === 'toggle') {
        void remoteHandlersRef.current.togglePlayPause();
      } else if (action === 'play') {
        if (!isPlayingRef.current) void remoteHandlersRef.current.togglePlayPause();
      } else if (action === 'pause') {
        if (isPlayingRef.current) void remoteHandlersRef.current.togglePlayPause();
      } else if (action === 'seek' && typeof event.positionMs === 'number' && Number.isFinite(event.positionMs)) {
        void remoteHandlersRef.current.seekTo(event.positionMs / 1000);
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  const setShuffle = useCallback((enabled: boolean) => {
    queueManager.setShuffle(enabled);
  }, []);

  const cycleRepeatMode = useCallback((): RepeatMode => {
    return queueManager.cycleRepeatMode();
  }, []);

  const toggleLikeCurrent = useCallback(async (): Promise<boolean> => {
    const track = currentTrackRef.current;
    if (!track) return false;
    const liked = await toggleLike(track);
    logPlaybackDebug('LIKE', `${liked ? 'Liked' : 'Unliked'} "${track.title}"`, `${track.source}:${track.id}`);
    queueManager.updateTrackFlags(track.id, {
      liked,
      ...(liked ? { disliked: false } : {}),
    });
    setCurrentTrack((prev) =>
      prev && prev.id === track.id ? { ...prev, liked, disliked: liked ? false : prev.disliked } : prev
    );
    const ytId = getYouTubeIdForTrack(track);
    if (ytId) {
      void InnerTube.likeVideo(ytId, liked ? true : null).catch(() => {});
    }
    return liked;
  }, []);

  const toggleDislikeCurrent = useCallback(async (): Promise<boolean> => {
    const track = currentTrackRef.current;
    if (!track) return false;
    const disliked = await toggleDislike(track);
    logPlaybackDebug('LIKE', `${disliked ? 'Disliked' : 'Cleared dislike'} "${track.title}"`, `${track.source}:${track.id}`);
    queueManager.updateTrackFlags(track.id, {
      disliked,
      ...(disliked ? { liked: false } : {}),
    });
    setCurrentTrack((prev) =>
      prev && prev.id === track.id
        ? { ...prev, disliked, liked: disliked ? false : prev.liked }
        : prev
    );
    const ytId = getYouTubeIdForTrack(track);
    if (ytId) {
      void InnerTube.likeVideo(ytId, disliked ? false : null).catch(() => {});
    }
    if (disliked && playbackSettingsRef.current.skipDisliked) {
      await skipNext();
    }
    return disliked;
  }, [skipNext]);

  const undoSponsorSkip = useCallback(async () => {
    const active = activeSponsorSkip;
    if (!active) return;
    dismissedSponsorUuidsRef.current.add(active.segment.uuid);
    lastSponsorSkippedUuidRef.current = null;
    clearSponsorBannerTimer();
    setActiveSponsorSkip(null);
    await seekTo(active.fromSec);
  }, [activeSponsorSkip, clearSponsorBannerTimer, seekTo]);

  const loadLyricsForCurrent = useCallback(
    async (force: boolean = false): Promise<LyricsData | null> => {
      const track = currentTrackRef.current;
      if (!track) return null;
      return loadLyricsInternal(track, force);
    },
    [loadLyricsInternal]
  );

  const translateCurrentLyrics = useCallback(
    async (targetLang?: string): Promise<LyricsData | null> => {
      if (!currentLyrics || currentLyrics.lines.length === 0) return null;
      const targetTrackId = currentLyrics.trackId;
      const aiConfig = await getAiConfig().catch(() => null);
      const lang = targetLang || aiConfig?.targetLanguage || 'en';
      const translatedLines = await translateLyrics(currentLyrics.lines, lang, aiConfig);
      const updated: LyricsData = {
        ...currentLyrics,
        lines: translatedLines,
      };
      if (currentTrackRef.current?.id === targetTrackId) {
        setCurrentLyrics(updated);
      }
      void saveLyrics(updated).catch(() => {});
      return updated;
    },
    [currentLyrics]
  );

  const explainCurrentLyrics = useCallback(async (): Promise<string | null> => {
    const track = currentTrackRef.current;
    if (!track || !currentLyrics || currentLyrics.lines.length === 0) return null;
    const aiConfig = await getAiConfig().catch(() => null);
    if (!aiConfig) return null;
    return explainLyricsWithAi(currentLyrics.lines, track, aiConfig);
  }, [currentLyrics]);

  const updateLyricsOffset = useCallback(
    async (offsetMs: number) => {
      updateAppearance({ lyricsOffsetMs: offsetMs });
      setCurrentLyrics((prev) => {
        if (!prev) return prev;
        const updated: LyricsData = { ...prev, offsetMs };
        void saveLyrics(updated).catch(() => {});
        return updated;
      });
    },
    [updateAppearance]
  );

  const saveCustomLyrics = useCallback(
    async (rawText: string): Promise<LyricsData | null> => {
      const track = currentTrackRef.current;
      const trimmed = rawText.trim();
      if (!track || !trimmed) return null;

      const parsedLrc = parseLrc(trimmed);
      const hasSynced = parsedLrc.synced && parsedLrc.lines.length > 0;
      const lines = hasSynced
        ? appearanceRef.current.romanizeLyrics
          ? romanizeLyricLines(parsedLrc.lines)
          : parsedLrc.lines
        : [];

      const customLyrics: LyricsData = {
        trackId: track.id,
        provider: 'custom',
        synced: hasSynced,
        wordSynced: parsedLrc.wordSynced,
        lines,
        plainText: hasSynced ? parsedLrc.plainText : trimmed,
        offsetMs: appearanceRef.current.lyricsOffsetMs ?? 0,
        fetchedAt: Date.now(),
      };

      setCurrentLyrics(customLyrics);
      await saveLyrics(customLyrics).catch(() => {});
      return customLyrics;
    },
    []
  );

  const removeCustomLyrics = useCallback(async () => {
    const track = currentTrackRef.current;
    if (!track) return;
    await deleteCachedLyrics(track.id).catch(() => {});
    setCurrentLyrics((prev) => (prev?.trackId === track.id ? null : prev));
  }, []);

  const updatePlaybackSettings = useCallback(
    async (patch: Partial<PlaybackSettings>) => {
      const next: PlaybackSettings = {
        ...playbackSettingsRef.current,
        ...patch,
      };
      playbackSettingsRef.current = next;
      setPlaybackSettingsState(next);
      await setPlaybackSettings(next).catch(() => {});

      if (patch.autoLoadMore !== undefined) {
        queueManager.setAutoLoadMore(next.autoLoadMore);
      }
      if (patch.skipDisliked !== undefined) {
        queueManager.setSkipDisliked(next.skipDisliked);
      }
      if (patch.permanentShuffle !== undefined) {
        queueManager.setPermanentShuffle(next.permanentShuffle);
      }
      if (patch.hideExplicit !== undefined || patch.hideVideo !== undefined) {
        queueManager.setFilterPolicy({
          hideExplicit: next.hideExplicit,
          hideVideo: next.hideVideo,
        });
      }
      if (patch.playbackSpeed !== undefined) {
        applyRateToPlayer(getActivePlayer(), next.playbackSpeed);
        applyRateToPlayer(getPlayerBySlot(getInactiveSlot()), next.playbackSpeed);
      }
      if (
        (patch.sponsorBlockEnabled !== undefined || patch.sponsorCategories !== undefined) &&
        currentTrackRef.current
      ) {
        void loadSponsorSegmentsInternal(currentTrackRef.current);
      }
    },
    [getActivePlayer, getInactiveSlot, getPlayerBySlot, loadSponsorSegmentsInternal]
  );

  const refreshAudioDeviceName = useCallback(async (): Promise<string | null> => {
    const res = await AudioLabBridge.getConnectedDeviceName().catch(() => null);
    if (res?.supported) {
      setDeviceName(res.deviceName);
      return res.deviceName;
    }
    return null;
  }, []);

  const applyAudioPassMode = useCallback(
    async (
      requested: AudioPassMode,
      extraPatch?: Partial<AudioLabSettings>
    ): Promise<AudioPassModeResult> => {
      const requestId = ++audioPassRequestIdRef.current;
      const hasExtraPatch = Boolean(extraPatch && Object.keys(extraPatch).length > 0);

      if (hasExtraPatch && extraPatch) {
        const optimisticBase: AudioLabSettings = {
          ...audioLabRef.current,
          ...extraPatch,
        };
        audioLabRef.current = optimisticBase;
        setAudioLabState(optimisticBase);
      }

      const result = await AudioLabBridge.setAudioPassMode(requested);
      await refreshAudioDeviceName();

      if (requestId !== audioPassRequestIdRef.current) {
        return {
          ...result,
          applied: false,
          appliedMode: audioLabRef.current.audioPassMode,
        };
      }

      const isExclusiveRequest = requested !== 'song_rate';
      const genuinelyApplied =
        result.applied &&
        result.supported &&
        result.mode === 'native' &&
        result.appliedMode === requested;
      const effectiveMode: AudioPassMode = isExclusiveRequest
        ? genuinelyApplied
          ? requested
          : 'song_rate'
        : 'song_rate';

      const next: AudioLabSettings = {
        ...audioLabRef.current,
        audioPassMode: effectiveMode,
      };
      audioLabRef.current = next;
      setAudioLabState(next);
      await setAudioLabSettings(next).catch(() => {});

      if (hasExtraPatch) {
        void AudioLabBridge.applySettings(next).catch(() => {});
      }

      if (!isExclusiveRequest || genuinelyApplied) {
        return {
          ...result,
          applied: isExclusiveRequest ? true : result.applied,
          appliedMode: effectiveMode,
        };
      }

      const fallbackReason =
        result.reason ||
        (!result.supported
          ? 'Bit-Perfect USB DAC requires an Android 14+ build with a USB DAC.'
          : 'Could not enable Bit-Perfect USB DAC on this device.');

      return {
        ...result,
        applied: false,
        appliedMode: 'song_rate',
        reason: fallbackReason,
      };
    },
    [refreshAudioDeviceName]
  );

  const setAudioPassMode = useCallback(
    (mode: AudioPassMode) => applyAudioPassMode(mode),
    [applyAudioPassMode]
  );

  const updateAudioLab = useCallback(
    async (patch: Partial<AudioLabSettings>) => {
      if (patch.audioPassMode !== undefined) {
        const { audioPassMode: requestedMode, ...restPatch } = patch;
        await applyAudioPassMode(requestedMode, restPatch);
        return;
      }
      const next: AudioLabSettings = {
        ...audioLabRef.current,
        ...patch,
      };
      audioLabRef.current = next;
      setAudioLabState(next);
      await setAudioLabSettings(next).catch(() => {});

      void AudioLabBridge.applySettings(next).catch(() => {});
    },
    [applyAudioPassMode]
  );

  const openOutputSwitcher = useCallback(async (): Promise<boolean> => {
    const result = await AudioLabBridge.openOutputSwitcher().catch(() => ({
      opened: false,
      supported: false,
      mode: 'preview' as const,
    }));
    await refreshAudioDeviceName();
    return result.opened;
  }, [refreshAudioDeviceName]);

  const openTrackActions = useCallback((track: Track) => {
    setTrackActionTarget(track);
  }, []);

  const closeTrackActions = useCallback(() => {
    setTrackActionTarget(null);
  }, []);

  const value = useMemo<AudioContextValue>(
    () => ({
      currentTrack,
      queue,
      currentIndex,
      isPlaying,
      isBuffering,
      isLoadingStream,
      shuffle,
      repeatMode,
      queueTitle,
      autoLoadMore,
      infiniteQueueLoading,
      activeSponsorSkip,
      currentLyrics,
      isLoadingLyrics,
      currentCanvas,
      activeStreamSource,
      activeStreamCodec,
      activeStreamBitrateKbps,
      playbackSettings,
      audioLab,
      deviceName,
      trackActionTarget,
      playTrack,
      playQueueList,
      playYouTubeQueue,
      playLocalMix,
      playNext,
      addToQueue,
      moveQueueItem,
      removeQueueItem,
      clearQueue,
      startRadio,
      togglePlayPause,
      skipNext,
      skipPrevious,
      seekTo,
      setShuffle,
      cycleRepeatMode,
      toggleLikeCurrent,
      toggleDislikeCurrent,
      undoSponsorSkip,
      loadLyricsForCurrent,
      translateCurrentLyrics,
      explainCurrentLyrics,
      updateLyricsOffset,
      saveCustomLyrics,
      removeCustomLyrics,
      updatePlaybackSettings,
      updateAudioLab,
      setAudioPassMode,
      refreshAudioDeviceName,
      openOutputSwitcher,
      openTrackActions,
      closeTrackActions,
    }),
    [
      currentTrack,
      queue,
      currentIndex,
      isPlaying,
      isBuffering,
      isLoadingStream,
      shuffle,
      repeatMode,
      queueTitle,
      autoLoadMore,
      infiniteQueueLoading,
      activeSponsorSkip,
      currentLyrics,
      isLoadingLyrics,
      currentCanvas,
      activeStreamSource,
      activeStreamCodec,
      activeStreamBitrateKbps,
      playbackSettings,
      audioLab,
      deviceName,
      trackActionTarget,
      playTrack,
      playQueueList,
      playYouTubeQueue,
      playLocalMix,
      playNext,
      addToQueue,
      moveQueueItem,
      removeQueueItem,
      clearQueue,
      startRadio,
      togglePlayPause,
      skipNext,
      skipPrevious,
      seekTo,
      setShuffle,
      cycleRepeatMode,
      toggleLikeCurrent,
      toggleDislikeCurrent,
      undoSponsorSkip,
      loadLyricsForCurrent,
      translateCurrentLyrics,
      explainCurrentLyrics,
      updateLyricsOffset,
      saveCustomLyrics,
      removeCustomLyrics,
      updatePlaybackSettings,
      updateAudioLab,
      setAudioPassMode,
      refreshAudioDeviceName,
      openOutputSwitcher,
      openTrackActions,
      closeTrackActions,
    ]
  );

  return (
    <AudioContext.Provider value={value}>
      <AudioProgressProvider store={progressStore}>
        {children}
      </AudioProgressProvider>
    </AudioContext.Provider>
  );
}

export function useAudio(): AudioContextValue {
  const ctx = useContext(AudioContext);
  if (!ctx) {
    throw new Error('useAudio must be used inside an <AudioProvider>.');
  }
  return ctx;
}
