/**
 * Dedicated background snippet audio engine for Shorty Recap.
 *
 * Uses `expo-audio`'s `createAudioPlayer` (Expo SDK 58) with:
 * - Safe standalone stream URL resolution via Shorty's existing `resolveStreamForTrack`
 *   (zero mutation of `AudioContext` queue or lock-screen state)
 * - In-memory URL cache + `prewarm(tracks)` for upcoming 1–2 slides
 * - Smooth crossfade out (500ms) / fade in (700–1400ms) using a **squared volume
 *   ramp (`t * t`)** for natural perceived loudness
 * - Highlight seek offset (`35%` of duration, or `20%` when duration < 60s)
 * - Guaranteed teardown of all players, listeners, and timers on unmount
 *
 * ### Integration note for `src/app/recap.tsx`
 * To avoid overlapping with the main player without stealing its lock-screen
 * session permanently, `recap.tsx` should:
 * 1. Capture `const wasPlaying = isPlaying` from `useAudio()` on mount.
 * 2. If `wasPlaying`, call `togglePlayPause()` (or pause) once when opening Recap.
 * 3. Call `stopAndRelease()` before leaving Recap (also runs automatically on unmount).
 * 4. On unmount/close, if `wasPlaying`, resume the main player via `togglePlayPause()`.
 */

