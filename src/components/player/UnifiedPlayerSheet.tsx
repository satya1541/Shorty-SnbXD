import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, usePathname, useSegments } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  ChevronDown,
  ChevronRight,
  FastForward,
  Heart,
  ListMusic,
  MessageSquareQuote,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react-native';
import React, {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  AppState,
  BackHandler,
  Dimensions,
  FlatList,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import {
  GestureDetector,
  useExclusiveGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  FadeInDown,
  interpolate,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import {
  LikeBurstOverlay,
  useBackdropRecession,
  useLikeBurst,
  YumaArcLoader,
  YumaPressable,
  YumaRollingText,
} from '@/components/yds';
import { useAudio, useAudioProgress } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Motion, Radius, Spacing } from '@/theme/tokens';
import type { ArtistRef, Track } from '@/types/music';

import {
  ArtistPickerSheet,
  isNavigableArtistId,
  parseTrackArtists,
} from './ArtistPickerSheet';
import { LyricStoryCardModal } from './LyricStoryCardModal';
import { PlayerQueueSheet } from './PlayerQueueSheet';
import { clampNumber, formatTime, getSponsorCategoryLabel } from './utils';
import { YumaKaraokeView } from './YumaKaraokeView';
import { YumaSkiaAmbientLayer } from './YumaSkiaAmbientLayer';
import { YumaSkiaStardustBar } from './YumaSkiaStardustBar';

interface SimpleViewToken {
  item: unknown;
  index?: number | null;
  isViewable: boolean;
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const MINI_HEIGHT = 64;
const MINI_ART_SIZE = 40;
const MINI_ART_RING_SIZE = 48;
const MINI_RING_STROKE = 2.5;
const MINI_RING_RADIUS = (MINI_ART_RING_SIZE - MINI_RING_STROKE) / 2;
const MINI_RING_CIRCUMFERENCE = 2 * Math.PI * MINI_RING_RADIUS;

type OverlayTab = 'none' | 'lyrics' | 'queue';

interface CarouselEntry {
  track: Track;
  key: string;
}

// ---------------------------------------------------------------------------
// Optional muted looping Canvas video layer (expo-video)
// ---------------------------------------------------------------------------

function CanvasVideoLayer({
  url,
  dimOpacity = 0.1,
  active = true,
  keepVisibleWhenPaused = false,
  onFirstFrame,
  onVideoError,
}: {
  url: string;
  dimOpacity?: number;
  active?: boolean;
  keepVisibleWhenPaused?: boolean;
  onFirstFrame?: (url: string) => void;
  onVideoError?: (url: string) => void;
}) {
  const [isAppActive, setIsAppActive] = useState<boolean>(
    () => (AppState.currentState ?? 'active') === 'active'
  );
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const fadeSV = useSharedValue(0);
  const reportedReadyRef = useRef<string | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    reportedReadyRef.current = null;
  }, [url]);

  const isFrameReady = readyUrl === url;
  const shouldPlay = active && isAppActive;
  const shouldShowVideo = isFrameReady && isAppActive && (keepVisibleWhenPaused || shouldPlay);
  useEffect(() => {
    fadeSV.value = withTiming(shouldShowVideo ? 1 : 0, {
      duration: shouldShowVideo ? 420 : 380,
    });
  }, [fadeSV, shouldShowVideo]);

  const shouldPlayRef = useRef<boolean>(shouldPlay);
  useEffect(() => {
    shouldPlayRef.current = shouldPlay;
  }, [shouldPlay]);

  const videoSource = useMemo(
    () => ({
      uri: url,
      useCaching: true,
    }),
    [url]
  );

  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
    try {
      p.bufferOptions = {
        preferredForwardBufferDuration: 10,
        minBufferForPlayback: 0.5,
        prioritizeTimeOverSizeThreshold: false,
        maxBufferBytes: 12 * 1024 * 1024,
      };
    } catch {
      // Ignore if unsupported by the active runtime.
    }
    if (shouldPlayRef.current) {
      p.play();
    }
  });

  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') {
        onVideoError?.(url);
      }
    });
    return () => {
      sub.remove();
    };
  }, [onVideoError, player, url]);

  useEffect(() => {
    try {
      if (shouldPlay) {
        player.play();
      } else {
        player.pause();
      }
    } catch {
      // Ignore if player is already released during unmount.
    }
  }, [player, shouldPlay]);

  const handleFirstFrame = useCallback(() => {
    if (reportedReadyRef.current === url) return;
    reportedReadyRef.current = url;
    setReadyUrl(url);
    onFirstFrame?.(url);
  }, [onFirstFrame, url]);

  const canvasFadeStyle = useAnimatedStyle(() => ({
    opacity: fadeSV.value,
  }));

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, canvasFadeStyle]}>
      <VideoView
        player={player}
        nativeControls={false}
        contentFit="cover"
        surfaceType="textureView"
        onFirstFrameRender={handleFirstFrame}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: `rgba(8, 8, 12, ${dimOpacity})` },
        ]}
      />
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// Ambient blurred artwork backdrop (exact match to yumi player reference.mp4 01:53–02:30)
// Replaces sharp unblurred circle Views with real full-bleed blurred album art + smooth scrim.
// ---------------------------------------------------------------------------

