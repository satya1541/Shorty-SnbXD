/**
 * Story Director Host for Shorty's YumaPlayer-style Recap experience.
 *
 * Features:
 * - Dynamic slide queue (`getActiveRecapSlides`) skipping empty-data slides
 * - Auto-advancing top progress bars (fade out after ~1.5s, reappear on slide change)
 * - Instagram-Stories gestures: tap left 30% / right 70%, rubber-band horizontal swipe,
 *   long-press (220ms) to pause, swipe down to dismiss
 * - Safe background snippet playback via `useRecapSnippetPlayer` (pauses main
 *   `AudioContext` on mount if playing, resumes on unmount/close unless user starts a track)
 * - Floating Now Playing pill + Mute toggle + Close button + compact Period switcher
 * - Respects `appearance.reduceMotion` and safe-area insets
 */

import { router, useFocusEffect } from 'expo-router';
import {
  Disc3,
  Headphones,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  buildRecapPaletteFromUrl,
  FALLBACK_RECAP_PALETTE,
  getCachedRecapPalette,
  type RecapPalette,
} from '@/components/recap/recapPalette';
import {
  RecapDotGrid,
  RecapMeshBackdrop,
  shareRecapCardSvg,
} from '@/components/recap/RecapPrimitives';
import {
  buildRecapShareData,
  getActiveRecapSlides,
  RecapSlideView,
} from '@/components/recap/RecapSlides';
import { useRecapSnippetPlayer } from '@/components/recap/useRecapSnippetPlayer';
import { YumaArcLoader, YumaGlassCard, YumaPressable } from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { songDao } from '@/db';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { ArtistRef, RecapStats, Track } from '@/types/music';

type PeriodDays = 30 | 90 | 365 | 0;

const PERIOD_OPTIONS: { days: PeriodDays; label: string }[] = [
  { days: 30, label: '30d' },
  { days: 90, label: '90d' },
  { days: 365, label: '1y' },
  { days: 0, label: 'All Time' },
];