import {
  createAudioPlayer,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';

import { resolveStreamForTrack } from '@/services/api';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { getCachedAudioUri, getOfflineUri } from '@/services/media';
import { getAudioLabSettings, getPlaybackSettings } from '@/services/storage';
import type { Track } from '@/types/music';

const FADE_OUT_MS = 500;
const DEFAULT_FADE_IN_MS = 950;
const MIN_FADE_IN_MS = 700;
const MAX_FADE_IN_MS = 1400;
const FADE_TICK_MS = 32;
const URL_CACHE_FALLBACK_TTL_MS = 30 * 60 * 1000;
const EXPIRY_SAFETY_MS = 45 * 1000;

interface CachedUrlEntry {
  url: string;
  expiresAt: number;
}

interface ActiveSlot {
  player: AudioPlayer;
  sub: { remove: () => void } | null;
  trackId: string;
  hasSeeked: boolean;
  fadeTimer: ReturnType<typeof setInterval> | null;
}

export interface UseRecapSnippetPlayerResult {
  currentTrack: Track | null;
  isMuted: boolean;
  toggleMute: () => void;
  playSnippet: (track: Track | null, fadeInMs?: number) => void;
  prewarm: (tracks: Track[]) => void;
  stopAndRelease: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function safePause(player: AudioPlayer | null | undefined): void {
  if (!player) return;
  try {
    player.pause();
  } catch {
    // Player may already be released or mid-load.
  }
}

function safeSetVolume(player: AudioPlayer | null | undefined, volume: number): void {
  if (!player) return;
  try {
    player.volume = clamp(volume, 0, 1);
  } catch {
    // Ignore native teardown races.
  }
}

function safeRemove(player: AudioPlayer | null | undefined): void {
  if (!player) return;
  try {
    player.pause();
  } catch {
    // Ignore.
  }
  try {
    player.remove();
  } catch {
    // Ignore native teardown races.
  }
}

function safeRemoveSub(sub: { remove: () => void } | null | undefined): void {
  if (!sub) return;
  try {
    sub.remove();
  } catch {
    // Ignore.
  }
}

function computeHighlightOffsetSec(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 8) return 0;
  const ratio = durationSec < 60 ? 0.2 : 0.35;
  const raw = durationSec * ratio;
  return Math.min(raw, Math.max(0, durationSec - 10));
}

async function resolveSnippetUrl(track: Track): Promise<string | null> {
  if (track.localUri) return track.localUri;

  const [pb, lab] = await Promise.all([
    getPlaybackSettings(),
    getAudioLabSettings(),
  ]);

  const result = await resolveStreamForTrack(track, {
    preferredQuality: pb.streamingQuality,
    preferJioSaavn: pb.preferJioSaavn,
    flacEnabled: false, // Snippets should resolve quickly & use low bandwidth.
    flacProviderOrder: lab.flacProviderOrder,
    monochromeUrl: lab.monochromeUrl,
    addonUrls: lab.addonUrls,
    isPrewarm: true,
    getOfflineUri: async (t) => {
      const [offline, cached] = await Promise.all([
        getOfflineUri(t.id),
        getCachedAudioUri(t.id),
      ]);
      return offline ?? cached;
    },
  });

  return result?.url ?? null;
}

export function useRecapSnippetPlayer(): UseRecapSnippetPlayerResult {
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const currentTrackRef = useRef<Track | null>(null);
  const [isMuted, setIsMuted] = useState(false);

  const isMutedRef = useRef(false);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const currentTrackIdRef = useRef<string | null>(null);

  const activeSlotRef = useRef<ActiveSlot | null>(null);
  const retiringSlotsRef = useRef<Set<ActiveSlot>>(new Set());
  const timersRef = useRef<Set<ReturnType<typeof setInterval>>>(new Set());
  const urlCacheRef = useRef<Map<string, CachedUrlEntry>>(new Map());
  const inFlightRef = useRef<Map<string, Promise<string | null>>>(new Map());

  const clearTimer = useCallback((timer: ReturnType<typeof setInterval>) => {
    clearInterval(timer);
    timersRef.current.delete(timer);
  }, []);

  const disposeSlot = useCallback(
    (slot: ActiveSlot | null | undefined) => {
      if (!slot) return;
      if (slot.fadeTimer) {
        clearTimer(slot.fadeTimer);
        slot.fadeTimer = null;
      }
      safeRemoveSub(slot.sub);
      slot.sub = null;
      safeRemove(slot.player);
      retiringSlotsRef.current.delete(slot);
    },
    [clearTimer]
  );

  const getCachedUrl = useCallback((trackId: string): string | null => {
    const entry = urlCacheRef.current.get(trackId);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt - EXPIRY_SAFETY_MS) {
      urlCacheRef.current.delete(trackId);
      return null;
    }
    return entry.url;
  }, []);

  const resolveAndCacheUrl = useCallback(
    async (track: Track): Promise<string | null> => {
      const cached = getCachedUrl(track.id);
      if (cached) return cached;

      const existing = inFlightRef.current.get(track.id);
      if (existing) return existing;

      const t0 = Date.now();
      const promise = resolveSnippetUrl(track)
        .then((url) => {
          if (url) {
            logPlaybackDebug(
              'RECAP',
              `Snippet resolved "${track.title}"`,
              `${Date.now() - t0}ms`,
              { trackId: track.id, resolveMs: Date.now() - t0, cacheHit: false }
            );
            urlCacheRef.current.set(track.id, {
              url,
              expiresAt: Date.now() + URL_CACHE_FALLBACK_TTL_MS,
            });
          } else {
            logPlaybackDebug('RECAP', `Snippet miss "${track.title}"`, `no URL (${Date.now() - t0}ms)`);
          }
          return url;
        })
        .catch((err) => {
          logPlaybackDebug(
            'RECAP',
            `Snippet resolve error "${track.title}"`,
            err instanceof Error ? err.message : String(err)
          );
          return null;
        })
        .finally(() => {
          inFlightRef.current.delete(track.id);
        });

      inFlightRef.current.set(track.id, promise);
      return promise;
    },
    [getCachedUrl]
  );

  const runVolumeRamp = useCallback(
    (
      player: AudioPlayer,
      fromVol: number,
      toVol: number,
      durationMs: number,
      onComplete?: () => void
    ) => {
      const safeDuration = Math.max(FADE_TICK_MS, durationMs);
      const startedAt = Date.now();
      const timer = setInterval(() => {
        if (!mountedRef.current) {
          clearTimer(timer);
          return;
        }
        const elapsed = Date.now() - startedAt;
        const linearT = clamp(elapsed / safeDuration, 0, 1);
        // Squared curve (t * t) provides natural logarithmic loudness perception.
        const curved = linearT * linearT;
        const vol = fromVol + (toVol - fromVol) * curved;
        safeSetVolume(player, vol);

        if (linearT >= 1) {
          clearTimer(timer);
          onComplete?.();
        }
      }, FADE_TICK_MS);

      timersRef.current.add(timer);
      return timer;
    },
    [clearTimer]
  );

  const fadeOutAndDispose = useCallback(
    (slot: ActiveSlot | null, durationMs: number = FADE_OUT_MS) => {
      if (!slot) return;
      if (slot.fadeTimer) {
        clearTimer(slot.fadeTimer);
        slot.fadeTimer = null;
      }
      retiringSlotsRef.current.add(slot);
      let startVol = 0.85;
      try {
        startVol = clamp(slot.player.volume ?? 0.85, 0, 1);
      } catch {
        startVol = 0.85;
      }
      if (startVol <= 0.01) {
        disposeSlot(slot);
        return;
      }
      slot.fadeTimer = runVolumeRamp(slot.player, startVol, 0, durationMs, () => {
        slot.fadeTimer = null;
        disposeSlot(slot);
      });
    },
    [clearTimer, disposeSlot, runVolumeRamp]
  );

  const stopAndRelease = useCallback(() => {
    requestIdRef.current += 1;
    currentTrackIdRef.current = null;
    currentTrackRef.current = null;
    if (mountedRef.current) {
      setCurrentTrack(null);
    }

    for (const timer of timersRef.current) {
      clearInterval(timer);
    }
    timersRef.current.clear();

    const active = activeSlotRef.current;
    activeSlotRef.current = null;
    disposeSlot(active);

    for (const slot of Array.from(retiringSlotsRef.current)) {
      disposeSlot(slot);
    }
    retiringSlotsRef.current.clear();
  }, [disposeSlot]);

  const prewarm = useCallback(
    (tracks: Track[]) => {
      const unique = tracks.slice(0, 3);
      for (const track of unique) {
        if (!track?.id || getCachedUrl(track.id)) continue;
        void resolveAndCacheUrl(track);
      }
    },
    [getCachedUrl, resolveAndCacheUrl]
  );

  const playSnippet = useCallback(
    (track: Track | null, fadeInMs: number = DEFAULT_FADE_IN_MS) => {
      if (!track) {
        const previous = activeSlotRef.current;
        activeSlotRef.current = null;
        currentTrackIdRef.current = null;
        currentTrackRef.current = null;
        if (mountedRef.current) setCurrentTrack(null);
        fadeOutAndDispose(previous, FADE_OUT_MS);
        return;
      }

      if (isMutedRef.current) {
        currentTrackIdRef.current = track.id;
        currentTrackRef.current = track;
        if (mountedRef.current) setCurrentTrack(track);
        return;
      }

      // Skip if the exact same track is already active/playing.
      if (currentTrackIdRef.current === track.id && activeSlotRef.current) {
        return;
      }

      const reqId = ++requestIdRef.current;
      const previous = activeSlotRef.current;
      activeSlotRef.current = null;
      currentTrackIdRef.current = track.id;
      currentTrackRef.current = track;
      if (mountedRef.current) setCurrentTrack(track);

      // Crossfade out the previous player immediately (500ms).
      fadeOutAndDispose(previous, FADE_OUT_MS);

      const clampedFadeIn = clamp(fadeInMs, MIN_FADE_IN_MS, MAX_FADE_IN_MS);

      void resolveAndCacheUrl(track).then((url) => {
        if (!url || !mountedRef.current || reqId !== requestIdRef.current || isMutedRef.current) {
          return;
        }

        let player: AudioPlayer | null = null;
        try {
          // keepAudioSessionActive: false so Recap never permanently hijacks lock screen.
          player = createAudioPlayer(url, {
            updateInterval: 250,
            keepAudioSessionActive: false,
          });
          player.loop = true;
          player.volume = 0;
        } catch (err) {
          logPlaybackDebug(
            'RECAP',
            `Snippet player error "${track.title}"`,
            err instanceof Error ? err.message : String(err)
          );
          safeRemove(player);
          return;
        }

        const slot: ActiveSlot = {
          player,
          sub: null,
          trackId: track.id,
          hasSeeked: false,
          fadeTimer: null,
        };
        activeSlotRef.current = slot;

        let startedFade = false;
        const startFadeIn = () => {
          if (startedFade || !mountedRef.current || reqId !== requestIdRef.current) return;
          startedFade = true;
          if (slot.fadeTimer) {
            clearTimer(slot.fadeTimer);
          }
          slot.fadeTimer = runVolumeRamp(slot.player, 0, 1, clampedFadeIn, () => {
            slot.fadeTimer = null;
          });
        };

        try {
          slot.sub = player.addListener('playbackStatusUpdate', (status: AudioStatus) => {
            if (!mountedRef.current || reqId !== requestIdRef.current) return;
            if (!status.isLoaded) return;

            if (!slot.hasSeeked) {
              slot.hasSeeked = true;
              const effectiveDuration =
                status.duration > 0 ? status.duration : track.durationSec;
              const targetSec = computeHighlightOffsetSec(effectiveDuration);
              if (targetSec > 0.5) {
                logPlaybackDebug(
                  'RECAP',
                  `Snippet seek "${track.title}"`,
                  `to ${targetSec.toFixed(1)}s / ${effectiveDuration.toFixed(1)}s`
                );
                slot.player
                  .seekTo(targetSec)
                  .catch(() => {})
                  .finally(() => {
                    if (mountedRef.current && reqId === requestIdRef.current && !isMutedRef.current) {
                      try {
                        slot.player.play();
                      } catch {
                        // Ignore.
                      }
                      startFadeIn();
                    }
                  });
                return;
              }
            }

            if (!startedFade && !isMutedRef.current) {
              try {
                slot.player.play();
              } catch {
                // Ignore.
              }
              startFadeIn();
            }
          });
        } catch {
          // Listener registration failed; still try playing safely.
          try {
            player.play();
          } catch {
            disposeSlot(slot);
            return;
          }
          startFadeIn();
        }
      });
    },
    [clearTimer, disposeSlot, fadeOutAndDispose, resolveAndCacheUrl, runVolumeRamp]
  );

  const toggleMute = useCallback(() => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);

    const active = activeSlotRef.current;
    if (!active) return;

    if (nextMuted) {
      fadeOutAndDispose(active, 240);
      activeSlotRef.current = null;
      return;
    }

    // Unmuting while on a slide: restart snippet softly.
    const track = currentTrackRef.current;
    if (track) {
      currentTrackIdRef.current = null;
      playSnippet(track, DEFAULT_FADE_IN_MS);
    }
  }, [fadeOutAndDispose, playSnippet]);

  // Guaranteed unmount cleanup.
  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    const retiring = retiringSlotsRef.current;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;

      for (const timer of timers) {
        clearInterval(timer);
      }
      timers.clear();

      const active = activeSlotRef.current;
      activeSlotRef.current = null;
      if (active) {
        safeRemoveSub(active.sub);
        safePause(active.player);
        safeRemove(active.player);
      }

      for (const slot of Array.from(retiring)) {
        safeRemoveSub(slot.sub);
        safePause(slot.player);
        safeRemove(slot.player);
      }
      retiring.clear();
    };
  }, []);

  return {
    currentTrack,
    isMuted,
    toggleMute,
    playSnippet,
    prewarm,
    stopAndRelease,
  };
}