const AmbientBackdrop = React.memo(function AmbientBackdrop({
  isPlaying = false,
  artworkUrl,
  canvasUrl,
  isLyricsOpen = false,
  isExpanded = false,
  onCanvasReady,
  onCanvasError,
}: {
  isPlaying?: boolean;
  artworkUrl?: string | null;
  canvasUrl: string | null;
  isLyricsOpen?: boolean;
  isExpanded?: boolean;
  onCanvasReady?: (url: string) => void;
  onCanvasError?: (url: string) => void;
}) {
  const { palette, appearance } = useTheme();
  // Reuse the same 1200px URL already cached by the foreground carousel so
  // skipping tracks renders the background artwork instantaneously (0 extra fetch).
  const blurArt = artworkUrl ? upscaleThumbnailUrl(artworkUrl, 1200) ?? artworkUrl : null;
  // Keep the exact same CanvasVideoLayer mounted across Player <-> Lyrics switches
  // so there is zero duplicate video request, zero remount, and instant continuity.
  const showCanvas = Boolean(
    canvasUrl &&
    appearance.canvasEnabled &&
    !appearance.reduceMotion &&
    Platform.OS !== 'web' &&
    isExpanded
  );

  return (
    <View
      pointerEvents="none"
      renderToHardwareTextureAndroid={isExpanded && !showCanvas}
      style={StyleSheet.absoluteFill}
    >
      <LinearGradient
        colors={[
          palette.gradientStops[0],
          palette.gradientStops[1],
          palette.gradientStops[2],
        ]}
        locations={[0, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />

      {blurArt ? (
        <Image
          source={{ uri: blurArt }}
          cachePolicy="memory-disk"
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          blurRadius={
            Platform.OS === 'android'
              ? isLyricsOpen
                ? 11
                : 7
              : isLyricsOpen
                ? 24
                : 16
          }
          transition={0}
        />
      ) : null}

      <YumaSkiaAmbientLayer
        artworkUrl={blurArt}
        isExpanded={isExpanded}
        isPlaying={isPlaying && !showCanvas}
        reduceMotion={appearance.reduceMotion}
        opacity={isLyricsOpen ? 0.44 : 0.34}
      />

      {showCanvas && canvasUrl ? (
        <CanvasVideoLayer
          url={canvasUrl}
          dimOpacity={
            isLyricsOpen
              ? palette.isDark
                ? 0.52
                : 0.46
              : palette.isDark
                ? 0.1
                : 0.06
          }
          active={isPlaying && isExpanded}
          keepVisibleWhenPaused={isLyricsOpen}
          onFirstFrame={onCanvasReady}
          onVideoError={onCanvasError}
        />
      ) : null}

      {/* Balanced scrim: vivid Canvas on Player, deeper dim behind Lyrics for crisp readability. */}
      <LinearGradient
        colors={
          showCanvas
            ? isLyricsOpen
              ? [
                hexToRgba('#08080A', 0.44),
                hexToRgba('#08080A', 0.36),
                hexToRgba('#08080A', 0.54),
                hexToRgba('#08080A', 0.86),
              ]
              : [
                hexToRgba('#08080A', 0.24),
                hexToRgba('#08080A', 0.0),
                hexToRgba('#08080A', 0.46),
                hexToRgba('#08080A', 0.88),
              ]
            : [
              hexToRgba('#0A0A0C', isLyricsOpen ? 0.34 : 0.22),
              hexToRgba('#0A0A0C', isLyricsOpen ? 0.28 : 0.16),
              hexToRgba('#08080A', isLyricsOpen ? 0.56 : 0.56),
            ]
        }
        locations={showCanvas ? [0, 0.36, 0.66, 1] : [0, 0.5, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

// ---------------------------------------------------------------------------
// Mini-Player circular progress ring wrapping the spinning thumbnail
// ---------------------------------------------------------------------------

function MiniArtProgressRing({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}) {
  const { palette } = useTheme();
  const { progressRatio } = useAudioProgress();
  const ratioSV = useSharedValue(safeUnitRatio(progressRatio));

  useEffect(() => {
    if (!active) {
      cancelAnimation(ratioSV);
      return;
    }
    const safeRatio = safeUnitRatio(progressRatio);
    ratioSV.value = withTiming(safeRatio, {
      duration: 240,
      easing: Easing.linear,
    });
  }, [active, progressRatio, ratioSV]);

  const ringProps = useAnimatedProps(() => ({
    strokeDashoffset: MINI_RING_CIRCUMFERENCE * (1 - ratioSV.value),
  }));

  return (
    <View style={styles.miniArtRingWrap}>
      <Svg
        width={MINI_ART_RING_SIZE}
        height={MINI_ART_RING_SIZE}
        style={styles.miniRingSvg}
      >
        <Circle
          cx={MINI_ART_RING_SIZE / 2}
          cy={MINI_ART_RING_SIZE / 2}
          r={MINI_RING_RADIUS}
          stroke={hexToRgba(palette.onSurface, 0.16)}
          strokeWidth={MINI_RING_STROKE}
          fill="none"
        />
        <AnimatedCircle
          cx={MINI_ART_RING_SIZE / 2}
          cy={MINI_ART_RING_SIZE / 2}
          r={MINI_RING_RADIUS}
          stroke={palette.primary}
          strokeWidth={MINI_RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={`${MINI_RING_CIRCUMFERENCE} ${MINI_RING_CIRCUMFERENCE}`}
          animatedProps={ringProps}
          transform={`rotate(-90 ${MINI_ART_RING_SIZE / 2} ${MINI_ART_RING_SIZE / 2})`}
          fill="none"
        />
      </Svg>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Mini-Player Play/Pause button (clean circle — progress ring lives on art)
// ---------------------------------------------------------------------------

function MiniProgressPlayButton({
  isPlaying,
  isBusy,
  onPress,
}: {
  isPlaying: boolean;
  isBusy: boolean;
  onPress: () => void;
}) {
  const { palette } = useTheme();

  return (
    <YumaPressable
      onPress={onPress}
      style={styles.miniPlayWrap}
      accessibilityRole="button"
      accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
    >
      <View
        style={[
          styles.miniPlayCore,
          { backgroundColor: hexToRgba(palette.primary, 0.18) },
        ]}
      >
        {isBusy ? (
          <YumaArcLoader size="sm" color={palette.primary} />
        ) : isPlaying ? (
          <Pause size={16} color={palette.onSurface} fill={palette.onSurface} />
        ) : (
          <Play
            size={16}
            color={palette.onSurface}
            fill={palette.onSurface}
            style={{ marginLeft: 2 }}
          />
        )}
      </View>
    </YumaPressable>
  );
}

// ---------------------------------------------------------------------------
// YumaPlayer Stardust Progress Bar (exact match to screenshot — no thumb ball)
// ---------------------------------------------------------------------------

interface StardustSpec {
  rx: number; // 0..1 relative along filled bar
  ry: number; // 0..1 vertically
  size: number;
  alpha: number;
  phase: number;
}

const STARDUST_SPECS: StardustSpec[] = Array.from({ length: 14 }, (_, i) => {
  const s1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
  const s2 = Math.sin((i + 1) * 78.233) * 43758.5453;
  const r1 = s1 - Math.floor(s1);
  const r2 = s2 - Math.floor(s2);
  return {
    rx: 0.04 + r1 * 0.92,
    ry: 0.15 + r2 * 0.7,
    size: 1.8 + (i % 3) * 0.9,
    alpha: 0.45 + (i % 4) * 0.14,
    phase: i * 0.7,
  };
});

function StardustDot({
  spec,
  clock,
  color,
}: {
  spec: StardustSpec;
  clock: SharedValue<number>;
  color: string;
}) {
  const style = useAnimatedStyle(() => {
    const twinkle = 0.55 + 0.45 * Math.sin(clock.value * Math.PI * 2 + spec.phase);
    return {
      opacity: spec.alpha * twinkle,
      transform: [{ scale: 0.78 + twinkle * 0.35 }],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: `${Math.round(spec.rx * 100)}%`,
          top: spec.ry * 7 - spec.size / 2,
          width: spec.size,
          height: spec.size,
          borderRadius: spec.size / 2,
          backgroundColor: color,
        },
        style,
      ]}
    />
  );
}

function safeUnitRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function PlayerScrubberSection({
  isExpanded,
  trackId,
  trackDurationSec,
}: {
  isExpanded: boolean;
  trackId: string;
  trackDurationSec: number;
}) {
  const { palette, appearance, haptics } = useTheme();
  const { isPlaying, seekTo } = useAudio();
  const { positionSec, durationSec } = useAudioProgress();

  const [dragSec, setDragSec] = useState<number | null>(null);
  const [pendingSeekSec, setPendingSeekSec] = useState<number | null>(null);
  const [barWidth, setBarWidth] = useState(0);

  const trackRef = useRef<ComponentRef<typeof View>>(null);
  const trackMetricsRef = useRef<{ x: number; width: number }>({ x: 0, width: 0 });
  const isDraggingRef = useRef(false);
  const lastDragSecRef = useRef(0);
  const pendingSeekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTrackIdRef = useRef(trackId);

  const effectiveDuration =
    Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : Number.isFinite(trackDurationSec) && trackDurationSec > 0
        ? trackDurationSec
        : 0;
  const safeDuration = Math.max(1, effectiveDuration);
  const safePosition = Number.isFinite(positionSec) ? Math.max(0, positionSec) : 0;

  const shownSec =
    dragSec !== null
      ? dragSec
      : pendingSeekSec !== null
        ? pendingSeekSec
        : safePosition;
  const ratio = effectiveDuration > 0 ? safeUnitRatio(shownSec / safeDuration) : 0;

  const barWidthSV = useSharedValue(0);
  const durationSV = useSharedValue(safeDuration);
  const effectiveDurationSV = useSharedValue(effectiveDuration);
  const ratioSV = useSharedValue(ratio);
  const clockSV = useSharedValue(0);

  const clearPendingSeek = useCallback(() => {
    if (pendingSeekTimerRef.current) {
      clearTimeout(pendingSeekTimerRef.current);
      pendingSeekTimerRef.current = null;
    }
    setPendingSeekSec(null);
  }, []);

  useEffect(() => () => {
    if (pendingSeekTimerRef.current) {
      clearTimeout(pendingSeekTimerRef.current);
      pendingSeekTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    durationSV.value = safeDuration;
    effectiveDurationSV.value = effectiveDuration;
  }, [durationSV, effectiveDuration, effectiveDurationSV, safeDuration]);

  // Reset scrubbing/pending seek immediately when track changes so progress never sticks.
  useEffect(() => {
    if (lastTrackIdRef.current !== trackId) {
      lastTrackIdRef.current = trackId;
      isDraggingRef.current = false;
      setDragSec(null);
      clearPendingSeek();
      cancelAnimation(ratioSV);
      ratioSV.value = 0;
    }
  }, [clearPendingSeek, ratioSV, trackId]);

  // Clear pending seek once native player catches up to the requested position.
  useEffect(() => {
    if (pendingSeekSec === null) return;
    if (Math.abs(safePosition - pendingSeekSec) < 1.25) {
      clearPendingSeek();
    }
  }, [clearPendingSeek, pendingSeekSec, safePosition]);

  // Keep playhead in sync with live audio progress; skip animated updates while collapsed.
  const wasExpandedRef = useRef(isExpanded);
  useEffect(() => {
    const justExpanded = isExpanded && !wasExpandedRef.current;
    wasExpandedRef.current = isExpanded;
    if (!isExpanded) {
      cancelAnimation(ratioSV);
      ratioSV.value = ratio;
      return;
    }
    if (isDraggingRef.current || dragSec !== null) {
      cancelAnimation(ratioSV);
      ratioSV.value = ratio;
      return;
    }
    if (justExpanded || appearance.reduceMotion || ratio < ratioSV.value - 0.15) {
      cancelAnimation(ratioSV);
      ratioSV.value = ratio;
      return;
    }
    ratioSV.value = withTiming(ratio, { duration: 220, easing: Easing.linear });
  }, [appearance.reduceMotion, dragSec, isExpanded, ratio, ratioSV]);

  // Old StardustDot fallback was replaced by `YumaSkiaStardustBar`, which runs its
  // own 4-guard UI-thread clock. Cancel any leftover `clockSV` animation.
  useEffect(() => {
    cancelAnimation(clockSV);
  }, [clockSV]);

  const measureTrack = useCallback(() => {
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (Number.isFinite(width) && width > 0) {
        trackMetricsRef.current = { x: Number.isFinite(x) ? x : 0, width };
        barWidthSV.value = width;
        setBarWidth((prev) => (Math.abs(prev - width) > 0.5 ? width : prev));
      }
    });
  }, [barWidthSV]);

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (Number.isFinite(w) && w > 0) {
        trackMetricsRef.current = { ...trackMetricsRef.current, width: w };
        setBarWidth((prev) => (Math.abs(prev - w) > 0.5 ? w : prev));
        barWidthSV.value = w;
        measureTrack();
      }
    },
    [barWidthSV, measureTrack]
  );

  useEffect(() => {
    if (!isExpanded) return undefined;
    measureTrack();
    const id1 = setTimeout(measureTrack, 80);
    const id2 = setTimeout(measureTrack, 280);
    return () => {
      clearTimeout(id1);
      clearTimeout(id2);
    };
  }, [isExpanded, measureTrack, trackId]);

  const seekToRef = useRef(seekTo);
  seekToRef.current = seekTo;
  const hapticsRef = useRef(haptics);
  hapticsRef.current = haptics;
  const effectiveDurationRef = useRef(effectiveDuration);
  effectiveDurationRef.current = effectiveDuration;

  const computeFractionFromPageX = useCallback((pageX: number, fallbackLocationX: number) => {
    const { x, width } = trackMetricsRef.current;
    if (width > 0 && Number.isFinite(pageX) && x >= 0) {
      return safeUnitRatio((pageX - x) / width);
    }
    const fallbackW = barWidthSV.value;
    if (fallbackW > 0 && Number.isFinite(fallbackLocationX)) {
      return safeUnitRatio(fallbackLocationX / fallbackW);
    }
    return 0;
  }, [barWidthSV]);

  const commitSeek = useCallback(
    (targetSec: number) => {
      isDraggingRef.current = false;
      setDragSec(null);
      if (effectiveDurationRef.current <= 0) return;
      const clamped = clampNumber(targetSec, 0, effectiveDurationRef.current);
      setPendingSeekSec(clamped);
      if (pendingSeekTimerRef.current) clearTimeout(pendingSeekTimerRef.current);
      pendingSeekTimerRef.current = setTimeout(() => {
        pendingSeekTimerRef.current = null;
        setPendingSeekSec(null);
      }, 950);
      hapticsRef.current.segmentTick();
      seekToRef.current(clamped);
    },
    []
  );

  // Self-contained PanResponder (no RNGH vs parent PanResponder conflict on Android):
  // claims touches immediately, blocks parent stagePanResponder from stealing scrubs,
  // and ALWAYS clears drag state on release AND terminate so progress can never freeze.
  const scrubPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (evt) => {
          measureTrack();
          isDraggingRef.current = true;
          clearPendingSeek();
          const frac = computeFractionFromPageX(
            evt.nativeEvent.pageX,
            evt.nativeEvent.locationX
          );
          const sec = frac * Math.max(0, effectiveDurationRef.current);
          lastDragSecRef.current = sec;
          cancelAnimation(ratioSV);
          ratioSV.value = frac;
          setDragSec(sec);
        },
        onPanResponderMove: (evt) => {
          if (!isDraggingRef.current) return;
          const frac = computeFractionFromPageX(
            evt.nativeEvent.pageX,
            evt.nativeEvent.locationX
          );
          const sec = frac * Math.max(0, effectiveDurationRef.current);
          lastDragSecRef.current = sec;
          ratioSV.value = frac;
          setDragSec(sec);
        },
        onPanResponderRelease: (evt) => {
          const frac = computeFractionFromPageX(
            evt.nativeEvent.pageX,
            evt.nativeEvent.locationX
          );
          const sec = frac * Math.max(0, effectiveDurationRef.current);
          ratioSV.value = frac;
          commitSeek(sec);
        },
        onPanResponderTerminate: () => {
          if (!isDraggingRef.current) return;
          isDraggingRef.current = false;
          setDragSec(null);
        },
      }),
    [clearPendingSeek, commitSeek, computeFractionFromPageX, measureTrack, ratioSV]
  );

  // Pure GPU transform reveal (zero Fabric/Yoga percentage-width layout freezes)
  // while keeping stardust dots crisp & circular and the glow tip pinned to the playhead.
  const fillStyle = useAnimatedStyle(() => {
    const w = barWidthSV.value;
    const clamped = Math.max(0, Math.min(1, ratioSV.value));
    if (w <= 0) {
      return { opacity: 0, transform: [{ translateX: 0 }] };
    }
    return {
      opacity: clamped > 0.002 ? 1 : 0,
      transform: [{ translateX: -(1 - clamped) * w }],
    };
  });

  const sparkColor = palette.isDark ? '#FFFFFF' : palette.primary;

  return (
    <View style={styles.scrubberWrap}>
      <View
        ref={trackRef}
        style={styles.customScrubber}
        onLayout={handleLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Playback position"
        accessibilityValue={{
          min: 0,
          max: Math.round(effectiveDuration),
          now: Math.round(shownSec),
        }}
        {...scrubPanResponder.panHandlers}
      >
        <View pointerEvents="none" style={{ width: '100%', height: 28, justifyContent: 'center' }}>
          <YumaSkiaStardustBar
            width={barWidth}
            containerHeight={28}
            ratioSV={ratioSV}
            isInteracting={dragSec !== null}
            isPlaying={isPlaying}
            isExpanded={isExpanded}
            reduceMotion={appearance.reduceMotion}
            accentColor={palette.primary}
            inactiveColor={hexToRgba(palette.onSurface, 0.2)}
          />
        </View>
      </View>

      <View style={styles.timersRow}>
        <YumaRollingText
          text={formatTime(shownSec)}
          style={[styles.timerText, { color: hexToRgba(palette.onSurface, 0.72) }]}
        />
        <Text
          style={[
            styles.timerText,
            styles.tabular,
            { color: hexToRgba(palette.onSurface, 0.72) },
          ]}
        >
          {formatTime(effectiveDuration)}
        </Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Single-Line Inline Lyrics Strip (sits right ABOVE Song Title, matching YumaPlayer)
// ---------------------------------------------------------------------------

const InlineSweepWord = React.memo(function InlineSweepWord({
  word,
  clockMs,
  dimColor,
  litColor,
  reduceMotion,
  trailingGap,
}: {
  word: { text: string; startMs: number; endMs: number };
  clockMs: SharedValue<number>;
  dimColor: string;
  litColor: string;
  reduceMotion: boolean;
  trailingGap: boolean;
}) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const wordWidthSV = useSharedValue(0);

  const startMs = word.startMs;
  const endMs = Math.max(word.startMs + 60, word.endMs);
  const durMs = Math.max(60, endMs - startMs);

  const handleLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number } } }) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0 && Math.abs(w - wordWidthSV.value) > 0.5) {
        wordWidthSV.value = w;
        setMeasuredWidth(w);
      }
    },
    [wordWidthSV]
  );

  const sweepClipStyle = useAnimatedStyle(() => {
    const t = clockMs.value;
    const raw = (t - startMs) / durMs;
    const progress = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
    const w = wordWidthSV.value;
    return {
      width: w > 0 ? w * progress : progress >= 1 ? undefined : 0,
      opacity: progress <= 0 ? 0 : 1,
    };
  });

  const liftStyle = useAnimatedStyle(() => {
    if (reduceMotion) return {};
    const t = clockMs.value;
    if (t < startMs || t > endMs + 220) {
      return { transform: [{ translateY: 0 }] };
    }
    const p = Math.min(1, Math.max(0, (t - startMs) / durMs));
    const crest = t <= endMs ? Math.sin(p * Math.PI) : Math.max(0, 1 - (t - endMs) / 220);
    return { transform: [{ translateY: -1.5 * crest }] };
  });

  return (
    <Animated.View
      style={[
        styles.inlineWordBox,
        trailingGap ? styles.inlineWordGap : null,
        liftStyle,
      ]}
    >
      <Text
        onLayout={handleLayout}
        numberOfLines={1}
        style={[styles.inlineLyricSingle, { color: dimColor }]}
      >
        {word.text}
      </Text>
      {measuredWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.inlineWordOverlay, sweepClipStyle]}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.inlineLyricSingle,
              { color: litColor, width: measuredWidth + 2 },
            ]}
          >
            {word.text}
          </Text>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
});

const INLINE_MIN_INTRO_MS = 1500;
const INLINE_MIN_WAIT_GAP_MS = 5000;
const INLINE_WAIT_WAVE_PERIOD_MS = 1800;

const InlineWaitingDot = React.memo(function InlineWaitingDot({
  index,
  startMs,
  endMs,
  clockMs,
  color,
  reduceMotion,
}: {
  index: number;
  startMs: number;
  endMs: number;
  clockMs: SharedValue<number>;
  color: string;
  reduceMotion: boolean;
}) {
  const durMs = Math.max(800, endMs - startMs);

  const dotStyle = useAnimatedStyle(() => {
    const t = clockMs.value;
    const elapsed = Math.max(0, t - startMs);
    const p = Math.min(1, elapsed / durMs);
    const fill = Math.min(1, Math.max(0, p * 3 - index));

    if (reduceMotion) {
      return {
        opacity: 0.3 + 0.7 * fill,
        transform: [{ translateY: 0 }, { scale: 0.9 + 0.1 * fill }],
      };
    }

    const phase = (2 * Math.PI * elapsed) / INLINE_WAIT_WAVE_PERIOD_MS + index * 1.0;
    const wave = Math.sin(phase);
    const collapseLead = 260;
    const remaining = endMs - t;
    const collapse = remaining < collapseLead && remaining >= 0 ? remaining / collapseLead : 1;
    const floatDy = wave * 2.0;
    const scale = (0.94 + 0.14 * wave * (0.4 + 0.6 * fill)) * Math.max(0.01, collapse);
    const opacity = (0.3 + 0.7 * fill) * Math.max(0, collapse);

    return {
      opacity,
      transform: [{ translateY: floatDy }, { scale }],
    };
  });

  return (
    <Animated.View
      style={[
        styles.inlineWaitDot,
        { backgroundColor: color },
        dotStyle,
      ]}
    />
  );
});