export default function RecapScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const { isTablet } = useTabletLayout();
  const cardWidth = isTablet ? Math.min(windowWidth, 480) : windowWidth;
  const tabletFrameStyle = isTablet
    ? { maxWidth: 480, width: '100%' as const, alignSelf: 'center' as const }
    : null;
  const insets = useSafeAreaInsets();
  const { haptics, appearance } = useTheme();
  const { activeAccount } = useAuth();
  const { isPlaying, togglePlayPause, playTrack } = useAudio();
  const snippetPlayer = useRecapSnippetPlayer();
  const reduceMotion = appearance.reduceMotion;

  const [periodDays, setPeriodDays] = useState<PeriodDays>(30);
  const [stats, setStats] = useState<RecapStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [palette, setPalette] = useState<RecapPalette>(FALLBACK_RECAP_PALETTE);
  const [isPaused, setIsPaused] = useState(false);
  const [deckPaused, setDeckPaused] = useState(false);
  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [sharing, setSharing] = useState(false);
  const effectivelyPaused = isPaused || deckPaused || !isScreenFocused || !isAppActive;

  // Refs for safe AudioContext pause/resume across mount & unmount
  const isPlayingRef = useRef(isPlaying);
  const togglePlayPauseRef = useRef(togglePlayPause);
  const wasPlayingOnMountRef = useRef(false);
  const didPlayNewTrackRef = useRef(false);
  const snippetRef = useRef(snippetPlayer);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    togglePlayPauseRef.current = togglePlayPause;
    snippetRef.current = snippetPlayer;
  }, [isPlaying, snippetPlayer, togglePlayPause]);

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      return () => {
        setIsScreenFocused(false);
        snippetRef.current.stopAndRelease();
      };
    }, [])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const active = nextState === 'active';
      setIsAppActive(active);
      if (!active) {
        snippetRef.current.stopAndRelease();
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Pause main audio on mount if playing; release snippet & resume on unmount
  useEffect(() => {
    const wasPlaying = isPlayingRef.current;
    logPlaybackDebug('RECAP', 'Opened Recap screen', `wasMainPlaying=${wasPlaying}`);
    if (wasPlaying) {
      wasPlayingOnMountRef.current = true;
      void togglePlayPauseRef.current().catch(() => {});
    }

    return () => {
      const willResume = wasPlayingOnMountRef.current && !didPlayNewTrackRef.current;
      logPlaybackDebug(
        'RECAP',
        'Closed Recap screen',
        `resumeMain=${willResume} playedNew=${didPlayNewTrackRef.current}`
      );
      snippetRef.current.stopAndRelease();
      if (willResume) {
        void togglePlayPauseRef.current().catch(() => {});
      }
    };
  }, []);

  // Load recap stats whenever period changes
  useEffect(() => {
    let active = true;
    const t0 = Date.now();
    songDao
      .getRecapStats(periodDays)
      .then((data) => {
        if (!active) return;
        logPlaybackDebug(
          'RECAP',
          `Stats loaded (${periodDays}d)`,
          `${Date.now() - t0}ms plays=${data.totalPlays} tracks=${data.uniqueTracks} artists=${data.uniqueArtists}`,
          {
            periodDays,
            loadMs: Date.now() - t0,
            totalPlays: data.totalPlays,
            uniqueTracks: data.uniqueTracks,
            uniqueArtists: data.uniqueArtists,
          }
        );
        setStats(data);
        setActiveIndex(0);
      })
      .catch((err) => {
        if (!active) return;
        logPlaybackDebug(
          'RECAP',
          `Stats load failed (${periodDays}d)`,
          err instanceof Error ? err.message : String(err)
        );
        setStats(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [periodDays]);

  const slides = useMemo(() => (stats ? getActiveRecapSlides(stats) : []), [stats]);
  const safeIndex = slides.length > 0 ? Math.min(activeIndex, slides.length - 1) : 0;
  const activeSlide = slides[safeIndex] ?? null;

  // Animation SharedValues
  const enter = useSharedValue(1);
  const exit = useSharedValue(0);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const progressAnim = useSharedValue(0);
  const barsOpacity = useSharedValue(1);

  const selectPaletteFromUrl = useCallback((url: string | null | undefined) => {
    if (!url) {
      void Promise.resolve().then(() => setPalette(FALLBACK_RECAP_PALETTE));
      return undefined;
    }
    const cached = getCachedRecapPalette(url);
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setPalette(cached);
    });
    void buildRecapPaletteFromUrl(url)
      .then((next) => {
        if (!cancelled) setPalette(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Drive slide transition, palette extraction, snippet sync & prewarm on slide change
  useEffect(() => {
    if (!activeSlide) return;

    logPlaybackDebug(
      'RECAP',
      `Slide ${safeIndex + 1}/${slides.length}: ${activeSlide.id}`,
      activeSlide.previewTrack ? `snippet="${activeSlide.previewTrack.title}"` : 'no snippet'
    );

    const cleanupPalette = selectPaletteFromUrl(activeSlide.paletteUrl);

    if (reduceMotion) {
      enter.value = 1;
      exit.value = 0;
    } else {
      enter.value = 0;
      exit.value = 0;
      enter.value = withTiming(1, { duration: 480 });
    }

    // Sync background snippet + prewarm next 1–2 slides
    snippetRef.current.playSnippet(activeSlide.previewTrack);
    const toPrewarm: Track[] = [];
    for (let offset = 1; offset <= 2; offset += 1) {
      const nextSlide = slides[safeIndex + offset];
      if (nextSlide?.previewTrack) toPrewarm.push(nextSlide.previewTrack);
    }
    if (toPrewarm.length > 0) {
      snippetRef.current.prewarm(toPrewarm);
    }

    return () => {
      cleanupPalette?.();
    };
  }, [activeSlide, enter, exit, reduceMotion, safeIndex, selectPaletteFromUrl, slides]);

  // Reappear progress bars briefly on slide change / pause, then fade gently after ~1.5s
  const activeSlideId = activeSlide?.id ?? null;
  useEffect(() => {
    if (!activeSlideId) return;
    barsOpacity.set(withTiming(1, { duration: 160 }));
    if (isPaused || deckPaused || activeSlideId === 'summary') return;

    const fadeTimer = setTimeout(() => {
      barsOpacity.set(withTiming(0.28, { duration: 420 }));
    }, 1500);

    return () => {
      clearTimeout(fadeTimer);
    };
  }, [activeSlideId, barsOpacity, deckPaused, isPaused]);

  // Auto-advance timer (pauses on long-press, album deck drag, or summary slide)
  const remainingRef = useRef(0);
  const lastTickRef = useRef(0);

  useEffect(() => {
    if (!activeSlide || activeSlide.durationMs <= 0) {
      progressAnim.value = activeSlide?.id === 'summary' ? 1 : 0;
      return;
    }
    remainingRef.current = activeSlide.durationMs;
    progressAnim.value = 0;
  }, [activeSlide, progressAnim, safeIndex]);

  useEffect(() => {
    if (!activeSlide || activeSlide.durationMs <= 0 || effectivelyPaused) {
      if (effectivelyPaused) {
        barsOpacity.set(withTiming(1, { duration: 160 }));
      }
      return;
    }

    const total = activeSlide.durationMs;
    lastTickRef.current = Date.now();

    const interval = setInterval(() => {
      const now = Date.now();
      const delta = now - lastTickRef.current;
      lastTickRef.current = now;
      remainingRef.current = Math.max(0, remainingRef.current - delta);
      const ratio = 1 - remainingRef.current / total;
      progressAnim.value = Math.min(1, Math.max(0, ratio));

      if (remainingRef.current <= 0) {
        clearInterval(interval);
        if (safeIndex < slides.length - 1) {
          setActiveIndex((idx) => Math.min(slides.length - 1, idx + 1));
        }
      }
    }, 60);

    return () => clearInterval(interval);
  }, [activeSlide, barsOpacity, effectivelyPaused, progressAnim, safeIndex, slides.length]);

  const handleClose = useCallback(() => {
    haptics.click();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [haptics]);

  const goNext = useCallback(() => {
    if (slides.length === 0) return;
    if (safeIndex < slides.length - 1) {
      haptics.segmentTick();
      setActiveIndex(safeIndex + 1);
    } else {
      handleClose();
    }
  }, [handleClose, haptics, safeIndex, slides.length]);

  const goPrev = useCallback(() => {
    if (safeIndex > 0) {
      haptics.segmentTick();
      setActiveIndex(safeIndex - 1);
    }
  }, [haptics, safeIndex]);

  const handlePlayFullTrack = useCallback(
    async (track: Track) => {
      haptics.click();
      didPlayNewTrackRef.current = true;
      snippetRef.current.stopAndRelease();
      await playTrack(track);
      handleClose();
    },
    [handleClose, haptics, playTrack]
  );

  const handleOpenArtist = useCallback(
    (artist: ArtistRef) => {
      haptics.click();
      if (!artist.id) return;
      router.push({
        pathname: '/artist/[id]',
        params: { id: artist.id, name: artist.name },
      });
    },
    [haptics]
  );

  const handleShareText = useCallback(async () => {
    if (!stats) return;
    haptics.click();
    const topTracksText = stats.topTracks
      .slice(0, 5)
      .map((item, idx) => `${idx + 1}. ${item.track.title} — ${item.track.artist}`)
      .join('\n');
    const topGenreText = stats.topGenres.slice(0, 3).map((g) => g.genre).join(', ');
    const message = [
      `My Shorty Recap (${stats.periodLabel})`,
      `${stats.totalListeningMinutes.toLocaleString()} mins • ${stats.totalPlays.toLocaleString()} plays • ${stats.uniqueArtists} artists`,
      topGenreText ? `Top Genres: ${topGenreText}` : '',
      topTracksText ? `\nTop Tracks:\n${topTracksText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await Share.share({ title: `Shorty Recap (${stats.periodLabel})`, message });
    } catch {
      // Dismissed
    }
  }, [haptics, stats]);

  const handleShareCard = useCallback(async () => {
    if (!stats || sharing) return;
    setSharing(true);
    haptics.medium();
    try {
      const shareData = buildRecapShareData(stats, palette);
      await shareRecapCardSvg(shareData);
    } finally {
      setSharing(false);
    }
  }, [haptics, palette, sharing, stats]);

  // Gestures: Tap (30% prev / 70% next), Horizontal Swipe, Long Press (220ms pause), Swipe Down (dismiss)
  const tapGesture = useMemo(
    () =>
      Gesture.Tap().onEnd((e) => {
        if (deckPaused) return;
        if (e.x < cardWidth * 0.3) {
          runOnJS(goPrev)();
        } else {
          runOnJS(goNext)();
        }
      }),
    [cardWidth, deckPaused, goNext, goPrev]
  );

  const longPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .minDuration(220)
        .onStart(() => {
          runOnJS(setIsPaused)(true);
        })
        .onFinalize(() => {
          runOnJS(setIsPaused)(false);
        }),
    []
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-20, 20])
        .activeOffsetY([-10, 20])
        .onUpdate((e) => {
          if (deckPaused) return;
          if (Math.abs(e.translationX) > Math.abs(e.translationY)) {
            dragX.set(e.translationX * 0.42);
            dragY.set(0);
          } else if (e.translationY > 0) {
            dragY.set(e.translationY);
            dragX.set(0);
          }
        })
        .onEnd((e) => {
          if (deckPaused) {
            dragX.set(withSpring(0));
            dragY.set(withSpring(0));
            return;
          }
          if (e.translationY > 110 || e.velocityY > 900) {
            dragY.set(withTiming(420, { duration: 180 }));
            runOnJS(handleClose)();
            return;
          }
          if (e.translationX < -cardWidth * 0.22 || e.velocityX < -600) {
            dragX.set(withSpring(0));
            runOnJS(goNext)();
            return;
          }
          if (e.translationX > cardWidth * 0.22 || e.velocityX > 600) {
            dragX.set(withSpring(0));
            runOnJS(goPrev)();
            return;
          }
          dragX.set(withSpring(0));
          dragY.set(withSpring(0));
        }),
    [cardWidth, deckPaused, dragX, dragY, goNext, goPrev, handleClose]
  );

  const composedGesture = useMemo(
    () => Gesture.Race(panGesture, Gesture.Exclusive(longPressGesture, tapGesture)),
    [longPressGesture, panGesture, tapGesture]
  );

  const rootSwipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  const barsFadeStyle = useAnimatedStyle(() => ({
    opacity: barsOpacity.value,
  }));

  const activeProgressWidth = useAnimatedStyle(() => ({
    width: `${Math.round(progressAnim.value * 100)}%`,
  }));

  const nowPlayingTrack = snippetPlayer.currentTrack ?? activeSlide?.previewTrack ?? null;

  return (
    <Animated.View style={[styles.root, rootSwipeStyle]}>
      <RecapMeshBackdrop
        palette={palette}
        reduceMotion={reduceMotion}
      />
      <RecapDotGrid color="#FFFFFF" opacity={0.07} spacing={24} />

      <GestureDetector gesture={composedGesture}>
        <View style={[styles.stage, tabletFrameStyle]}>
          {loading ? (
            <View style={styles.centerState}>
              <YumaArcLoader size="lg" color={palette.accent} />
              <Text style={styles.centerStateText}>Crafting your Recap…</Text>
            </View>
          ) : !stats || stats.totalPlays === 0 || !activeSlide ? (
            <View style={styles.emptyWrap}>
              <YumaGlassCard
                borderRadius={Radius.segmentOuter}
                backgroundColor="rgba(18,18,24,0.82)"
                style={styles.emptyCard}
              >
                <Headphones size={42} color={palette.accent} />
                <Text style={styles.emptyTitle}>Not enough plays yet</Text>
                <Text style={styles.emptyDesc}>
                  Listen to a few tracks on Shorty and your animated Recap story will appear here.
                </Text>
                <YumaPressable
                  onPress={handleClose}
                  style={[styles.emptyBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={styles.emptyBtnText}>Start Listening</Text>
                </YumaPressable>
              </YumaGlassCard>
            </View>
          ) : (
            <RecapSlideView
              key={`${periodDays}_${activeSlide.id}`}
              slideId={activeSlide.id}
              stats={stats}
              palette={palette}
              enter={enter}
              exit={exit}
              dragX={dragX}
              reduceMotion={reduceMotion}
              userName={activeAccount?.name ?? null}
              userAvatarUrl={activeAccount?.avatarUrl ?? null}
              sharing={sharing}
              onPlayTrack={(t) => void handlePlayFullTrack(t)}
              onOpenArtist={handleOpenArtist}
              onPreviewTrack={(t) => snippetPlayer.playSnippet(t)}
              onSelectPalette={(url) => {
                void selectPaletteFromUrl(url);
              }}
              onSetAutoAdvancePaused={setDeckPaused}
              onShareCard={() => void handleShareCard()}
              onShareText={() => void handleShareText()}
              onClose={handleClose}
            />
          )}
        </View>
      </GestureDetector>

      {/* Top Overlay Chrome */}
      <View
        pointerEvents="box-none"
        style={[
          styles.topChrome,
          tabletFrameStyle,
          isTablet && styles.topChromeTablet,
          { paddingTop: Math.max(insets.top, 10) + 6 },
        ]}
      >
        {/* Story Progress Bars */}
        {slides.length > 0 && !loading ? (
          <Animated.View style={[styles.progressRow, barsFadeStyle]}>
            {slides.map((s, idx) => {
              const isPast = idx < safeIndex;
              const isCurrent = idx === safeIndex;
              return (
                <View key={s.id} style={styles.progressTrack}>
                  {isPast ? (
                    <View style={[styles.progressFill, { width: '100%' }]} />
                  ) : isCurrent ? (
                    <Animated.View style={[styles.progressFill, activeProgressWidth]} />
                  ) : null}
                </View>
              );
            })}
          </Animated.View>
        ) : null}

        {/* Floating Controls Row: Now Playing Pill + Mute + Close */}
        <View style={styles.controlsRow}>
          <View style={styles.nowPlayingPill}>
            <Disc3 size={14} color={palette.accent} />
            <Text numberOfLines={1} style={styles.nowPlayingText}>
              {nowPlayingTrack ? nowPlayingTrack.title : stats?.periodLabel ?? 'Recap'}
            </Text>
          </View>

          <View style={styles.rightControls}>
            <YumaPressable
              onPress={() => {
                haptics.light();
                snippetPlayer.toggleMute();
              }}
              style={styles.iconCircle}
              accessibilityRole="button"
              accessibilityLabel={snippetPlayer.isMuted ? 'Unmute preview' : 'Mute preview'}
            >
              {snippetPlayer.isMuted ? (
                <VolumeX size={17} color="#FFFFFF" />
              ) : (
                <Volume2 size={17} color="#FFFFFF" />
              )}
            </YumaPressable>

            <YumaPressable
              onPress={handleClose}
              style={styles.iconCircle}
              accessibilityRole="button"
              accessibilityLabel="Close Recap"
            >
              <X size={18} color="#FFFFFF" />
            </YumaPressable>
          </View>
        </View>

        {/* Compact Period Switcher Chips */}
        <View style={styles.periodRow}>
          {PERIOD_OPTIONS.map((opt) => {
            const selected = periodDays === opt.days;
            return (
              <YumaPressable
                key={opt.label}
                onPress={() => {
                  haptics.selection();
                  if (opt.days !== periodDays) {
                    setLoading(true);
                    setPeriodDays(opt.days);
                  }
                }}
                style={[
                  styles.periodChip,
                  {
                    backgroundColor: selected
                      ? hexToRgba(palette.accent, 0.28)
                      : 'rgba(255,255,255,0.08)',
                    borderColor: selected
                      ? palette.accent
                      : 'rgba(255,255,255,0.14)',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.periodChipText,
                    { color: selected ? '#FFFFFF' : 'rgba(255,255,255,0.72)' },
                  ]}
                >
                  {opt.label}
                </Text>
              </YumaPressable>
            );
          })}
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0A0A0E',
  },
  stage: {
    flex: 1,
  },
  topChrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.md,
    gap: 10,
  },
  topChromeTablet: {
    left: undefined,
    right: undefined,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 4,
  },
  progressTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  nowPlayingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    maxWidth: '66%',
    paddingHorizontal: 12,
    height: 34,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(0,0,0,0.42)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  nowPlayingText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
    color: '#FFFFFF',
  },
  rightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.42)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  periodChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: Radius.pill,
    borderWidth: 0.75,
  },
  periodChipText: {
    fontFamily: FontFamily.bold,
    fontSize: 11.5,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  centerStateText: {
    fontFamily: FontFamily.medium,
    fontSize: 14,
    color: 'rgba(255,255,255,0.72)',
  },
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
  },
  emptyCard: {
    padding: Spacing.xl,
    alignItems: 'center',
    gap: Spacing.md,
  },
  emptyTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 22,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  emptyDesc: {
    fontFamily: FontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: 'rgba(255,255,255,0.72)',
    textAlign: 'center',
  },
  emptyBtn: {
    paddingHorizontal: Spacing.xl,
    height: 48,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.xs,
  },
  emptyBtnText: {
    fontFamily: FontFamily.extrabold,
    fontSize: 14,
    color: '#0D0D10',
  },
});