function InlineLyricsStrip({
  onPress,
  active,
}: {
  onPress: () => void;
  active: boolean;
}) {
  const { palette, appearance } = useTheme();
  const { currentLyrics, isPlaying } = useAudio();
  const { positionSec } = useAudioProgress();
  const clockMs = useSharedValue(positionSec * 1000);

  const offsetMs = currentLyrics?.offsetMs ?? appearance.lyricsOffsetMs ?? 0;

  useEffect(() => {
    const targetMs = positionSec * 1000 + offsetMs;
    if (!active || !isPlaying || appearance.reduceMotion) {
      cancelAnimation(clockMs);
      clockMs.value = targetMs;
      return;
    }
    if (Math.abs(clockMs.value - targetMs) > 650) {
      clockMs.value = targetMs;
    }
    clockMs.value = withTiming(targetMs + 250, {
      duration: 250,
      easing: Easing.linear,
    });
  }, [active, appearance.reduceMotion, clockMs, isPlaying, offsetMs, positionSec]);

  const activeEntry = useMemo(() => {
    const lines = currentLyrics?.lines ?? [];
    if (lines.length === 0) return null;
    if (!currentLyrics?.synced) {
      const first = lines.find((l) => l.text.trim().length > 0);
      return first
        ? { kind: 'line' as const, key: `plain:${first.text}`, text: first.text.trim(), words: null }
        : null;
    }
    const ms = positionSec * 1000 + offsetMs;

    // Intro waiting dots before the first sung lyric line begins.
    const firstLine = lines[0];
    if (firstLine && firstLine.timeMs >= INLINE_MIN_INTRO_MS && ms < firstLine.timeMs) {
      return {
        kind: 'waiting' as const,
        key: `wait:intro:${firstLine.timeMs}`,
        startMs: 0,
        endMs: firstLine.timeMs,
      };
    }

    let idx = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (ms >= lines[i].timeMs) idx = i;
      else break;
    }
    const line = lines[idx];
    const next = lines[idx + 1];
    const text = line?.text?.trim() ?? '';

    // Explicit blank/instrumental marker line.
    if (!text && next && next.timeMs > line.timeMs) {
      return {
        kind: 'waiting' as const,
        key: `wait:empty:${line.timeMs}`,
        startMs: line.timeMs,
        endMs: next.timeMs,
      };
    }

    const words =
      currentLyrics.wordSynced && Array.isArray(line?.words) && line.words.length > 0
        ? line.words.filter((w) => w.text.trim().length > 0)
        : null;

    // Instrumental interlude gap (>= 5s) after a line finishes and before the next begins.
    if (next && line) {
      const lastWordEndMs =
        words && words.length > 0 ? words[words.length - 1].endMs : 0;
      const lineEndMs = Math.max(lastWordEndMs, line.endMs ?? 0);
      if (
        lineEndMs > line.timeMs &&
        next.timeMs - lineEndMs >= INLINE_MIN_WAIT_GAP_MS &&
        ms >= lineEndMs + 250 &&
        ms < next.timeMs
      ) {
        return {
          kind: 'waiting' as const,
          key: `wait:gap:${lineEndMs}:${next.timeMs}`,
          startMs: lineEndMs,
          endMs: next.timeMs,
        };
      }
    }

    if (!text) return null;
    return {
      kind: 'line' as const,
      key: `${line.timeMs}:${text}`,
      text,
      words: words && words.length > 0 ? words : null,
    };
  }, [currentLyrics, offsetMs, positionSec]);

  if (!activeEntry) return null;

  const dimColor = hexToRgba(palette.onSurface, 0.36);

  return (
    <YumaPressable
      onPress={onPress}
      style={styles.inlineLyricsRow}
      accessibilityRole="button"
      accessibilityLabel="Open full lyrics"
    >
      <View style={styles.inlineLyricClip}>
        {activeEntry.kind === 'waiting' ? (
          <Animated.View
            key={activeEntry.key}
            entering={
              appearance.reduceMotion
                ? undefined
                : FadeInDown.duration(200).easing(Easing.out(Easing.cubic))
            }
            style={styles.inlineWaitRow}
          >
            {[0, 1, 2].map((idx) => (
              <InlineWaitingDot
                key={idx}
                index={idx}
                startMs={activeEntry.startMs}
                endMs={activeEntry.endMs}
                clockMs={clockMs}
                color={palette.onSurface}
                reduceMotion={appearance.reduceMotion}
              />
            ))}
          </Animated.View>
        ) : activeEntry.words ? (
          <Animated.View
            key={activeEntry.key}
            entering={
              appearance.reduceMotion
                ? undefined
                : FadeInDown.duration(220).easing(Easing.out(Easing.cubic))
            }
            style={styles.inlineWordRow}
          >
            {activeEntry.words.map((word, idx) => (
              <InlineSweepWord
                key={`${idx}:${word.startMs}:${word.text}`}
                word={word}
                clockMs={clockMs}
                dimColor={dimColor}
                litColor={palette.onSurface}
                reduceMotion={appearance.reduceMotion}
                trailingGap={idx < activeEntry.words!.length - 1}
              />
            ))}
          </Animated.View>
        ) : (
          <Animated.Text
            key={activeEntry.key}
            entering={
              appearance.reduceMotion
                ? undefined
                : FadeInDown.duration(220).easing(Easing.out(Easing.cubic))
            }
            numberOfLines={1}
            style={[styles.inlineLyricSingle, { color: palette.onSurface }]}
          >
            {activeEntry.text}
          </Animated.Text>
        )}
      </View>
      <ChevronRight
        size={18}
        color={hexToRgba(palette.onSurface, 0.65)}
        style={{ flexShrink: 0 }}
      />
    </YumaPressable>
  );
}

// ---------------------------------------------------------------------------
// Seamless Looping Marquee Song Title (matches YumaPlayer basicMarquee)
// ---------------------------------------------------------------------------

const MARQUEE_GAP = 48;
const MARQUEE_SPEED_PX_PER_SEC = 38;
const MARQUEE_INITIAL_DELAY_MS = 1400;

function SongTitleText({ text, color }: { text: string; color: string }) {
  const { appearance } = useTheme();
  const [boxWidth, setBoxWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const shiftX = useSharedValue(0);

  const shouldScroll = textWidth > boxWidth + 4 && boxWidth > 0 && !appearance.reduceMotion;

  useEffect(() => {
    cancelAnimation(shiftX);
    shiftX.value = 0;
    if (!shouldScroll) return;

    const distance = textWidth + MARQUEE_GAP;
    const duration = Math.max(3000, Math.round((distance / MARQUEE_SPEED_PX_PER_SEC) * 1000));

    shiftX.value = withRepeat(
      withSequence(
        withDelay(MARQUEE_INITIAL_DELAY_MS, withTiming(0, { duration: 0 })),
        withTiming(-distance, { duration, easing: Easing.linear }),
        withTiming(0, { duration: 0 })
      ),
      -1,
      false
    );

    return () => cancelAnimation(shiftX);
  }, [shouldScroll, shiftX, text, textWidth]);

  const trackStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shiftX.value }],
  }));

  return (
    <View
      style={styles.marqueeBox}
      onLayout={(e) => setBoxWidth(e.nativeEvent.layout.width)}
    >
      {/* Hidden unconstrained copy to measure the true single-line text width */}
      <ScrollView
        horizontal
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        pointerEvents="none"
        style={styles.marqueeMeasureHost}
      >
        <Text
          numberOfLines={1}
          onLayout={(e) => {
            const measured = Math.ceil(e.nativeEvent.layout.width);
            if (measured > 0 && Math.abs(measured - textWidth) > 1) {
              setTextWidth(measured);
            }
          }}
          style={[styles.songTitle, { color: 'transparent' }]}
        >
          {text}
        </Text>
      </ScrollView>

      {shouldScroll ? (
        <Animated.View style={[styles.marqueeTrack, trackStyle]}>
          <Text
            numberOfLines={1}
            style={[styles.songTitle, { color, width: textWidth }]}
          >
            {text}
          </Text>
          <View style={{ width: MARQUEE_GAP }} />
          <Text
            numberOfLines={1}
            style={[styles.songTitle, { color, width: textWidth }]}
          >
            {text}
          </Text>
        </Animated.View>
      ) : (
        <Text numberOfLines={1} style={[styles.songTitle, { color }]}>
          {text}
        </Text>
      )}
    </View>
  );
}

interface ArtworkSlideProps {
  item: Track;
  windowWidth: number;
  artworkSize: number;
  surfaceColor: string;
  placeholderColor: string;
  artBreathStyle: ReturnType<typeof useAnimatedStyle>;
  showLikeBurst: boolean;
  likeBurstTriggerKey: number;
  onSingleTap: () => void;
  onDoubleTap: () => void;
}

const ArtworkSlide = React.memo(function ArtworkSlide({
  item,
  windowWidth,
  artworkSize,
  surfaceColor,
  placeholderColor,
  artBreathStyle,
  showLikeBurst,
  likeBurstTriggerKey,
  onSingleTap,
  onDoubleTap,
}: ArtworkSlideProps) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    setImageFailed(false);
  }, [item.id, item.thumbnailUrl]);

  const artTap = useTapGesture({
    numberOfTaps: 1,
    onActivate: () => {
      'worklet';
      scheduleOnRN(onSingleTap);
    },
  });

  const artDoubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      'worklet';
      scheduleOnRN(onDoubleTap);
    },
  });

  const artComposedTap = useExclusiveGestures(artDoubleTap, artTap);

  return (
    <View style={[styles.artSlide, { width: windowWidth }]}>
      <GestureDetector gesture={artComposedTap}>
        <Animated.View
          style={[
            styles.artFrame,
            {
              width: artworkSize,
              height: artworkSize,
              borderRadius: Radius.sheetList,
              backgroundColor: surfaceColor,
            },
            artBreathStyle,
          ]}
        >
          {item.thumbnailUrl && !imageFailed ? (
            <Image
              source={{ uri: upscaleThumbnailUrl(item.thumbnailUrl, 1200) ?? item.thumbnailUrl }}
              recyclingKey={item.id}
              cachePolicy="memory-disk"
              style={styles.artImage}
              contentFit="cover"
              transition={Platform.OS === 'android' ? 0 : 220}
              onError={() => setImageFailed(true)}
            />
          ) : (
            <View style={styles.artPlaceholder}>
              <Music2 size={64} color={placeholderColor} />
            </View>
          )}
          {showLikeBurst ? (
            <LikeBurstOverlay triggerKey={likeBurstTriggerKey} />
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

// ---------------------------------------------------------------------------
// Play/Pause Animated Buffering Arc Ring (video 02:43, 03:02, 03:05)
// ---------------------------------------------------------------------------

function BufferingArcRing({ color }: { color: string }) {
  const rot = useSharedValue(0);
  useEffect(() => {
    rot.value = withRepeat(
      withTiming(360, { duration: 880, easing: Easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(rot);
  }, [rot]);

  const style = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rot.value}deg` }],
  }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, style]}>
      <Svg width={68} height={68}>
        <Circle
          cx={34}
          cy={34}
          r={29}
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray="68 120"
          fill="none"
        />
      </Svg>
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// UnifiedPlayerSheet
// ---------------------------------------------------------------------------

/**
 * Signature YumaPlayer YDS 2.2 Unified Mini-Player + Full Player Overlay.
 * Driven by a single Reanimated shared value (`progress: 0 -> 1`) wired to
 * `useBackdropRecession()` so the underlying shell smoothly scales to `0.92`
 * with `28dp` corner radius and dark scrim.
 */
export function UnifiedPlayerSheet() {
  const { palette, appearance, isDark, haptics } = useTheme();
  const segments = useSegments();
  const pathname = usePathname();
  const isOnTabs = segments[0] === '(tabs)' || (segments.length as number) === 0;
  const hideMiniOnRoute = segments[0] === 'login';
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { isTablet, isLargeTablet, isTwoPane, isLandscape } = useTabletLayout();
  const { progress, setOpen } = useBackdropRecession();

  const miniSideInset = isTablet
    ? Math.max(Spacing.md, (windowWidth - (isLargeTablet ? 560 : 500)) / 2)
    : Spacing.md;
  const isSplitNowPlaying = isTablet && isTwoPane && isLandscape;
  const isSplitLyrics = isTablet && isTwoPane;
  const tabletStageMaxWidth = isSplitNowPlaying
    ? isLargeTablet
      ? 1120
      : 960
    : isTablet
      ? isLargeTablet
        ? 580
        : 540
      : undefined;
  const tabletStageWidth =
    isTablet && tabletStageMaxWidth !== undefined
      ? Math.min(windowWidth, tabletStageMaxWidth)
      : windowWidth;
  const carouselSlideWidth = isSplitNowPlaying
    ? Math.max(280, Math.floor((tabletStageWidth - Spacing.xl * 2) * 0.48))
    : tabletStageWidth;
  const splitLyricsMaxWidth = isLargeTablet ? 1120 : 960;
  const splitLyricsWidth = Math.min(windowWidth, splitLyricsMaxWidth);
  const lyricsArtSize = clampNumber(
    Math.min(splitLyricsWidth * 0.34, windowHeight * 0.42),
    200,
    340
  );

  const {
    currentTrack,
    queue,
    currentIndex,
    isPlaying,
    isBuffering,
    isLoadingStream,
    shuffle,
    repeatMode,
    queueTitle,
    activeSponsorSkip,
    currentCanvas,
    activeStreamSource,
    activeStreamCodec,
    activeStreamBitrateKbps,
    playQueueList,
    clearQueue,
    togglePlayPause,
    skipNext,
    skipPrevious,
    setShuffle,
    cycleRepeatMode,
    toggleLikeCurrent,
    undoSponsorSkip,
    openTrackActions,
  } = useAudio();

  const [isExpanded, setIsExpanded] = useState(false);
  const [overlayTab, setOverlayTab] = useState<OverlayTab>('none');
  const [cinemaMode, setCinemaMode] = useState(false);
  const [shareCardOpen, setShareCardOpen] = useState(false);
  const [artistPickerOpen, setArtistPickerOpen] = useState(false);

  const likeBurst = useLikeBurst();
  const carouselRef = useRef<FlatList<CarouselEntry>>(null);
  const isUserDraggingCarouselRef = useRef(false);
  const carouselDragResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const queueTitleRef = useRef(queueTitle);
  queueTitleRef.current = queueTitle;
  const currentTrackIdRef = useRef(currentTrack?.id ?? null);
  currentTrackIdRef.current = currentTrack?.id ?? null;
  const isDismissingRef = useRef(false);
  const miniStartXRef = useRef(0);
  const miniStartProgressRef = useRef(0);
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expandRafRef = useRef<number | null>(null);
  const prevQueueLenRef = useRef(queue.length);
  const prevCarouselIndexRef = useRef(currentIndex);
  const prevCarouselExpandedRef = useRef(isExpanded);
  const dragStartProgressSV = useSharedValue(0);
  const miniSwipeX = useSharedValue(0);
  const spinDeg = useSharedValue(0);
  const artScale = useSharedValue(1);
  const sponsorOpacity = useSharedValue(0);
  const cinemaProgress = useSharedValue(0);
  // Smooth YumaPlayer 02:44–02:53 interactive Queue drawer progress (0 = Player, 1 = Queue open)
  const queueProgress = useSharedValue(0);
  const queueDragStartRef = useRef(0);
  const [queueMounted, setQueueMounted] = useState(false);

  // Track the full physical screen height (including Android edge-to-edge system bars).
  // `useWindowDimensions().height` can exclude the nav bar on Android, which caused the
  // collapsed full-screen player to stop short of the screen bottom and peek below the nav bar.
  const [physicalScreenHeight, setPhysicalScreenHeight] = useState(
    () => Math.max(windowHeight, Dimensions.get('screen').height)
  );
  useEffect(() => {
    setPhysicalScreenHeight(Math.max(windowHeight, Dimensions.get('screen').height));
    const sub = Dimensions.addEventListener(
      'change',
      ({ screen, window }: { screen: { height: number }; window: { height: number } }) => {
        setPhysicalScreenHeight(Math.max(screen.height, window.height));
      }
    );
    return () => sub.remove();
  }, [windowHeight]);

  const offscreenY = Math.max(640, physicalScreenHeight) + Math.max(insets.bottom, 24) + 120;
  const heightSV = useSharedValue(offscreenY);
  useEffect(() => {
    heightSV.value = offscreenY;
  }, [heightSV, offscreenY]);

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimerRef.current) {
      clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (expandRafRef.current !== null) {
      cancelAnimationFrame(expandRafRef.current);
      expandRafRef.current = null;
    }
  }, []);

  useEffect(() => clearCollapseTimer, [clearCollapseTimer]);

  // Artwork spin for Mini-Player
  useEffect(() => {
    if (!isPlaying || appearance.reduceMotion || isExpanded) {
      cancelAnimation(spinDeg);
      return;
    }
    spinDeg.value = withRepeat(
      withTiming(360, { duration: 14000, easing: Easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(spinDeg);
  }, [appearance.reduceMotion, isExpanded, isPlaying, spinDeg]);

  // Subtle breathing scale on Full Player album art
  useEffect(() => {
    if (appearance.reduceMotion) {
      artScale.value = 1;
      return;
    }
    artScale.value = withSpring(isPlaying ? 1 : 0.93, Motion.morphSpring);
  }, [appearance.reduceMotion, artScale, isPlaying]);

  // SponsorBlock skip pill visibility
  useEffect(() => {
    sponsorOpacity.value = withTiming(activeSponsorSkip ? 1 : 0, { duration: 220 });
  }, [activeSponsorSkip, sponsorOpacity]);

  // Cinema clean mode chrome fade
  useEffect(() => {
    cinemaProgress.value = withTiming(cinemaMode ? 1 : 0, { duration: 260 });
  }, [cinemaMode, cinemaProgress]);

  useEffect(() => {
    return () => {
      if (carouselDragResetTimerRef.current) {
        clearTimeout(carouselDragResetTimerRef.current);
        carouselDragResetTimerRef.current = null;
      }
    };
  }, []);

  const syncCarouselOffset = useCallback(
    (index: number, width: number, animated: boolean) => {
      if (isUserDraggingCarouselRef.current) return;
      if (!carouselRef.current || index < 0 || width <= 0) return;
      try {
        carouselRef.current.scrollToOffset({
          offset: index * width,
          animated,
        });
      } catch {
        // Ignore if FlatList not measured yet
      }
    },
    []
  );

  // Keep carousel synced when track index / queue / width changes externally.
  // - Never animate when expanding from collapsed -> expanded (eliminates competing scroll during sheet spring).
  // - Snap (animated: false) when queue length changes, when collapsed, or when jumping > 1 track.
  // - Programmatic scrollToOffset MUST NOT trigger playQueueList (guarded by isUserDraggingCarouselRef).
  useEffect(() => {
    const queueLenChanged = prevQueueLenRef.current !== queue.length;
    const expandedChanged = prevCarouselExpandedRef.current !== isExpanded;
    const indexDelta = Math.abs(currentIndex - prevCarouselIndexRef.current);
    prevQueueLenRef.current = queue.length;
    prevCarouselIndexRef.current = currentIndex;
    prevCarouselExpandedRef.current = isExpanded;

    if (currentIndex < 0 || currentIndex >= queue.length) return;
    if (expandedChanged && isExpanded && indexDelta === 0 && !queueLenChanged) {
      return;
    }

    // Snap immediately on external track/queue changes so the previous cover never lingers
    // under the new song title during Next/Previous button presses (swipe drag animation is untouched).
    syncCarouselOffset(currentIndex, carouselSlideWidth, false);
  }, [carouselSlideWidth, currentIndex, currentTrack?.id, isExpanded, queue.length, syncCarouselOffset]);

  const handleCarouselLayout = useCallback(() => {
    const idx = currentIndexRef.current;
    const len = queueRef.current.length;
    if (idx >= 0 && idx < len) {
      syncCarouselOffset(idx, carouselSlideWidthRef.current, false);
    }
  }, [syncCarouselOffset]);

  const handleCarouselContentSizeChange = useCallback(() => {
    const idx = currentIndexRef.current;
    const len = queueRef.current.length;
    if (idx >= 0 && idx < len) {
      syncCarouselOffset(idx, carouselSlideWidthRef.current, false);
    }
  }, [syncCarouselOffset]);

  const finalizeCollapseState = useCallback(() => {
    clearCollapseTimer();
    setOverlayTab('none');
    setQueueMounted(false);
    queueProgress.value = 0;
    setCinemaMode(false);
    setIsExpanded(false);
    setOpen(false, { skipAnimation: true });
  }, [clearCollapseTimer, queueProgress, setOpen]);

  const openQueueDrawer = useCallback(() => {
    haptics.click();
    setQueueMounted(true);
    setOverlayTab('queue');
    queueProgress.value = appearance.reduceMotion
      ? 1
      : withSpring(1, { damping: 28, stiffness: 260, mass: 0.9 });
  }, [appearance.reduceMotion, haptics, queueProgress]);

  const closeQueueDrawer = useCallback(() => {
    haptics.click();
    if (appearance.reduceMotion) {
      queueProgress.value = 0;
      setQueueMounted(false);
      setOverlayTab('none');
      return;
    }
    queueProgress.value = withTiming(
      0,
      { duration: 240, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (finished) {
          scheduleOnRN(setQueueMounted, false);
          scheduleOnRN(setOverlayTab, 'none');
        }
      }
    );
  }, [appearance.reduceMotion, haptics, queueProgress]);

  const expandPlayer = useCallback(() => {
    clearCollapseTimer();
    haptics.click();
    // Frame-0 UI-thread launch: start the exact Motion.sheetSpring BEFORE committing React state.
    if (appearance.reduceMotion) {
      progress.value = 1;
    } else {
      progress.value = withSpring(1, Motion.sheetSpring);
    }
    expandRafRef.current = requestAnimationFrame(() => {
      expandRafRef.current = null;
      startTransition(() => {
        setIsExpanded(true);
        setOpen(true, { skipAnimation: true });
      });
    });
  }, [appearance.reduceMotion, clearCollapseTimer, haptics, progress, setOpen]);

  const collapsePlayer = useCallback(() => {
    clearCollapseTimer();
    if (appearance.reduceMotion) {
      progress.value = 0;
      finalizeCollapseState();
      return;
    }
    progress.value = withTiming(
      0,
      { duration: 290, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (finished) {
          scheduleOnRN(finalizeCollapseState);
        }
      }
    );
  }, [appearance.reduceMotion, clearCollapseTimer, finalizeCollapseState, progress]);

  // Auto-collapse the expanded player to the mini-player whenever navigation changes route
  // (e.g., Go to Artist, Go to Album, AudioLab & Lossless from TrackActionsSheet).
  const lastPathnameRef = useRef(pathname);
  useEffect(() => {
    if (lastPathnameRef.current !== pathname) {
      lastPathnameRef.current = pathname;
      if (isExpanded) {
        collapsePlayer();
      }
    }
  }, [collapsePlayer, isExpanded, pathname]);

  const handleSelectArtist = useCallback(
    (artist: ArtistRef) => {
      if (!currentTrack || !isNavigableArtistId(artist.id)) return;
      router.push({
        pathname: '/artist/[id]',
        params: {
          id: artist.id,
          name: artist.name,
          source: artist.source ?? currentTrack.source,
        },
      });
    },
    [currentTrack]
  );

  const handleArtistPress = useCallback(() => {
    if (!currentTrack) return;
    haptics.click();
    const parsed = parseTrackArtists(currentTrack);
    if (parsed.length === 1 && isNavigableArtistId(parsed[0].id)) {
      handleSelectArtist(parsed[0]);
      return;
    }
    setArtistPickerOpen(true);
  }, [currentTrack, handleSelectArtist, haptics]);

  const handleMiniSwipeNext = useCallback(() => {
    haptics.segmentTick();
    skipNext();
  }, [haptics, skipNext]);

  const handleLikeWithBurst = useCallback(() => {
    if (!currentTrack?.liked) {
      likeBurst.trigger();
    } else {
      haptics.click();
    }
    toggleLikeCurrent();
  }, [currentTrack?.liked, haptics, likeBurst, toggleLikeCurrent]);

  const handleArtSingleTap = useCallback(() => {
    // Keep all controls crisp & visible on thumbnail tap (no dimming overlay).
  }, []);

  const handleArtDoubleTap = useCallback(() => {
    if (!currentTrack?.liked) {
      likeBurst.trigger();
      toggleLikeCurrent();
    } else {
      likeBurst.trigger();
    }
  }, [currentTrack?.liked, likeBurst, toggleLikeCurrent]);

  const handleCarouselScrollBeginDrag = useCallback(() => {
    if (carouselDragResetTimerRef.current) {
      clearTimeout(carouselDragResetTimerRef.current);
      carouselDragResetTimerRef.current = null;
    }
    isUserDraggingCarouselRef.current = true;
  }, []);

  const handleCarouselScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const vx = Math.abs(e.nativeEvent.velocity?.x ?? 0);
      if (vx < 0.05) {
        if (carouselDragResetTimerRef.current) {
          clearTimeout(carouselDragResetTimerRef.current);
        }
        carouselDragResetTimerRef.current = setTimeout(() => {
          carouselDragResetTimerRef.current = null;
          isUserDraggingCarouselRef.current = false;
        }, 400);
      }
    },
    []
  );

  // CRITICAL: Only handle momentum ends caused by a genuine user drag.
  // Programmatic scrollToOffset() / layout shifts also fire onMomentumScrollEnd
  // on Android & iOS — calling playQueueList there caused an infinite Next/Prev
  // skip loop and overwrote the active YouTube/Radio queue with a ListQueue.
  const handleCarouselScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (carouselDragResetTimerRef.current) {
        clearTimeout(carouselDragResetTimerRef.current);
        carouselDragResetTimerRef.current = null;
      }
      if (!isUserDraggingCarouselRef.current) return;
      isUserDraggingCarouselRef.current = false;

      const latestQueue = queueRef.current;
      const latestIndex = currentIndexRef.current;
      const latestTrackId = currentTrackIdRef.current;
      const idx = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, carouselSlideWidthRef.current));
      if (
        idx >= 0 &&
        idx < latestQueue.length &&
        idx !== latestIndex &&
        latestQueue[idx]?.id !== latestTrackId
      ) {
        haptics.segmentTick();
        if (idx === latestIndex + 1) {
          skipNext();
        } else {
          playQueueList(latestQueue, idx, queueTitleRef.current ?? undefined);
        }
      }
    },
    [haptics, playQueueList, skipNext]
  );

  const onViewableItemsChanged = useRef(
    (_info: { viewableItems: SimpleViewToken[] }) => {
      // Driven via onMomentumScrollEnd for deliberate track changes
    }
  ).current;

  // Keep mini-player guaranteed visible whenever a new track is loaded or active
  // (prevents stuck miniSwipeX / progress values from hiding it automatically).
  useEffect(() => {
    if (!currentTrack?.id) return;
    isDismissingRef.current = false;
    miniSwipeX.value = 0;
    if (!isExpanded) {
      progress.value = 0;
    }
  }, [currentTrack?.id, isExpanded, miniSwipeX, progress]);

  const handleDismissMiniPlayer = useCallback(() => {
    haptics.heavy();
    clearCollapseTimer();
    setOverlayTab('none');
    setQueueMounted(false);
    queueProgress.value = 0;
    setCinemaMode(false);
    setIsExpanded(false);
    setOpen(false);
    progress.value = 0;
    clearQueue(false);
  }, [clearCollapseTimer, clearQueue, haptics, progress, queueProgress, setOpen]);

  const widthSV = useSharedValue(Math.max(320, windowWidth));
  useEffect(() => {
    widthSV.value = Math.max(320, windowWidth);
  }, [widthSV, windowWidth]);

  const reduceMotionRef = useRef(appearance.reduceMotion);
  reduceMotionRef.current = appearance.reduceMotion;

  const isExpandedRef = useRef(isExpanded);
  isExpandedRef.current = isExpanded;
  const overlayTabRef = useRef(overlayTab);
  overlayTabRef.current = overlayTab;
  const windowHeightRef = useRef(offscreenY);
  windowHeightRef.current = Math.max(400, physicalScreenHeight);
  const windowWidthRef = useRef(windowWidth);
  windowWidthRef.current = windowWidth;
  const carouselSlideWidthRef = useRef(carouselSlideWidth);
  const isTabletRef = useRef(isTablet);
  useEffect(() => {
    carouselSlideWidthRef.current = carouselSlideWidth;
    isTabletRef.current = isTablet;
  }, [carouselSlideWidth, isTablet]);

  // Rock-solid PanResponder for Mini-Player:
  // - Works reliably ABOVE pushed Stack screens (Settings, Album, Artist, Playlist)
  //   with zero RNGH nested GestureDetector touch swallowing on Android.
  // - Swipe RIGHT (> 26% screen width or fast flick) -> single smooth dismiss off-screen
  // - Swipe LEFT -> next track
  // - Swipe UP -> expand Full Player
  // - Always resets cleanly on terminate/cancel so the mini-player never gets hidden.
  const miniPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gs) =>
          !isDismissingRef.current && (Math.abs(gs.dx) > 10 || gs.dy < -10),
        onPanResponderGrant: () => {
          miniStartXRef.current = miniSwipeX.value;
          miniStartProgressRef.current = progress.value;
        },
        onPanResponderMove: (_evt, gs) => {
          if (isDismissingRef.current) return;
          if (Math.abs(gs.dx) > Math.abs(gs.dy)) {
            if (gs.dx > 0) {
              miniSwipeX.value = miniStartXRef.current + gs.dx;
            } else {
              miniSwipeX.value = clampNumber(gs.dx * 0.65, -90, 0);
            }
          } else if (gs.dy < 0) {
            const h = Math.max(400, windowHeightRef.current);
            progress.value = clampNumber(miniStartProgressRef.current + -gs.dy / (h * 0.65), 0, 1);
          }
        },
        onPanResponderRelease: (_evt, gs) => {
          if (isDismissingRef.current) return;
          if (Math.abs(gs.dx) > Math.abs(gs.dy)) {
            const w = Math.max(320, windowWidthRef.current);
            const shouldDismiss = gs.dx > w * 0.26 || (gs.dx > 48 && gs.vx > 0.55);
            if (shouldDismiss) {
              isDismissingRef.current = true;
              miniSwipeX.value = withTiming(
                w + 60,
                { duration: 210, easing: Easing.out(Easing.cubic) },
                (finished) => {
                  if (finished) {
                    scheduleOnRN(handleDismissMiniPlayer);
                  }
                }
              );
              return;
            }
            const shouldNext = gs.dx < -64 || gs.vx < -0.55;
            miniSwipeX.value = withSpring(0, Motion.snappySpring);
            if (shouldNext) {
              handleMiniSwipeNext();
            }
            return;
          }
          if (gs.dy < -44 || gs.vy < -0.45) {
            clearCollapseTimer();
            progress.value = reduceMotionRef.current
              ? 1
              : withSpring(1, Motion.sheetSpring);
            expandRafRef.current = requestAnimationFrame(() => {
              expandRafRef.current = null;
              startTransition(() => {
                setIsExpanded(true);
                setOpen(true, { skipAnimation: true });
              });
            });
          } else {
            progress.value = reduceMotionRef.current
              ? 0
              : withSpring(0, Motion.sheetSpring);
          }
        },
        onPanResponderTerminate: () => {
          if (isDismissingRef.current) return;
          miniSwipeX.value = withSpring(0, Motion.snappySpring);
          if (!isExpandedRef.current) {
            progress.value = withSpring(0, Motion.sheetSpring);
          }
        },
      }),
    [clearCollapseTimer, handleDismissMiniPlayer, handleMiniSwipeNext, miniSwipeX, progress, setOpen]
  );

  // Android Hardware Back Handler (matches YumaPlayer PlayerSheetGestures.kt)
  useEffect(() => {
    if (!isExpanded) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (overlayTab === 'queue') {
        closeQueueDrawer();
        return true;
      }
      if (overlayTab !== 'none') {
        setOverlayTab('none');
        return true;
      }
      collapsePlayer();
      return true;
    });
    return () => sub.remove();
  }, [closeQueueDrawer, collapsePlayer, isExpanded, overlayTab]);

  const handleOpenLyricsFromSwipe = useCallback(() => {
    haptics.click();
    setOverlayTab('lyrics');
  }, [haptics]);

  const handleOpenQueueFromSwipe = useCallback(() => {
    openQueueDrawer();
  }, [openQueueDrawer]);

  const handleCloseOverlayFromSwipe = useCallback(() => {
    if (overlayTabRef.current === 'queue') {
      closeQueueDrawer();
      return;
    }
    haptics.click();
    setOverlayTab('none');
  }, [closeQueueDrawer, haptics]);

  const queueHeaderPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gs) =>
          gs.dy > 8 && Math.abs(gs.dy) > Math.abs(gs.dx),
        onPanResponderGrant: () => {
          queueDragStartRef.current = queueProgress.value;
        },
        onPanResponderMove: (_evt, gs) => {
          const h = Math.max(360, windowHeightRef.current * 0.72);
          queueProgress.value = clampNumber(queueDragStartRef.current - gs.dy / h, 0, 1);
        },
        onPanResponderRelease: (_evt, gs) => {
          if (queueProgress.value < 0.75 || gs.vy > 0.45 || gs.dy > 80) {
            closeQueueDrawer();
          } else {
            queueProgress.value = withSpring(1, { damping: 28, stiffness: 260 });
          }
        },
        onPanResponderTerminate: () => {
          queueProgress.value = withSpring(1, { damping: 28, stiffness: 260 });
        },
      }),
    [closeQueueDrawer, queueProgress]
  );

  const overlayOpenSV = useSharedValue(0);
  useEffect(() => {
    overlayOpenSV.value = overlayTab !== 'none' ? 1 : 0;
  }, [overlayOpenSV, overlayTab]);

  // Measured coordinates for the shared-element CoverMorphLayer (YumaPlayer CoverMorphLayer.kt)
  const portalRef = useRef<ComponentRef<typeof View>>(null);
  const fullArtAnchorRef = useRef<ComponentRef<typeof View>>(null);
  const portalOriginYRef = useRef(0);
  const portalOriginXRef = useRef(0);
  const [portalSize, setPortalSize] = useState({ width: windowWidth, height: Math.max(640, physicalScreenHeight) });
  const hideMiniOnRouteSV = useSharedValue(hideMiniOnRoute ? 1 : 0);
  useEffect(() => {
    hideMiniOnRouteSV.value = hideMiniOnRoute ? 1 : 0;
  }, [hideMiniOnRoute, hideMiniOnRouteSV]);

  const miniBottomPx = isOnTabs
    ? Math.max(insets.bottom, 10) + Spacing.navBarHeight + 16
    : Math.max(insets.bottom, 12) + 12;
  const miniBottomSV = useSharedValue(miniBottomPx);
  const miniSideInsetSV = useSharedValue(miniSideInset);
  const miniTopSV = useSharedValue(Math.max(0, portalSize.height - miniBottomPx - MINI_HEIGHT));
  const miniCxSV = useSharedValue(miniSideInset + 10.75 + MINI_ART_RING_SIZE / 2);
  const miniCySV = useSharedValue(Math.max(0, portalSize.height - miniBottomPx - MINI_HEIGHT / 2));

  useEffect(() => {
    miniBottomSV.value = miniBottomPx;
    miniSideInsetSV.value = miniSideInset;
    miniTopSV.value = Math.max(0, portalSize.height - miniBottomPx - MINI_HEIGHT);
    miniCxSV.value = miniSideInset + 10.75 + MINI_ART_RING_SIZE / 2;
    miniCySV.value = Math.max(0, portalSize.height - miniBottomPx - MINI_HEIGHT / 2);
  }, [miniBottomPx, miniBottomSV, miniCxSV, miniCySV, miniSideInset, miniSideInsetSV, miniTopSV, portalSize.height]);

  const fullArtSizeFallback = clampNumber(windowWidth - Spacing.lg * 2, 260, 390);
  const fullArtDefaultCy = Math.max(insets.top, 12) + 64 + fullArtSizeFallback / 2 + 24;
  const [fullArtAnchor, setFullArtAnchor] = useState({
    cx: windowWidth / 2,
    cy: fullArtDefaultCy,
  });
  const fullArtCxSV = useSharedValue(windowWidth / 2);
  const fullArtCySV = useSharedValue(fullArtDefaultCy);
  const fullArtSizeSV = useSharedValue(fullArtSizeFallback);
  const portalHeightSV = useSharedValue(Math.max(640, physicalScreenHeight));

  const artworkSize = useMemo(() => {
    if (!isTablet) {
      return clampNumber(windowWidth - Spacing.lg * 2, 260, 390);
    }
    if (isSplitNowPlaying) {
      return clampNumber(
        Math.min(carouselSlideWidth - Spacing.lg, windowHeight * 0.58),
        260,
        440
      );
    }
    return clampNumber(
      Math.min(tabletStageWidth - Spacing.lg * 2, windowHeight * 0.44),
      280,
      440
    );
  }, [carouselSlideWidth, isSplitNowPlaying, isTablet, tabletStageWidth, windowHeight, windowWidth]);

  useEffect(() => {
    fullArtSizeSV.value = artworkSize;
    portalHeightSV.value = portalSize.height;
  }, [artworkSize, fullArtSizeSV, portalHeightSV, portalSize.height]);

  const measureFullArtAnchor = useCallback(() => {
    if (overlayTabRef.current !== 'none') return;
    fullArtAnchorRef.current?.measureInWindow((x, y, w, h) => {
      if (h > 40) {
        const cx = isTabletRef.current
          ? x - portalOriginXRef.current + w / 2
          : windowWidthRef.current / 2;
        const localCenterY = y - portalOriginYRef.current + h / 2;
        fullArtCxSV.value = cx;
        fullArtCySV.value = localCenterY;
        setFullArtAnchor((prev) =>
          Math.abs(prev.cx - cx) < 1 && Math.abs(prev.cy - localCenterY) < 1
            ? prev
            : { cx, cy: localCenterY }
        );
      }
    });
  }, [fullArtCxSV, fullArtCySV]);

  const handlePortalLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      if (width > 0 && height > 0) {
        setPortalSize((prev) =>
          Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
            ? prev
            : { width, height }
        );
      }
      portalRef.current?.measureInWindow((x, y) => {
        portalOriginXRef.current = x;
        portalOriginYRef.current = y;
        measureFullArtAnchor();
      });
    },
    [measureFullArtAnchor]
  );

  useEffect(() => {
    if (overlayTab === 'none') {
      const id = requestAnimationFrame(measureFullArtAnchor);
      return () => cancelAnimationFrame(id);
    }
  }, [isExpanded, measureFullArtAnchor, overlayTab, portalSize.height, windowWidth]);

  // Full-player vertical gestures (matches YumaPlayer SheetVerticalDragGestureHandler.kt):
  // - Swipe DOWN anywhere on header -> close overlay if open, else minimize Full Player
  // - Swipe DOWN anywhere on main stage -> minimize Full Player (threshold: 0.75 or velY > 520)
  // - Swipe UP on LEFT half -> open Lyrics
  // - Swipe UP on RIGHT half -> open Queue
  // Rock-solid PanResponder for Full Player vertical gestures:
  // Avoids RNGH v3 nested-GestureDetector native crashes on Android while still
  // driving the Reanimated `progress` shared value smoothly at 60fps.
  const headerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gs) =>
          gs.dy > 10 && Math.abs(gs.dy) > Math.abs(gs.dx),
        onPanResponderGrant: () => {
          clearCollapseTimer();
          dragStartProgressSV.value = progress.value;
        },
        onPanResponderMove: (_evt, gs) => {
          if (overlayTabRef.current !== 'none') return;
          const h = Math.max(400, windowHeightRef.current);
          const delta = Math.max(0, gs.dy) / h;
          progress.value = clampNumber(dragStartProgressSV.value - delta, 0, 1);
        },
        onPanResponderRelease: (_evt, gs) => {
          if (overlayTabRef.current !== 'none') {
            if (gs.dy > 36 || gs.vy > 0.45) {
              handleCloseOverlayFromSwipe();
            }
            return;
          }
          if (progress.value <= 0.78 || gs.vy > 0.45 || gs.dy > 110) {
            const closeMs = Math.max(140, Math.round(progress.value * 290));
            progress.value = withTiming(0, {
              duration: closeMs,
              easing: Easing.out(Easing.cubic),
            });
            clearCollapseTimer();
            collapseTimerRef.current = setTimeout(() => {
              collapseTimerRef.current = null;
              finalizeCollapseState();
            }, closeMs + 25);
          } else {
            progress.value = withSpring(1, { damping: 28, stiffness: 260 });
          }
        },
        onPanResponderTerminate: () => {
          if (overlayTabRef.current === 'none') {
            progress.value = withSpring(1, { damping: 28, stiffness: 260 });
          }
        },
      }),
    [clearCollapseTimer, dragStartProgressSV, finalizeCollapseState, handleCloseOverlayFromSwipe, progress]
  );

  const stagePanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gs) =>
          Math.abs(gs.dy) > 16 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.25,
        onPanResponderGrant: () => {
          clearCollapseTimer();
          dragStartProgressSV.value = progress.value;
        },
        onPanResponderMove: (_evt, gs) => {
          if (gs.dy > 0) {
            const h = Math.max(400, windowHeightRef.current);
            const delta = gs.dy / h;
            progress.value = clampNumber(dragStartProgressSV.value - delta, 0, 1);
          }
        },
        onPanResponderRelease: (evt, gs) => {
          // Swipe UP: left half -> Lyrics, right half -> Queue
          if (gs.dy < -52 || (gs.dy < -24 && gs.vy < -0.5)) {
            progress.value = withSpring(1, { damping: 28, stiffness: 260 });
            const touchX = evt.nativeEvent.pageX;
            if (touchX < windowWidthRef.current * 0.5) {
              handleOpenLyricsFromSwipe();
            } else {
              handleOpenQueueFromSwipe();
            }
            return;
          }
          // Swipe DOWN: minimize to Mini-Player cleanly with zero worklet-callback unmount
          if (progress.value <= 0.78 || gs.vy > 0.45 || gs.dy > 110) {
            const closeMs = Math.max(140, Math.round(progress.value * 290));
            progress.value = withTiming(0, {
              duration: closeMs,
              easing: Easing.out(Easing.cubic),
            });
            clearCollapseTimer();
            collapseTimerRef.current = setTimeout(() => {
              collapseTimerRef.current = null;
              finalizeCollapseState();
            }, closeMs + 25);
          } else {
            progress.value = withSpring(1, { damping: 28, stiffness: 260 });
          }
        },
        onPanResponderTerminate: () => {
          progress.value = withSpring(1, { damping: 28, stiffness: 260 });
        },
      }),
    [
      clearCollapseTimer,
      dragStartProgressSV,
      finalizeCollapseState,
      handleOpenLyricsFromSwipe,
      handleOpenQueueFromSwipe,
      progress,
    ]
  );

  // Album art tap gestures now live per-slide in <ArtworkSlide /> so each
  // GestureDetector owns its own RNGH v3 gesture instance.

  // Animated styles driven by the SINGLE progress shared value
  // Staggered cross-fade windows match YumaPlayer UnifiedPlayerSheetLayers.kt:
  // - Mini-player controls fade in over p: 0.35 -> 0.00 (anchored right at pill slot)
  // - Backdrop shrinks & clips cleanly into the floating mini pill over p: 1.0 -> 0.0
  // - Full-player chrome fades out early over p: 0.80 -> 0.25 with gentle 32px parallax
  // - CoverMorphLayer glides diagonally & unwinds vinyl rotation between exact endpoints
  const miniContainerStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    const sheetOpacity = interpolate(p, [0, 0.35], [1, 0], 'clamp');
    const swipeDismissFade =
      miniSwipeX.value > 0
        ? interpolate(miniSwipeX.value, [0, widthSV.value * 0.75], [1, 0.2], 'clamp')
        : 1;
    return {
      opacity: sheetOpacity * swipeDismissFade,
      transform: [
        { translateX: miniSwipeX.value },
        { scale: interpolate(p, [0, 0.35], [1, 0.98], 'clamp') },
      ],
    };
  });

  const miniSpinStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    const morphing =
      overlayOpenSV.value === 0 &&
      hideMiniOnRouteSV.value === 0 &&
      p > 0.015;
    return {
      opacity: morphing ? 0 : 1,
      transform: [{ rotate: `${spinDeg.value}deg` }],
    };
  });

  // Root overlay stays pinned at (0,0) so fullArtAnchor coordinates remain stable
  // and nothing peeks below the nav bar when collapsed.
  const fullSheetStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    return {
      opacity: p <= 0.01 ? 0 : 1,
    };
  });

  // Shrinking rounded backdrop card (matches swipe down animation.mp4 00:26.5 -> 00:28.0)
  // Uses overflow clipping around a fixed-height AmbientBackdrop so blur never squishes.
  const backdropClipStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    const bgRaw = interpolate(p, [0.06, 0.5], [0, 1], 'clamp');
    // FastOutSlowIn-like cubic ease
    const bgOpacity = bgRaw * bgRaw * (3 - 2 * bgRaw);
    return {
      opacity: bgOpacity,
      top: interpolate(p, [0, 1], [miniTopSV.value, 0], 'clamp'),
      bottom: interpolate(p, [0, 1], [miniBottomSV.value, 0], 'clamp'),
      left: interpolate(p, [0, 1], [miniSideInsetSV.value, 0], 'clamp'),
      right: interpolate(p, [0, 1], [miniSideInsetSV.value, 0], 'clamp'),
      borderRadius: interpolate(p, [0, 0.3, 0.85, 1], [MINI_HEIGHT / 2, 32, 28, 0], 'clamp'),
    };
  });

  // Inner counter-offset so the blurred artwork stays aligned to full screen inside clip
  const backdropInnerOffsetStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    return {
      transform: [
        { translateX: -interpolate(p, [0, 1], [miniSideInsetSV.value, 0], 'clamp') },
        { translateY: -interpolate(p, [0, 1], [miniTopSV.value, 0], 'clamp') * 0.28 },
      ],
    };
  });

  // Full-player controls fade early with subtle downward parallax (YumaPlayer 32dp)
  const fullControlsMorphStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    if (overlayOpenSV.value === 1) {
      return {
        opacity: interpolate(p, [0.05, 0.45], [0, 1], 'clamp'),
        transform: [{ translateY: interpolate(p, [0, 1], [40, 0], 'clamp') }],
      };
    }
    const raw = interpolate(p, [0.25, 0.8], [0, 1], 'clamp');
    const eased = raw * raw * (3 - 2 * raw);
    return {
      opacity: eased,
      transform: [{ translateY: (1 - eased) * 32 }],
    };
  });

  // Carousel hides during the active morph so only CoverMorphLayer shows (zero double-vision),
  // and fades out smoothly when a full-screen Canvas video finishes rendering its first frame.
  // Use 0.985 threshold so spring rest clamping never leaves CoverMorphLayer stuck above the carousel.
  const canvasCoverOpacitySV = useSharedValue(1);
  const carouselMorphHandoffStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    const showCarousel = overlayOpenSV.value === 1 || hideMiniOnRouteSV.value === 1 || p >= 0.985;
    return {
      opacity: showCarousel ? canvasCoverOpacitySV.value : 0,
    };
  });

  // GPU-only shared-element album art morph (translateX/Y + scale + borderRadius + vinyl unwind)
  const coverMorphStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    const active =
      overlayOpenSV.value === 0 &&
      hideMiniOnRouteSV.value === 0 &&
      p > 0.015 &&
      p < 0.985;
    if (!active) {
      return {
        opacity: 0,
        transform: [{ scale: 0.01 }],
      };
    }
    const artSize = Math.max(1, fullArtSizeSV.value);
    const minScale = MINI_ART_SIZE / artSize;
    const pausedScaleFactor = interpolate(p, [0.5, 1], [1, artScale.value], 'clamp');
    const currentScale = interpolate(p, [0, 1], [minScale, 1], 'clamp') * pausedScaleFactor;
    const dx = interpolate(p, [0, 1], [miniCxSV.value - fullArtCxSV.value, 0], 'clamp');
    const dy = interpolate(p, [0, 1], [miniCySV.value - fullArtCySV.value, 0], 'clamp');
    // Maintain crisp rounded-square -> exact circle visual corner radius at every scale
    const visualRadius = interpolate(p, [0, 1], [MINI_ART_SIZE / 2, Radius.sheetList], 'clamp');
    const angle = spinDeg.value;
    const normAngle = (((angle % 360) + 540) % 360) - 180;
    const alignT = interpolate(p, [0, 0.3], [0, 1], 'clamp');
    const easedAlign = 1 - Math.pow(1 - alignT, 3);
    const rotDeg = normAngle * (1 - easedAlign);

    return {
      opacity: 1,
      borderRadius: visualRadius / Math.max(0.01, currentScale),
      transform: [
        { translateX: dx },
        { translateY: dy },
        { scale: currentScale },
        { rotate: `${rotDeg}deg` },
      ],
    };
  });

  const artBreathStyle = useAnimatedStyle(() => ({
    transform: [{ scale: artScale.value }],
  }));

  const chromeFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(cinemaProgress.value, [0, 1], [1, 0.08], 'clamp'),
  }));

  const sponsorStyle = useAnimatedStyle(() => ({
    opacity: sponsorOpacity.value,
    transform: [{ translateY: interpolate(sponsorOpacity.value, [0, 1], [8, 0]) }],
  }));

  // Interactive YumaPlayer Queue drawer animations (02:44–02:53):
  // Player recedes upward while Queue slides up directly over the shared blurred backdrop.
  const playerQueueRecedeStyle = useAnimatedStyle(() => {
    const q = queueProgress.value;
    return {
      opacity: interpolate(q, [0, 0.7], [1, 0], 'clamp'),
      transform: [
        { translateY: -q * 92 },
        { scale: interpolate(q, [0, 1], [1, 0.94], 'clamp') },
      ],
    };
  });

  const queueBottomBarStyle = useAnimatedStyle(() => {
    const q = queueProgress.value;
    const cinemaOp = interpolate(cinemaProgress.value, [0, 1], [1, 0.08], 'clamp');
    const queueOp = interpolate(q, [0, 0.7], [1, 0], 'clamp');
    return {
      opacity: cinemaOp * queueOp,
      transform: [
        { translateY: -q * 92 },
        { scale: interpolate(q, [0, 1], [1, 0.94], 'clamp') },
      ],
    };
  });

  const queueSheetSlideStyle = useAnimatedStyle(() => {
    const q = queueProgress.value;
    return {
      opacity: interpolate(q, [0, 0.16], [0, 1], 'clamp'),
      transform: [
        { translateY: (1 - q) * heightSV.value * 0.85 },
      ],
    };
  });

  const carouselEntries = useMemo<CarouselEntry[]>(() => {
    const source = queue.length > 0 ? queue : currentTrack ? [currentTrack] : [];
    const counts = new Map<string, number>();
    return source.map((track) => {
      const seen = counts.get(track.id) ?? 0;
      counts.set(track.id, seen + 1);
      return { track, key: `${track.id}#${seen}` };
    });
  }, [currentTrack, queue]);

  const artworkKeyExtractor = useCallback((entry: CarouselEntry) => entry.key, []);

  const artworkGetItemLayout = useCallback(
    (_data: ArrayLike<CarouselEntry> | null | undefined, index: number) => ({
      length: carouselSlideWidth,
      offset: carouselSlideWidth * index,
      index,
    }),
    [carouselSlideWidth]
  );

  const renderArtworkItem = useCallback(
    ({ item }: ListRenderItemInfo<CarouselEntry>) => (
      <ArtworkSlide
        item={item.track}
        windowWidth={carouselSlideWidth}
        artworkSize={artworkSize}
        surfaceColor={palette.surfaceContainerHigh}
        placeholderColor={palette.onSurfaceVariant}
        artBreathStyle={artBreathStyle}
        showLikeBurst={item.track.id === currentTrack?.id}
        likeBurstTriggerKey={likeBurst.triggerKey}
        onSingleTap={handleArtSingleTap}
        onDoubleTap={handleArtDoubleTap}
      />
    ),
    [
      artBreathStyle,
      artworkSize,
      carouselSlideWidth,
      currentTrack?.id,
      handleArtDoubleTap,
      handleArtSingleTap,
      likeBurst.triggerKey,
      palette.onSurfaceVariant,
      palette.surfaceContainerHigh,
    ]
  );

  const [readyCanvasUrl, setReadyCanvasUrl] = useState<string | null>(null);
  const [failedCanvasUrl, setFailedCanvasUrl] = useState<string | null>(null);
  const handleCanvasReady = useCallback((url: string) => {
    setReadyCanvasUrl(url);
  }, []);
  const handleCanvasError = useCallback((url: string) => {
    setFailedCanvasUrl(url);
  }, []);
  const rawCanvasUrl =
    currentCanvas?.isVideo && appearance.canvasEnabled ? currentCanvas.url : null;
  const canvasUrl =
    rawCanvasUrl && rawCanvasUrl !== failedCanvasUrl ? rawCanvasUrl : null;
  const isCanvasActiveOnBackdrop = Boolean(
    canvasUrl &&
    appearance.livePlayerBackground &&
    appearance.canvasEnabled &&
    !appearance.reduceMotion &&
    Platform.OS !== 'web' &&
    isExpanded
  );
  useEffect(() => {
    // Clear stale ready URL whenever CanvasVideoLayer unmounts (e.g. minimized or disabled)
    // so re-opening keeps the square cover visible until the new first frame renders.
    if (!isCanvasActiveOnBackdrop) {
      setReadyCanvasUrl(null);
    }
  }, [isCanvasActiveOnBackdrop]);
  const isCanvasCoverHidden = Boolean(
    isCanvasActiveOnBackdrop &&
    readyCanvasUrl === canvasUrl &&
    isPlaying &&
    !isSplitNowPlaying
  );
  useEffect(() => {
    canvasCoverOpacitySV.value = withTiming(isCanvasCoverHidden ? 0 : 1, {
      duration: isCanvasCoverHidden ? 420 : 380,
    });
  }, [canvasCoverOpacitySV, isCanvasCoverHidden]);

  if (!currentTrack) return null;

  const miniBottom = miniBottomPx;
  const isBusy = isBuffering || isLoadingStream;
  const useStaticBlur = appearance.showBlurChrome && Platform.OS === 'ios';

  return (
    <View
      ref={portalRef}
      onLayout={handlePortalLayout}
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, styles.portalRoot]}
    >
      {/* ================================================================= */}
      {/* FLOATING MINI-PLAYER                                              */}
      {/* ================================================================= */}
      {!hideMiniOnRoute ? (
        <Animated.View
          pointerEvents={isExpanded ? 'none' : 'box-none'}
          style={[
            styles.miniWrapper,
            isTablet ? { left: miniSideInset, right: miniSideInset } : null,
            { bottom: miniBottom },
            miniContainerStyle,
          ]}
          {...miniPanResponder.panHandlers}
        >
          <Pressable
            onPress={expandPlayer}
            style={[
              styles.miniCapsule,
              {
                borderColor: palette.glassBorder,
                shadowColor: '#000000',
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Now playing ${currentTrack.title} by ${currentTrack.artist}. Tap to expand player.`}
          >
            {useStaticBlur ? (
              <BlurView
                intensity={isDark ? 42 : 52}
                tint={isDark ? 'dark' : 'light'}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: useStaticBlur
                    ? hexToRgba(palette.surfaceContainerHigh, isDark ? 0.62 : 0.7)
                    : hexToRgba(palette.surfaceContainerHigh, 0.94),
                },
              ]}
            />

            <MiniArtProgressRing active={!isExpanded && !hideMiniOnRoute}>
              <Animated.View style={[styles.miniArtWrap, miniSpinStyle]}>
                {currentTrack.thumbnailUrl ? (
                  <Image
                    source={{ uri: currentTrack.thumbnailUrl }}
                    style={styles.miniArt}
                    contentFit="cover"
                  />
                ) : (
                  <View
                    style={[
                      styles.miniArtFallback,
                      { backgroundColor: palette.surfaceContainerHighest },
                    ]}
                  >
                    <Music2 size={18} color={palette.onSurfaceVariant} />
                  </View>
                )}
              </Animated.View>
            </MiniArtProgressRing>

            <View style={styles.miniTextCol}>
              <Text
                numberOfLines={1}
                style={[styles.miniTitle, { color: palette.onSurface }]}
              >
                {currentTrack.title}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.miniArtist, { color: palette.onSurfaceVariant }]}
              >
                {currentTrack.artist}
              </Text>
            </View>

            <YumaPressable
              onPress={handleLikeWithBurst}
              style={styles.miniHeartBtn}
              accessibilityLabel={currentTrack.liked ? 'Unlike' : 'Like'}
            >
              <Heart
                size={18}
                color={currentTrack.liked ? '#FF2D55' : palette.onSurfaceVariant}
                fill={currentTrack.liked ? '#FF2D55' : 'transparent'}
              />
            </YumaPressable>

            <MiniProgressPlayButton
              isPlaying={isPlaying}
              isBusy={isBusy}
              onPress={togglePlayPause}
            />
          </Pressable>
        </Animated.View>
      ) : null}

      {/* ================================================================= */}
      {/* FULL-SCREEN EXPANDABLE PLAYER                                     */}
      {/* ================================================================= */}
      <Animated.View
        pointerEvents={isExpanded ? 'auto' : 'none'}
        accessibilityElementsHidden={!isExpanded}
        importantForAccessibility={isExpanded ? 'auto' : 'no-hide-descendants'}
        style={[
          styles.fullRoot,
          fullSheetStyle,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.backdropClip,
            { backgroundColor: palette.background },
            backdropClipStyle,
          ]}
        >
          <Animated.View
            style={[
              {
                position: 'absolute',
                top: 0,
                left: 0,
                width: portalSize.width,
                height: portalSize.height,
              },
              backdropInnerOffsetStyle,
            ]}
          >
            {appearance.livePlayerBackground ? (
              <AmbientBackdrop
                isPlaying={isPlaying}
                artworkUrl={currentTrack.thumbnailUrl}
                canvasUrl={canvasUrl}
                isLyricsOpen={overlayTab === 'lyrics'}
                isExpanded={isExpanded}
                onCanvasReady={handleCanvasReady}
                onCanvasError={handleCanvasError}
              />
            ) : (
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { backgroundColor: palette.background }]}
              />
            )}
          </Animated.View>
        </Animated.View>

        <View
          style={[
            styles.fullInner,
            {
              paddingTop: Math.max(insets.top, 12),
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          {/* Top Bar (smoothly recedes behind Queue during YumaPlayer 02:44–02:53 slide-up) */}
          <Animated.View
            pointerEvents={overlayTab === 'queue' ? 'none' : 'auto'}
            style={overlayTab === 'lyrics' ? null : playerQueueRecedeStyle}
            {...headerPanResponder.panHandlers}
          >
            <Animated.View
              style={[
                styles.topArea,
                isTablet
                  ? {
                    width: '100%',
                    maxWidth: overlayTab === 'lyrics' && isSplitLyrics
                      ? splitLyricsMaxWidth
                      : tabletStageMaxWidth,
                    alignSelf: 'center',
                  }
                  : null,
                fullControlsMorphStyle,
              ]}
            >
              {overlayTab === 'lyrics' ? (
                <View style={styles.compactHeaderBar}>
                  <YumaPressable
                    onPress={() => setOverlayTab('none')}
                    style={styles.bareHeaderBtn}
                    accessibilityLabel="Back to player"
                  >
                    <ChevronDown size={25} color={palette.onSurface} />
                  </YumaPressable>

                  <YumaPressable
                    onPress={() => setOverlayTab('none')}
                    style={styles.compactTrackRow}
                    accessibilityRole="button"
                  >
                    {currentTrack.thumbnailUrl ? (
                      <Image
                        source={{ uri: currentTrack.thumbnailUrl }}
                        style={styles.compactThumb}
                        contentFit="cover"
                      />
                    ) : (
                      <View
                        style={[
                          styles.compactThumb,
                          {
                            backgroundColor: palette.surfaceContainerHigh,
                            alignItems: 'center',
                            justifyContent: 'center',
                          },
                        ]}
                      >
                        <Music2 size={16} color={palette.onSurfaceVariant} />
                      </View>
                    )}
                    <View style={styles.compactTrackMeta}>
                      <Text
                        numberOfLines={1}
                        style={[styles.compactTrackTitle, { color: palette.onSurface }]}
                      >
                        {currentTrack.title}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.compactTrackArtist,
                          { color: hexToRgba(palette.onSurface, 0.72) },
                        ]}
                      >
                        {currentTrack.artist}
                      </Text>
                    </View>
                  </YumaPressable>

                  <YumaPressable
                    onPress={() => {
                      haptics.click();
                      openTrackActions(currentTrack);
                    }}
                    style={styles.bareHeaderBtn}
                    accessibilityLabel="Track actions"
                  >
                    <MoreVertical size={21} color={palette.onSurface} />
                  </YumaPressable>
                </View>
              ) : (
                <Animated.View style={[styles.topBar, chromeFadeStyle]}>
                  <YumaPressable
                    onPress={collapsePlayer}
                    style={styles.bareHeaderBtn}
                    accessibilityLabel="Collapse player"
                  >
                    <ChevronDown size={26} color={palette.onSurface} />
                  </YumaPressable>

                  <View style={styles.topCenter}>
                    <Text
                      numberOfLines={1}
                      style={[styles.topNowPlayingLabel, { color: palette.onSurface }]}
                    >
                      Now Playing
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.topSubtitle, { color: hexToRgba(palette.onSurface, 0.78) }]}
                    >
                      {queueTitle || currentTrack.albumName || currentTrack.title}
                    </Text>
                  </View>

                  <YumaPressable
                    onPress={() => {
                      haptics.click();
                      openTrackActions(currentTrack);
                    }}
                    style={styles.bareHeaderBtn}
                    accessibilityLabel="Track actions"
                  >
                    <MoreVertical size={22} color={palette.onSurface} />
                  </YumaPressable>
                </Animated.View>
              )}
            </Animated.View>
          </Animated.View>

          {/* Expandable Overlay Content OR Main Player Stage */}
          {overlayTab === 'lyrics' ? (
            isSplitLyrics ? (
              <View
                style={[
                  styles.tabletSplitLyricsRow,
                  { maxWidth: splitLyricsMaxWidth },
                ]}
              >
                <View style={styles.tabletSplitLyricsLeft}>
                  <View
                    style={[
                      styles.artFrame,
                      {
                        width: lyricsArtSize,
                        height: lyricsArtSize,
                        borderRadius: Radius.sheetList,
                        backgroundColor: palette.surfaceContainerHigh,
                      },
                    ]}
                  >
                    {currentTrack.thumbnailUrl ? (
                      <Image
                        source={{
                          uri:
                            upscaleThumbnailUrl(currentTrack.thumbnailUrl, 1200) ??
                            currentTrack.thumbnailUrl,
                        }}
                        recyclingKey={currentTrack.id}
                        cachePolicy="memory-disk"
                        style={styles.artImage}
                        contentFit="cover"
                        transition={Platform.OS === 'android' ? 0 : 180}
                      />
                    ) : (
                      <View style={styles.artPlaceholder}>
                        <Music2 size={56} color={palette.onSurfaceVariant} />
                      </View>
                    )}
                  </View>

                  <View style={styles.tabletSplitMeta}>
                    <View style={styles.infoTextCol}>
                      {appearance.scrollingTextEnabled ? (
                        <SongTitleText text={currentTrack.title} color={palette.onSurface} />
                      ) : (
                        <Text
                          numberOfLines={1}
                          style={[styles.songTitle, { color: palette.onSurface }]}
                        >
                          {currentTrack.title}
                        </Text>
                      )}
                      <YumaPressable
                        onPress={handleArtistPress}
                        accessibilityRole="button"
                        accessibilityLabel={`Open artist ${currentTrack.artist}`}
                        style={{ alignSelf: 'flex-start', maxWidth: '100%' }}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.songArtist,
                            { color: hexToRgba(palette.onSurface, 0.78) },
                          ]}
                        >
                          {currentTrack.artist}
                        </Text>
                      </YumaPressable>
                    </View>

                    <YumaPressable
                      onPress={handleLikeWithBurst}
                      style={styles.bareHeartBtn}
                      accessibilityLabel={currentTrack.liked ? 'Unlike' : 'Like'}
                    >
                      <Heart
                        size={24}
                        color={
                          currentTrack.liked ? '#FF2D55' : hexToRgba(palette.onSurface, 0.85)
                        }
                        fill={currentTrack.liked ? '#FF2D55' : 'transparent'}
                      />
                    </YumaPressable>
                  </View>

                  <View style={{ width: '100%' }}>
                    <PlayerScrubberSection
                      isExpanded={isExpanded}
                      trackId={currentTrack.id}
                      trackDurationSec={currentTrack.durationSec}
                    />
                  </View>

                  <View style={styles.tabletSplitTransportRow}>
                    <YumaPressable
                      onPress={() => {
                        haptics.selection();
                        setShuffle(!shuffle);
                      }}
                      style={styles.transportOuterBtn}
                      accessibilityLabel={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                    >
                      <Shuffle
                        size={20}
                        color={shuffle ? palette.primary : hexToRgba(palette.onSurface, 0.65)}
                      />
                      {shuffle ? (
                        <View
                          style={[styles.activeDot, { backgroundColor: palette.primary }]}
                        />
                      ) : null}
                    </YumaPressable>

                    <YumaPressable
                      onPress={() => {
                        haptics.light();
                        skipPrevious();
                      }}
                      style={styles.transportSkipBtn}
                      accessibilityLabel="Previous track"
                    >
                      <SkipBack
                        size={26}
                        color={palette.onSurface}
                        fill={palette.onSurface}
                      />
                    </YumaPressable>

                    <YumaPressable
                      onPress={() => {
                        haptics.medium();
                        togglePlayPause();
                      }}
                      style={[
                        styles.lyricsPlayCircle,
                        { backgroundColor: palette.primary },
                      ]}
                      accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                    >
                      {isBusy ? (
                        <BufferingArcRing color={palette.onPrimary} />
                      ) : isPlaying ? (
                        <Pause
                          size={26}
                          color={palette.onPrimary}
                          fill={palette.onPrimary}
                        />
                      ) : (
                        <Play
                          size={26}
                          color={palette.onPrimary}
                          fill={palette.onPrimary}
                          style={{ marginLeft: 3 }}
                        />
                      )}
                    </YumaPressable>

                    <YumaPressable
                      onPress={() => {
                        haptics.light();
                        skipNext();
                      }}
                      style={styles.transportSkipBtn}
                      accessibilityLabel="Next track"
                    >
                      <SkipForward
                        size={26}
                        color={palette.onSurface}
                        fill={palette.onSurface}
                      />
                    </YumaPressable>

                    <YumaPressable
                      onPress={() => {
                        haptics.selection();
                        cycleRepeatMode();
                      }}
                      style={styles.transportOuterBtn}
                      accessibilityLabel={`Repeat mode ${repeatMode}`}
                    >
                      {repeatMode === 'one' ? (
                        <Repeat1 size={20} color={palette.primary} />
                      ) : (
                        <Repeat
                          size={20}
                          color={
                            repeatMode === 'all'
                              ? palette.primary
                              : hexToRgba(palette.onSurface, 0.65)
                          }
                        />
                      )}
                      {repeatMode !== 'off' ? (
                        <View
                          style={[styles.activeDot, { backgroundColor: palette.primary }]}
                        />
                      ) : null}
                    </YumaPressable>
                  </View>
                </View>

                <View style={styles.tabletSplitLyricsRight}>
                  <YumaKaraokeView
                    onClose={() => setOverlayTab('none')}
                    onOpenShareCard={() => setShareCardOpen(true)}
                  />
                </View>
              </View>
            ) : (
              <View style={{ flex: 1 }}>
                <YumaKaraokeView
                  onClose={() => setOverlayTab('none')}
                  onOpenShareCard={() => setShareCardOpen(true)}
                />
              </View>
            )
          ) : (
            <Animated.View
              pointerEvents={overlayTab === 'queue' ? 'none' : 'auto'}
              style={[
                styles.mainStage,
                isTablet
                  ? {
                    width: '100%',
                    maxWidth: tabletStageMaxWidth,
                    alignSelf: 'center',
                  }
                  : null,
                isSplitNowPlaying ? styles.tabletMainStageRow : null,
                playerQueueRecedeStyle,
              ]}
              {...stagePanResponder.panHandlers}
            >
              {/* Swipeable Album Art Carousel (fades out smoothly via carouselMorphHandoffStyle when Canvas renders) */}
              <Animated.View
                ref={fullArtAnchorRef}
                onLayout={measureFullArtAnchor}
                style={[
                  styles.carouselWrap,
                  isSplitNowPlaying ? { width: carouselSlideWidth } : null,
                  carouselMorphHandoffStyle,
                ]}
              >
                <FlatList
                  ref={carouselRef}
                  data={carouselEntries}
                  keyExtractor={artworkKeyExtractor}
                  renderItem={renderArtworkItem}
                  extraData={currentTrack.id}
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  onLayout={handleCarouselLayout}
                  onContentSizeChange={handleCarouselContentSizeChange}
                  onScrollBeginDrag={handleCarouselScrollBeginDrag}
                  onScrollEndDrag={handleCarouselScrollEndDrag}
                  onMomentumScrollEnd={handleCarouselScrollEnd}
                  onViewableItemsChanged={onViewableItemsChanged}
                  getItemLayout={artworkGetItemLayout}
                  initialNumToRender={3}
                  maxToRenderPerBatch={3}
                  windowSize={3}
                  removeClippedSubviews={false}
                  initialScrollIndex={
                    currentIndex >= 0 && currentIndex < carouselEntries.length
                      ? currentIndex
                      : 0
                  }
                />
              </Animated.View>

              <View
                style={
                  isSplitNowPlaying ? styles.tabletControlsCol : styles.mobileControlsCol
                }
              >

                {/* Single-Line Inline Lyrics Strip RIGHT ABOVE Song Title (respects inlineLyrics toggle) */}
                {appearance.inlineLyrics ? (
                  <Animated.View style={chromeFadeStyle}>
                    <Animated.View style={[styles.inlineLyricsWrap, fullControlsMorphStyle]}>
                      <InlineLyricsStrip
                        active={isExpanded && overlayTab === 'none'}
                        onPress={() => {
                          haptics.click();
                          setOverlayTab('lyrics');
                        }}
                      />
                    </Animated.View>
                  </Animated.View>
                ) : null}

                {/* Song Info + Outlined Heart */}
                <Animated.View style={chromeFadeStyle}>
                  <Animated.View style={[styles.infoSection, fullControlsMorphStyle]}>
                    <View style={styles.infoTextCol}>
                      {appearance.scrollingTextEnabled ? (
                        <SongTitleText text={currentTrack.title} color={palette.onSurface} />
                      ) : (
                        <Text numberOfLines={1} style={[styles.songTitle, { color: palette.onSurface }]}>
                          {currentTrack.title}
                        </Text>
                      )}
                      <YumaPressable
                        onPress={handleArtistPress}
                        accessibilityRole="button"
                        accessibilityLabel={`Open artist ${currentTrack.artist}`}
                        style={{ alignSelf: 'flex-start', maxWidth: '100%' }}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.songArtist, { color: hexToRgba(palette.onSurface, 0.78) }]}
                        >
                          {currentTrack.artist}
                        </Text>
                      </YumaPressable>
                    </View>

                    <YumaPressable
                      onPress={handleLikeWithBurst}
                      style={styles.bareHeartBtn}
                      accessibilityLabel={currentTrack.liked ? 'Unlike' : 'Like'}
                    >
                      <Heart
                        size={24}
                        color={currentTrack.liked ? '#FF2D55' : hexToRgba(palette.onSurface, 0.85)}
                        fill={currentTrack.liked ? '#FF2D55' : 'transparent'}
                      />
                    </YumaPressable>
                  </Animated.View>
                </Animated.View>

                {/* SponsorBlock Auto-Skip Pill */}
                {activeSponsorSkip ? (
                  <Animated.View
                    style={[
                      styles.sponsorPill,
                      {
                        backgroundColor: hexToRgba(palette.primaryContainer, 0.92),
                        borderColor: hexToRgba(palette.primary, 0.45),
                      },
                      sponsorStyle,
                    ]}
                  >
                    <FastForward size={14} color={palette.primary} />
                    <Text
                      style={[styles.sponsorText, { color: palette.onPrimaryContainer }]}
                    >
                      Skipped {getSponsorCategoryLabel(activeSponsorSkip.segment.category)}
                    </Text>
                    <YumaPressable
                      onPress={() => {
                        haptics.click();
                        undoSponsorSkip();
                      }}
                      style={[
                        styles.undoPill,
                        { backgroundColor: palette.primary },
                      ]}
                    >
                      <Text style={[styles.undoText, { color: palette.onPrimary }]}>
                        Undo
                      </Text>
                    </YumaPressable>
                  </Animated.View>
                ) : null}

                {/* Stardust Progress Bar */}
                <Animated.View style={chromeFadeStyle}>
                  <Animated.View style={[styles.scrubberContainer, fullControlsMorphStyle]}>
                    <PlayerScrubberSection
                      isExpanded={isExpanded}
                      trackId={currentTrack.id}
                      trackDurationSec={currentTrack.durationSec}
                    />
                  </Animated.View>
                </Animated.View>

                {/* Centered Codec / Bitrate Badge + Matching YouTube Likes/Dislikes Pill */}
                {appearance.showCodecInfo ? (
                  <Animated.View style={chromeFadeStyle}>
                    <Animated.View style={[styles.codecPillWrap, fullControlsMorphStyle]}>
                      {appearance.showCodecInfo ? (
                        <View
                          style={[
                            styles.codecPill,
                            {
                              backgroundColor: hexToRgba(palette.onSurface, 0.08),
                              borderColor: hexToRgba(palette.onSurface, 0.14),
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.codecPillText,
                              { color: hexToRgba(palette.onSurface, 0.74) },
                            ]}
                          >
                            {activeStreamSource === null
                              ? isBusy
                                ? 'Loading…'
                                : 'Unavailable'
                              : activeStreamSource === 'flac'
                                ? activeStreamCodec?.toLowerCase().includes('flac')
                                  ? 'FLAC  |  LOSSLESS'
                                  : activeStreamCodec
                                    ? `${activeStreamCodec.toUpperCase()}  |  ${activeStreamBitrateKbps ? `${activeStreamBitrateKbps} kbps  |  ` : ''}LOSSY`
                                    : 'AUDIO  |  STREAM'
                                : activeStreamSource === 'jiosaavn'
                                  ? activeStreamBitrateKbps || currentTrack.bitrate
                                    ? `AAC  |  ${activeStreamBitrateKbps || currentTrack.bitrate} kbps`
                                    : 'AAC'
                                  : activeStreamSource === 'local'
                                    ? activeStreamBitrateKbps || currentTrack.bitrate
                                      ? `LOCAL  |  ${activeStreamBitrateKbps || currentTrack.bitrate} kbps`
                                      : 'LOCAL'
                                    : `${(activeStreamCodec || 'opus').toUpperCase()}${activeStreamBitrateKbps || currentTrack.bitrate ? `  |  ${activeStreamBitrateKbps || currentTrack.bitrate} kbps` : ''}`}
                          </Text>
                        </View>
                      ) : null}
                    </Animated.View>
                  </Animated.View>
                ) : null}

                {/* Transport Row: Shuffle | (Prev [Play FAB] Next) Pill | Repeat */}
                <Animated.View style={chromeFadeStyle}>
                  <Animated.View style={[styles.transportRow, fullControlsMorphStyle]}>
                    <YumaPressable
                      onPress={() => {
                        haptics.selection();
                        setShuffle(!shuffle);
                      }}
                      style={styles.transportOuterBtn}
                      accessibilityLabel={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                    >
                      <Shuffle
                        size={22}
                        color={shuffle ? palette.primary : hexToRgba(palette.onSurface, 0.65)}
                      />
                      {shuffle ? (
                        <View style={[styles.activeDot, { backgroundColor: palette.primary }]} />
                      ) : null}
                    </YumaPressable>

                    <View
                      style={[
                        styles.transportCenterPill,
                        {
                          backgroundColor: hexToRgba(palette.onSurface, 0.1),
                        },
                      ]}
                    >
                      <YumaPressable
                        onPress={() => {
                          haptics.light();
                          skipPrevious();
                        }}
                        style={styles.transportSkipBtn}
                        accessibilityLabel="Previous track"
                      >
                        <SkipBack size={26} color={palette.onSurface} fill={palette.onSurface} />
                      </YumaPressable>

                      <YumaPressable
                        onPress={() => {
                          haptics.medium();
                          togglePlayPause();
                        }}
                        style={[
                          styles.playFab,
                          {
                            backgroundColor: palette.primary,
                          },
                        ]}
                        accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                      >
                        {isBusy ? (
                          <BufferingArcRing color={palette.onPrimary} />
                        ) : isPlaying ? (
                          <Pause
                            size={30}
                            color={palette.onPrimary}
                            fill={palette.onPrimary}
                          />
                        ) : (
                          <Play
                            size={30}
                            color={palette.onPrimary}
                            fill={palette.onPrimary}
                            style={{ marginLeft: 3 }}
                          />
                        )}
                      </YumaPressable>

                      <YumaPressable
                        onPress={() => {
                          haptics.light();
                          skipNext();
                        }}
                        style={styles.transportSkipBtn}
                        accessibilityLabel="Next track"
                      >
                        <SkipForward
                          size={26}
                          color={palette.onSurface}
                          fill={palette.onSurface}
                        />
                      </YumaPressable>
                    </View>

                    <YumaPressable
                      onPress={() => {
                        haptics.selection();
                        cycleRepeatMode();
                      }}
                      style={styles.transportOuterBtn}
                      accessibilityLabel={`Repeat mode ${repeatMode}`}
                    >
                      {repeatMode === 'one' ? (
                        <Repeat1 size={22} color={palette.primary} />
                      ) : (
                        <Repeat
                          size={22}
                          color={
                            repeatMode === 'all'
                              ? palette.primary
                              : hexToRgba(palette.onSurface, 0.65)
                          }
                        />
                      )}
                      {repeatMode !== 'off' ? (
                        <View style={[styles.activeDot, { backgroundColor: palette.primary }]} />
                      ) : null}
                    </YumaPressable>
                  </Animated.View>
                </Animated.View>
              </View>
            </Animated.View>
          )}

          {/* Minimal Lyrics Playback Footer (video 02:06–02:21) OR Standard 3-Item Bottom Bar */}
          {overlayTab === 'lyrics' ? (
            isSplitLyrics ? null : (
              <View style={styles.lyricsFooter}>
                <PlayerScrubberSection
                  isExpanded={isExpanded}
                  trackId={currentTrack.id}
                  trackDurationSec={currentTrack.durationSec}
                />
                <View style={styles.lyricsTransportRow}>
                  <YumaPressable
                    onPress={() => {
                      haptics.light();
                      skipPrevious();
                    }}
                    style={styles.transportSkipBtn}
                    accessibilityLabel="Previous track"
                  >
                    <SkipBack size={26} color={palette.onSurface} fill={palette.onSurface} />
                  </YumaPressable>

                  <YumaPressable
                    onPress={() => {
                      haptics.medium();
                      togglePlayPause();
                    }}
                    style={[styles.lyricsPlayCircle, { backgroundColor: palette.primary }]}
                    accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isBusy ? (
                      <BufferingArcRing color={palette.onPrimary} />
                    ) : isPlaying ? (
                      <Pause size={26} color={palette.onPrimary} fill={palette.onPrimary} />
                    ) : (
                      <Play
                        size={26}
                        color={palette.onPrimary}
                        fill={palette.onPrimary}
                        style={{ marginLeft: 3 }}
                      />
                    )}
                  </YumaPressable>

                  <YumaPressable
                    onPress={() => {
                      haptics.light();
                      skipNext();
                    }}
                    style={styles.transportSkipBtn}
                    accessibilityLabel="Next track"
                  >
                    <SkipForward size={26} color={palette.onSurface} fill={palette.onSurface} />
                  </YumaPressable>
                </View>
              </View>
            )
          ) : (
            <Animated.View
              pointerEvents={overlayTab === 'queue' ? 'none' : 'auto'}
              style={overlayTab === 'none' ? queueBottomBarStyle : playerQueueRecedeStyle}
            >
              <Animated.View
                style={[
                  styles.bottomActionBar,
                  isTablet
                    ? {
                      width: '100%',
                      maxWidth: tabletStageMaxWidth,
                      alignSelf: 'center',
                    }
                    : null,
                  fullControlsMorphStyle,
                ]}
              >
                <YumaPressable
                  onPress={() => {
                    haptics.click();
                    setOverlayTab((t) => (t === 'lyrics' ? 'none' : 'lyrics'));
                  }}
                  style={styles.bareBottomBtn}
                  accessibilityLabel="Lyrics"
                >
                  <MessageSquareQuote
                    size={23}
                    color={hexToRgba(palette.onSurface, 0.85)}
                  />
                </YumaPressable>

                <YumaPressable
                  onPress={() => {
                    if (overlayTab === 'queue') closeQueueDrawer();
                    else openQueueDrawer();
                  }}
                  style={styles.bareBottomBtn}
                  accessibilityLabel="Up Next Queue"
                >
                  <ListMusic
                    size={23}
                    color={
                      overlayTab === 'queue'
                        ? palette.primary
                        : hexToRgba(palette.onSurface, 0.85)
                    }
                  />
                </YumaPressable>
              </Animated.View>
            </Animated.View>
          )}
        </View>

        {/* Interactive YumaPlayer 02:44–02:53 Up Next Queue Drawer */}
        {queueMounted ? (
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                paddingTop: Math.max(insets.top, 12),
                paddingBottom: Math.max(insets.bottom, 12),
                zIndex: 10,
                elevation: 10,
              },
              queueSheetSlideStyle,
            ]}
          >
            <View
              style={
                isTablet
                  ? {
                    flex: 1,
                    width: '100%',
                    maxWidth: isTwoPane ? 580 : 540,
                    alignSelf: 'center',
                  }
                  : { flex: 1 }
              }
            >
              <PlayerQueueSheet
                onClose={closeQueueDrawer}
                headerPanHandlers={queueHeaderPanResponder.panHandlers}
              />
            </View>
          </Animated.View>
        ) : null}
      </Animated.View>

      {/* Shared-Element Morphing Album Cover (visible only while 0.004 < p < 0.996) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.coverMorphLayer,
          {
            left: fullArtAnchor.cx - artworkSize / 2,
            top: fullArtAnchor.cy - artworkSize / 2,
            width: artworkSize,
            height: artworkSize,
            backgroundColor: palette.surfaceContainerHigh,
          },
          coverMorphStyle,
        ]}
      >
        {currentTrack.thumbnailUrl ? (
          <Image
            source={{
              uri: upscaleThumbnailUrl(currentTrack.thumbnailUrl, 1200) ?? currentTrack.thumbnailUrl,
            }}
            recyclingKey={currentTrack.id}
            cachePolicy="memory-disk"
            style={styles.artImage}
            contentFit="cover"
            transition={0}
          />
        ) : (
          <View style={styles.artPlaceholder}>
            <Music2 size={64} color={palette.onSurfaceVariant} />
          </View>
        )}
      </Animated.View>

      {/* Artist Picker Sheet (multi-artist tap on player artist line) */}
      <ArtistPickerSheet
        visible={artistPickerOpen}
        track={currentTrack}
        onClose={() => setArtistPickerOpen(false)}
        onSelectArtist={handleSelectArtist}
      />

      {/* Lyric Story Card Modal */}
      <LyricStoryCardModal
        visible={shareCardOpen}
        onClose={() => setShareCardOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  portalRoot: {
    zIndex: 100,
    elevation: 100,
  },
  // Mini-Player
  miniWrapper: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    zIndex: 50,
    elevation: 50,
  },
  miniCapsule: {
    height: MINI_HEIGHT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 0.75,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 10,
    paddingRight: 10,
    gap: 10,
    elevation: 10,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.34,
    shadowRadius: 16,
  },
  miniArtRingWrap: {
    width: MINI_ART_RING_SIZE,
    height: MINI_ART_RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniArtWrap: {
    width: MINI_ART_SIZE,
    height: MINI_ART_SIZE,
    borderRadius: MINI_ART_SIZE / 2,
    overflow: 'hidden',
  },
  miniArt: {
    width: '100%',
    height: '100%',
  },
  miniArtFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniTextCol: {
    flex: 1,
    justifyContent: 'center',
    gap: 1,
  },
  miniTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
    lineHeight: 18,
  },
  miniArtist: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  miniHeartBtn: {
    width: 34,
    height: 34,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniPlayWrap: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniRingSvg: {
    position: 'absolute',
  },
  miniPlayCore: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Full Player
  fullRoot: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
    zIndex: 60,
    elevation: 60,
  },
  backdropClip: {
    position: 'absolute',
    overflow: 'hidden',
    borderCurve: 'continuous',
  },
  coverMorphLayer: {
    position: 'absolute',
    overflow: 'hidden',
    borderCurve: 'continuous',
    zIndex: 65,
    elevation: 65,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
  },
  fullInner: {
    flex: 1,
    justifyContent: 'space-between',
  },
  blobA: {
    position: 'absolute',
    width: 320,
    height: 320,
    borderRadius: 160,
    top: -60,
    left: -90,
  },
  blobB: {
    position: 'absolute',
    width: 340,
    height: 340,
    borderRadius: 170,
    bottom: 90,
    right: -120,
  },
  topArea: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.xs,
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: Radius.pill,
    alignSelf: 'center',
    marginBottom: Spacing.sm,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  topCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  topSubtitle: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  topBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    maxWidth: 140,
  },
  topPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 10.5,
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleBtnSm: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainStage: {
    flex: 1,
    justifyContent: 'space-evenly',
  },
  mobileControlsCol: {
    justifyContent: 'space-evenly',
    flexGrow: 1,
  },
  tabletMainStageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    gap: Spacing.xl,
  },
  tabletControlsCol: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.lg,
    maxWidth: 460,
  },
  tabletSplitLyricsRow: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.xl,
  },
  tabletSplitLyricsLeft: {
    flex: 0.44,
    maxWidth: 440,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  tabletSplitLyricsRight: {
    flex: 0.56,
    alignSelf: 'stretch',
  },
  tabletSplitMeta: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  tabletSplitTransportRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    maxWidth: 320,
  },
  carouselWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.sm,
  },
  artSlide: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  artFrame: {
    borderCurve: 'continuous',
    overflow: 'hidden',
    elevation: 18,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.45,
    shadowRadius: 24,
  },
  artImage: {
    width: '100%',
    height: '100%',
  },
  artPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoSection: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  infoTextCol: {
    flex: 1,
    gap: 3,
  },
  marqueeBox: {
    overflow: 'hidden',
    width: '100%',
    position: 'relative',
  },
  marqueeMeasureHost: {
    position: 'absolute',
    opacity: 0,
    top: 0,
    left: 0,
    right: 0,
  },
  marqueeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  songTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 23,
    lineHeight: 29,
    letterSpacing: -0.35,
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  songArtist: {
    fontFamily: FontFamily.medium,
    fontSize: 15,
    lineHeight: 20,
    flexShrink: 1,
  },
  qualityBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  qualityBadgeText: {
    fontFamily: FontFamily.bold,
    fontSize: 9.5,
    letterSpacing: 0.45,
  },
  feedbackBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sponsorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 5,
    borderRadius: Radius.pill,
    borderWidth: 0.75,
  },
  sponsorText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  undoPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  undoText: {
    fontFamily: FontFamily.bold,
    fontSize: 11,
  },
  scrubberContainer: {
    paddingHorizontal: Spacing.lg,
  },
  codecPillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: -6,
  },
  codecPill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  codecPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  scrubberWrap: {
    gap: 2,
  },
  customScrubber: {
    height: 38,
    justifyContent: 'center',
  },
  hairlineTrackWrap: {
    height: 38,
    justifyContent: 'center',
    position: 'relative',
  },
  hairlineBg: {
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
    position: 'relative',
  },
  hairlineBuf: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  hairlineFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  hairlineThumb: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    top: 14,
  },
  bareHeaderBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topNowPlayingLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
    lineHeight: 17,
  },
  compactHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  compactTrackRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  compactThumb: {
    width: 40,
    height: 40,
    borderRadius: 10,
    overflow: 'hidden',
  },
  compactTrackMeta: {
    flex: 1,
    gap: 1,
  },
  compactTrackTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
    lineHeight: 19,
  },
  compactTrackArtist: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 16,
  },
  queueMiniStage: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: Spacing.md,
    marginBottom: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.06)',
    gap: 10,
  },
  queueMiniLeft: {
    flex: 1,
    gap: 2,
  },
  queueMiniLabel: {
    fontFamily: FontFamily.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  queueMiniSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
  },
  queueMiniPlay: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lyricsFooter: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
    gap: Spacing.xs,
  },
  lyricsTransportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 26,
    paddingTop: 2,
  },
  lyricsPlayCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bareHeartBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  yumaTrackBg: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    position: 'relative',
  },
  yumaTrackFill: {
    height: '100%',
    borderRadius: 4,
    overflow: 'hidden',
    position: 'relative',
  },
  yumaGlowTip: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 4,
    borderRadius: 2,
    opacity: 0.9,
  },
  timersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginTop: 4,
  },
  timerText: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  transportRow: {
    paddingHorizontal: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  transportOuterBtn: {
    width: 44,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  transportCenterPill: {
    flex: 1,
    maxWidth: 256,
    height: 82,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  transportSkipBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playFab: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeDot: {
    position: 'absolute',
    bottom: 4,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  inlineLyricsWrap: {
    paddingHorizontal: Spacing.lg,
    marginTop: 4,
  },
  inlineLyricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 28,
  },
  inlineLyricClip: {
    flexShrink: 1,
    overflow: 'hidden',
    minHeight: 22,
    justifyContent: 'center',
  },
  inlineLyricSingle: {
    fontFamily: FontFamily.semibold,
    fontSize: 15.5,
    lineHeight: 21,
  },
  inlineWordRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  inlineWordBox: {
    position: 'relative',
  },
  inlineWordGap: {
    marginRight: 4.5,
  },
  inlineWordOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  inlineWaitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5.5,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  inlineWaitDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  bottomActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
  },
  bareBottomBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverPillBtn: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  coverPillText: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
  },
});
