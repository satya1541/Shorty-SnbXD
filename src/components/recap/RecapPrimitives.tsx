/**
 * YumaPlayer-inspired Recap visual primitives & SVG share card exporter.
 *
 * 100% OTA-safe using already-installed packages:
 * `react-native-reanimated`, `react-native-svg`, `expo-linear-gradient`,
 * `expo-image`, `expo-file-system`, `expo-sharing`.
 */

import {
  Canvas as SkiaCanvas,
  Fill as SkiaFill,
  Shader as SkiaShader,
  Skia,
} from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AppState,
  Platform,
  Share,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import ViewShot, { captureRef, type ViewShotRef } from 'react-native-view-shot';

import { YumaRollingText } from '@/components/yds/YumaRollingText';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { hexToRgb, hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

import { FALLBACK_RECAP_PALETTE, type RecapPalette } from './recapPalette';
import { useRecapDeviceTilt } from './useRecapDeviceTilt';

// ---------------------------------------------------------------------------
// 1. RecapDotGrid — single SVG <Pattern> for zero-lag background texture
// ---------------------------------------------------------------------------

export interface RecapDotGridProps {
  /** Dot color (supports hex or rgba). */
  color?: string;
  /** Spacing between dot centers in dp. */
  spacing?: number;
  /** Dot radius in dp. */
  radius?: number;
  /** Overall SVG opacity (0..1). */
  opacity?: number;
  style?: StyleProp<ViewStyle>;
}

export function RecapDotGrid({
  color = '#FFFFFF',
  spacing = 22,
  radius = 1.15,
  opacity = 0.14,
  style,
}: RecapDotGridProps) {
  const half = spacing / 2;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity }, style]}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern
            id="recap-dot-grid"
            width={spacing}
            height={spacing}
            patternUnits="userSpaceOnUse"
          >
            <Circle cx={half} cy={half} r={radius} fill={color} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#recap-dot-grid)" />
      </Svg>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2. RecapMeshBackdrop — ambient multi-stop gradient + 3 drifting glow blobs
// ---------------------------------------------------------------------------

export interface RecapMeshBackdropProps {
  palette?: RecapPalette;
  /** Disable ambient blob drift when system/app reduceMotion is enabled. */
  reduceMotion?: boolean;
  /** Optional external animation phase (0..1) if caller wants shared clock. */
  phase?: SharedValue<number>;
  style?: StyleProp<ViewStyle>;
}

// Ported from YumaPlayer RecapEffects.kt MeshShaderSource (4-color warped mesh + dither)
const MESH_SKSL = `
uniform float2 resolution;
uniform float time;
uniform float2 a;
uniform float2 b;
uniform float2 c;
uniform float2 d;
uniform float3 c0;
uniform float3 c1;
uniform float3 c2;
uniform float3 c3;

float weight(float2 p, float2 q) {
  float2 v = p - q;
  float w = 1.0 / (0.03 + dot(v, v) * 2.4);
  return w * w;
}

half4 main(float2 fragCoord) {
  float2 p = fragCoord / max(resolution.x, 1.0);
  p += 0.06 * float2(sin(p.y * 3.3 + time * 2.1), cos(p.x * 2.9 - time * 1.7));
  float wa = weight(p, a);
  float wb = weight(p, b);
  float wc = weight(p, c);
  float wd = weight(p, d);
  float3 col = (c0 * wa + c1 * wb + c2 * wc + c3 * wd) / (wa + wb + wc + wd);
  float n = fract(sin(dot(fragCoord, float2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 255.0;
  return half4(half3(col), 1.0);
}
`;

let cachedMeshEffect: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
function getMeshRuntimeEffect() {
  if (Platform.OS === 'web') return null;
  if (cachedMeshEffect === undefined) {
    try {
      cachedMeshEffect = Skia.RuntimeEffect.Make(MESH_SKSL);
      logPlaybackDebug(
        'RECAP',
        cachedMeshEffect ? 'Skia mesh shader compiled' : 'Skia mesh shader returned null (fallback)'
      );
    } catch (err) {
      cachedMeshEffect = null;
      logPlaybackDebug(
        'RECAP',
        'Skia mesh shader fallback',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
  return cachedMeshEffect;
}

function hexToFloat3(hex: string): readonly [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

export function RecapMeshBackdrop({
  palette = FALLBACK_RECAP_PALETTE,
  reduceMotion = false,
  phase,
  style,
}: RecapMeshBackdropProps) {
  const internalClock = useSharedValue(0);
  const clock = phase ?? internalClock;
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const meshEffect = useMemo(() => getMeshRuntimeEffect(), []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (phase) return;
    if (reduceMotion || !isAppActive) {
      cancelAnimation(internalClock);
      if (reduceMotion) internalClock.value = 0;
      return;
    }
    internalClock.value = 0;
    internalClock.value = withRepeat(
      withTiming(1, { duration: 14000, easing: Easing.inOut(Easing.sin) }),
      -1,
      true
    );
    return () => {
      cancelAnimation(internalClock);
    };
  }, [internalClock, isAppActive, phase, reduceMotion]);

  const colorsFloat3 = useMemo(
    () => ({
      c0: hexToFloat3(palette.c0),
      c1: hexToFloat3(palette.c1),
      c2: hexToFloat3(palette.c2),
      c3: hexToFloat3(palette.c3),
    }),
    [palette.c0, palette.c1, palette.c2, palette.c3]
  );

  const shaderUniforms = useDerivedValue(() => {
    const w = Math.max(size.w, 1);
    const h = Math.max(size.h, 1);
    const aspect = h / w;
    const t = clock.value * Math.PI * 2;
    return {
      resolution: [w, h] as const,
      time: t * 0.22,
      a: [
        0.15 + 0.3 * Math.sin(t * 0.9),
        aspect * (0.18 + 0.14 * Math.cos(t * 0.7)),
      ] as const,
      b: [
        0.85 + 0.22 * Math.cos(t * 0.8 + 1.3),
        aspect * (0.38 + 0.2 * Math.sin(t * 0.6 + 2.1)),
      ] as const,
      c: [
        0.25 + 0.28 * Math.cos(t * 0.55 + 3.2),
        aspect * (0.72 + 0.16 * Math.sin(t * 0.85 + 0.7)),
      ] as const,
      d: [
        0.8 + 0.2 * Math.sin(t * 0.75 + 4.1),
        aspect * (0.94 + 0.1 * Math.cos(t * 0.95)),
      ] as const,
      c0: colorsFloat3.c0,
      c1: colorsFloat3.c1,
      c2: colorsFloat3.c2,
      c3: colorsFloat3.c3,
    };
  });

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0 && (width !== size.w || height !== size.h)) {
      setSize({ w: width, h: height });
    }
  };

  const blobAStyle = useAnimatedStyle(() => {
    const t = clock.value * Math.PI * 2;
    return {
      transform: [
        { translateX: Math.sin(t) * 34 },
        { translateY: Math.cos(t * 0.8) * 26 },
        { scale: 1 + Math.sin(t * 0.6) * 0.08 },
      ],
    };
  });

  const blobBStyle = useAnimatedStyle(() => {
    const t = clock.value * Math.PI * 2 + 2.1;
    return {
      transform: [
        { translateX: Math.cos(t) * 40 },
        { translateY: Math.sin(t * 0.9) * 32 },
        { scale: 1.04 + Math.cos(t * 0.7) * 0.09 },
      ],
    };
  });

  const blobCStyle = useAnimatedStyle(() => {
    const t = clock.value * Math.PI * 2 + 4.2;
    return {
      transform: [
        { translateX: Math.sin(t * 0.7) * 28 },
        { translateY: Math.cos(t) * 36 },
        { scale: 0.96 + Math.sin(t * 0.8) * 0.07 },
      ],
    };
  });

  if (meshEffect && size.w > 0 && size.h > 0) {
    return (
      <View
        pointerEvents="none"
        onLayout={handleLayout}
        style={[StyleSheet.absoluteFill, styles.meshRoot, style]}
      >
        <SkiaCanvas style={StyleSheet.absoluteFill}>
          <SkiaFill>
            <SkiaShader source={meshEffect} uniforms={shaderUniforms} />
          </SkiaFill>
        </SkiaCanvas>
        {/* Soft dark vignette so typography always pops cleanly */}
        <LinearGradient
          colors={['rgba(0,0,0,0.16)', 'rgba(0,0,0,0.06)', 'rgba(0,0,0,0.40)']}
          locations={[0, 0.48, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </View>
    );
  }

  return (
    <View
      pointerEvents="none"
      onLayout={handleLayout}
      style={[StyleSheet.absoluteFill, styles.meshRoot, style]}
    >
      <LinearGradient
        colors={[palette.c0, palette.c2, palette.c3]}
        locations={[0, 0.56, 1]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Top-right vibrant glow */}
      <Animated.View
        style={[
          styles.blob,
          styles.blobA,
          { backgroundColor: hexToRgba(palette.c1, 0.58) },
          blobAStyle,
        ]}
      />

      {/* Mid-left deep contrast glow */}
      <Animated.View
        style={[
          styles.blob,
          styles.blobB,
          { backgroundColor: hexToRgba(palette.accent, 0.24) },
          blobBStyle,
        ]}
      />

      {/* Bottom ambient wash */}
      <Animated.View
        style={[
          styles.blob,
          styles.blobC,
          { backgroundColor: hexToRgba(palette.c2, 0.52) },
          blobCStyle,
        ]}
      />

      {/* Soft dark vignette so typography always pops cleanly */}
      <LinearGradient
        colors={['rgba(0,0,0,0.18)', 'rgba(0,0,0,0.08)', 'rgba(0,0,0,0.44)']}
        locations={[0, 0.48, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3. RecapGiantWordPlane — kinetic uppercase word wall (rotates 90° -> 0°)
// ---------------------------------------------------------------------------

export interface RecapGiantWordPlaneProps {
  /** Word repeated across each row (automatically uppercased). */
  word: string;
  /** Number of stacked rows. */
  rows?: number;
  /** Text color (typically palette.accent or white at low alpha). */
  color?: string;
  /** Target rotation in degrees (e.g. 90 for vertical columns -> 0 horizontal). */
  rotation?: number;
  /** Vertical offset in dp. */
  offsetY?: number;
  /** Plane scale factor. */
  scale?: number;
  /** Overall opacity (0..1). */
  alpha?: number;
  /** Disable opposite-row drift when reduceMotion is true. */
  reduceMotion?: boolean;
  style?: StyleProp<ViewStyle>;
}

const DEFAULT_REPEAT_COUNT = 5;

export function RecapGiantWordPlane({
  word,
  rows = 5,
  color = 'rgba(255, 255, 255, 0.1)',
  rotation = 0,
  offsetY = 0,
  scale = 1,
  alpha = 1,
  reduceMotion = false,
  style,
}: RecapGiantWordPlaneProps) {
  const drift = useSharedValue(0);
  const rotVal = useSharedValue(rotation);
  const offsetVal = useSharedValue(offsetY);
  const scaleVal = useSharedValue(scale);
  const alphaVal = useSharedValue(alpha);

  useEffect(() => {
    const dur = reduceMotion ? 0 : 620;
    const easing = Easing.out(Easing.cubic);
    rotVal.value = dur ? withTiming(rotation, { duration: dur, easing }) : rotation;
    offsetVal.value = dur ? withTiming(offsetY, { duration: dur, easing }) : offsetY;
    scaleVal.value = dur ? withTiming(scale, { duration: dur, easing }) : scale;
    alphaVal.value = dur ? withTiming(alpha, { duration: dur, easing }) : alpha;
  }, [alpha, alphaVal, offsetVal, offsetY, reduceMotion, rotVal, rotation, scale, scaleVal]);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(drift);
      drift.value = 0;
      return;
    }
    drift.value = 0;
    drift.value = withRepeat(
      withTiming(1, { duration: 16000, easing: Easing.inOut(Easing.sin) }),
      -1,
      true
    );
    return () => {
      cancelAnimation(drift);
    };
  }, [drift, reduceMotion]);

  const planeStyle = useAnimatedStyle(() => ({
    opacity: alphaVal.value,
    transform: [
      { translateY: offsetVal.value },
      { rotate: `${rotVal.value}deg` },
      { scale: scaleVal.value },
    ],
  }));

  const rowText = useMemo(() => {
    const clean = (word || 'SHORTY').trim().toUpperCase();
    return Array.from({ length: DEFAULT_REPEAT_COUNT }, () => clean).join('   ');
  }, [word]);

  return (
    <View pointerEvents="none" style={[styles.wordPlaneOuter, style]}>
      <Animated.View style={[styles.wordPlaneInner, planeStyle]}>
        {Array.from({ length: rows }, (_, rowIndex) => (
          <GiantWordRow
            key={rowIndex}
            text={rowText}
            color={color}
            direction={rowIndex % 2 === 0 ? 1 : -1}
            drift={drift}
          />
        ))}
      </Animated.View>
    </View>
  );
}

interface GiantWordRowProps {
  text: string;
  color: string;
  direction: 1 | -1;
  drift: SharedValue<number>;
}

function GiantWordRow({ text, color, direction, drift }: GiantWordRowProps) {
  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (drift.value - 0.5) * 90 * direction }],
  }));

  return (
    <Animated.Text
      numberOfLines={1}
      allowFontScaling={false}
      style={[styles.giantWord, { color }, rowStyle]}
    >
      {text}
    </Animated.Text>
  );
}

// ---------------------------------------------------------------------------
// 4. RecapLineMotion — staggered slide/rise reveal wrapper
// ---------------------------------------------------------------------------

export interface RecapLineMotionProps {
  children: React.ReactNode;
  /** Trigger enter animation when true. */
  enter?: boolean;
  /** Trigger exit animation when true. */
  exit?: boolean;
  /** Stagger position index. */
  index?: number;
  /** Total sibling count (used for reverse exit stagger). */
  count?: number;
  /** Starting horizontal offset in dp. */
  enterFromX?: number;
  /** Ending horizontal offset when exiting in dp. */
  exitToX?: number;
  /** Vertical rise distance in dp. */
  riseY?: number;
  /** Optional interactive drag X SharedValue. */
  dragX?: SharedValue<number>;
  reduceMotion?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function RecapLineMotion({
  children,
  enter = true,
  exit = false,
  index = 0,
  count = 1,
  enterFromX = 0,
  exitToX = -32,
  riseY = 22,
  dragX,
  reduceMotion = false,
  style,
}: RecapLineMotionProps) {
  const progress = useSharedValue(reduceMotion ? (enter && !exit ? 1 : 0) : 0);
  const exitProgress = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) {
      progress.value = enter && !exit ? 1 : 0;
      exitProgress.value = exit ? 1 : 0;
      return;
    }

    const enterDelay = Math.max(0, index) * 65;
    if (exit) {
      const reverseIdx = Math.max(0, count - 1 - index);
      exitProgress.value = withDelay(
        reverseIdx * 35,
        withTiming(1, { duration: 240, easing: Easing.in(Easing.cubic) })
      );
      return;
    }

    exitProgress.value = 0;
    if (enter) {
      progress.value = 0;
      progress.value = withDelay(
        enterDelay,
        withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) })
      );
    } else {
      progress.value = 0;
    }
  }, [count, enter, exit, exitProgress, index, progress, reduceMotion]);

  const animStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const e = exitProgress.value;
    const dragOffset = dragX ? dragX.value * (0.85 + Math.min(index, 5) * 0.04) : 0;

    return {
      opacity: Math.max(0, Math.min(1, p * (1 - e))),
      transform: [
        { translateX: (1 - p) * enterFromX + e * exitToX + dragOffset },
        { translateY: (1 - p) * riseY },
      ],
    };
  });

  return <Animated.View style={[style, animStyle]}>{children}</Animated.View>;
}

// ---------------------------------------------------------------------------
// 5. RecapOdometerText — smooth rolling digits wrapper (tabular-nums)
// ---------------------------------------------------------------------------

export interface RecapOdometerTextProps {
  /** Displayed numeric/text value (e.g. "12,480" or "42"). */
  text: string;
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  direction?: 'up' | 'down' | 'auto';
  reduceMotion?: boolean;
}

export function RecapOdometerText({
  text,
  style,
  containerStyle,
  direction = 'up',
  reduceMotion = false,
}: RecapOdometerTextProps) {
  if (reduceMotion) {
    return (
      <Text numberOfLines={1} style={[styles.tabular, style]}>
        {text}
      </Text>
    );
  }

  return (
    <YumaRollingText
      text={text}
      style={[styles.tabular, style]}
      containerStyle={containerStyle}
      direction={direction}
    />
  );
}

// ---------------------------------------------------------------------------
// 6. RecapSpotlightCard — translucent Yuma-style dark spotlight card
// ---------------------------------------------------------------------------

export interface RecapSpotlightCardProps {
  title: string;
  subtitle?: string | null;
  artworkUrl?: string | null;
  /** Optional small eyebrow label (e.g. "#1 ARTIST"). */
  badge?: string | null;
  accentColor?: string;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  /** Artwork thumbnail size in dp. */
  artworkSize?: number;
  style?: StyleProp<ViewStyle>;
}

export function RecapSpotlightCard({
  title,
  subtitle,
  artworkUrl,
  badge,
  accentColor = FALLBACK_RECAP_PALETTE.accent,
  header,
  footer,
  artworkSize = 84,
  style,
}: RecapSpotlightCardProps) {
  return (
    <View
      style={[
        styles.spotlightCard,
        { borderColor: hexToRgba('#FFFFFF', 0.16) },
        style,
      ]}
    >
      {header ? <View style={styles.spotlightHeader}>{header}</View> : null}

      <View style={styles.spotlightRow}>
        <View
          style={[
            styles.spotlightArtWrap,
            {
              width: artworkSize,
              height: artworkSize,
              borderRadius: Math.round(artworkSize * 0.22),
              backgroundColor: hexToRgba(accentColor, 0.2),
            },
          ]}
        >
          {artworkUrl ? (
            <Image
              source={{ uri: artworkUrl }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={260}
            />
          ) : (
            <Text style={[styles.spotlightFallbackGlyph, { color: accentColor }]}>
              ♪
            </Text>
          )}
        </View>

        <View style={styles.spotlightMeta}>
          {badge ? (
            <View
              style={[
                styles.spotlightBadge,
                { backgroundColor: hexToRgba(accentColor, 0.22) },
              ]}
            >
              <Text style={[styles.spotlightBadgeText, { color: accentColor }]}>
                {badge.toUpperCase()}
              </Text>
            </View>
          ) : null}

          <Text
            numberOfLines={2}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            style={styles.spotlightTitle}
          >
            {title}
          </Text>

          {subtitle ? (
            <Text numberOfLines={2} style={styles.spotlightSubtitle}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      {footer ? <View style={styles.spotlightFooter}>{footer}</View> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 7. RecapVinylCard + 1080×1350 SVG Share Card Exporter
// ---------------------------------------------------------------------------

export interface RecapShareStat {
  label: string;
  value: string;
}

export interface RecapShareCardData {
  /** Period heading, e.g. "2026 RECAP" or "MARCH RECAP". */
  periodLabel: string;
  /** Primary display metric (e.g. "1,420 mins"). */
  headlineValue: string;
  /** Caption under primary metric. */
  headlineLabel: string;
  topTrackTitle?: string | null;
  topTrackArtist?: string | null;
  topTrackArtworkUrl?: string | null;
  topArtists?: string[];
  stats?: RecapShareStat[];
  palette?: RecapPalette;
}

export interface RecapVinylCardProps {
  data: RecapShareCardData;
  style?: StyleProp<ViewStyle>;
  /** Enable gyroscope-reactive vinyl sheen & subtle 3D tilt (default true). */
  interactiveTilt?: boolean;
}

export function RecapVinylCard({
  data,
  style,
  interactiveTilt = true,
}: RecapVinylCardProps) {
  const palette = data.palette ?? FALLBACK_RECAP_PALETTE;
  const stats = data.stats ?? [];
  const tilt = useRecapDeviceTilt(interactiveTilt, 12);

  const sheenAnimatedStyle = useAnimatedStyle(() => {
    const angle = (tilt.rotationY.value - tilt.rotationX.value) * 3.2;
    return {
      transform: [{ rotate: `${angle}deg` }],
    };
  });

  const cardTiltStyle = useAnimatedStyle(() => ({
    transform: [
      { perspective: 900 },
      { rotateX: `${tilt.rotationX.value * 0.45}deg` },
      { rotateY: `${tilt.rotationY.value * 0.45}deg` },
    ],
  }));

  return (
    <Animated.View style={cardTiltStyle}>
      <LinearGradient
        colors={[palette.c0, palette.c1, palette.c3]}
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.vinylCard,
          { borderColor: hexToRgba('#FFFFFF', 0.16) },
          style,
        ]}
      >
        <RecapDotGrid color={palette.accent} spacing={20} radius={1} opacity={0.14} />

        <View style={styles.vinylHeader}>
          <Text style={[styles.vinylPeriod, { color: palette.accent }]}>
            {data.periodLabel.toUpperCase()}
          </Text>
          <Text style={styles.vinylBrand}>SHORTY</Text>
        </View>

        {/* Vinyl disc + gyroscope-reactive sheen + cover thumbnail */}
        <View style={styles.vinylCenter}>
          <View style={styles.vinylDisc}>
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, sheenAnimatedStyle]}
            >
              <LinearGradient
                colors={[
                  'transparent',
                  'rgba(255,255,255,0.20)',
                  'transparent',
                  'rgba(255,255,255,0.12)',
                  'transparent',
                ]}
                locations={[0, 0.28, 0.5, 0.74, 1]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
            <View style={styles.vinylGrooveOuter} />
            <View style={styles.vinylGrooveInner} />
            <View
              style={[
                styles.vinylLabel,
                { backgroundColor: hexToRgba(palette.accent, 0.28) },
              ]}
            >
              {data.topTrackArtworkUrl ? (
                <Image
                  source={{ uri: data.topTrackArtworkUrl }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={240}
                />
              ) : (
                <Text style={[styles.vinylCenterGlyph, { color: palette.textColors[0] }]}>
                  ♪
                </Text>
              )}
            </View>
            <View style={styles.vinylSpindle} />
          </View>
        </View>

        <View style={styles.vinylHeadlineBlock}>
          <Text style={[styles.vinylHeadlineVal, { color: palette.textColors[0] }]}>
            {data.headlineValue}
          </Text>
          <Text style={[styles.vinylHeadlineLbl, { color: palette.textColors[2] }]}>
            {data.headlineLabel}
          </Text>
        </View>

        {data.topTrackTitle ? (
          <View style={styles.vinylTopTrack}>
            <Text style={[styles.vinylTopLabel, { color: palette.accent }]}>
              TOP TRACK
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.vinylTopTitle, { color: palette.textColors[0] }]}
            >
              {data.topTrackTitle}
            </Text>
            {data.topTrackArtist ? (
              <Text
                numberOfLines={1}
                style={[styles.vinylTopArtist, { color: palette.textColors[2] }]}
              >
                {data.topTrackArtist}
              </Text>
            ) : null}
          </View>
        ) : null}

        {stats.length > 0 ? (
          <View style={styles.vinylStatsRow}>
            {stats.slice(0, 3).map((item) => (
              <View key={item.label} style={styles.vinylStatCell}>
                <Text
                  numberOfLines={1}
                  style={[styles.vinylStatVal, { color: palette.textColors[0] }]}
                >
                  {item.value}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.vinylStatLbl, { color: palette.textColors[2] }]}
                >
                  {item.label}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </LinearGradient>
    </Animated.View>
  );
}

/**
 * Captures the rendered `RecapVinylCard` (including real cover artwork) as a high-res PNG
 * via `react-native-view-shot`, falling back gracefully to `shareRecapCardSvg`.
 */
export { ViewShot, type ViewShotRef };

export async function shareRecapViewPng(
  viewRef: React.RefObject<ViewShotRef | null>,
  fallbackData: RecapShareCardData
): Promise<'shared' | 'fallback' | 'failed'> {
  if (Platform.OS !== 'web' && viewRef.current) {
    try {
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        const uri =
          typeof viewRef.current.capture === 'function'
            ? await viewRef.current.capture()
            : await captureRef(viewRef, {
                format: 'png',
                quality: 1,
                result: 'tmpfile',
                width: 1080,
              });
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: 'Share Shorty Recap Card',
        });
        logPlaybackDebug('RECAP', 'Shared Recap card PNG');
        return 'shared';
      }
    } catch (err) {
      logPlaybackDebug(
        'RECAP',
        'PNG capture failed (falling back to SVG)',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
  return shareRecapCardSvg(fallbackData);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a crisp 1080×1350 SVG recap summary card ready for `expo-sharing`.
 */
export function buildRecapShareSvg(data: RecapShareCardData): string {
  const palette = data.palette ?? FALLBACK_RECAP_PALETTE;
  const fg = palette.textColors[0];
  const muted = 'rgba(255, 248, 249, 0.72)';
  const accent = palette.accent;

  const artistsMarkup = (data.topArtists ?? [])
    .slice(0, 3)
    .map(
      (name, idx) =>
        `<text x="96" y="${1020 + idx * 52}" font-family="sans-serif" font-size="34" font-weight="600" fill="${fg}">${idx + 1}. ${escapeXml(name.slice(0, 34))}</text>`
    )
    .join('\n  ');

  const statsMarkup = (data.stats ?? [])
    .slice(0, 3)
    .map((stat, idx) => {
      const x = 96 + idx * 310;
      return `<text x="${x}" y="1218" font-family="sans-serif" font-size="44" font-weight="800" fill="${fg}">${escapeXml(stat.value.slice(0, 12))}</text>
  <text x="${x}" y="1256" font-family="sans-serif" font-size="22" font-weight="600" fill="${muted}">${escapeXml(stat.label.toUpperCase().slice(0, 16))}</text>`;
    })
    .join('\n  ');

  const topTrackSection = data.topTrackTitle
    ? `<text x="96" y="844" font-family="sans-serif" font-size="22" font-weight="700" letter-spacing="3" fill="${accent}">TOP TRACK</text>
  <text x="96" y="896" font-family="sans-serif" font-size="44" font-weight="800" fill="${fg}">${escapeXml(data.topTrackTitle.slice(0, 32))}</text>
  <text x="96" y="940" font-family="sans-serif" font-size="30" font-weight="500" fill="${muted}">${escapeXml((data.topTrackArtist ?? '').slice(0, 40))}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.c0}"/>
      <stop offset="48%" stop-color="${palette.c1}"/>
      <stop offset="100%" stop-color="${palette.c3}"/>
    </linearGradient>
    <pattern id="dots" width="36" height="36" patternUnits="userSpaceOnUse">
      <circle cx="18" cy="18" r="2" fill="${accent}" fill-opacity="0.16"/>
    </pattern>
  </defs>
  <rect width="1080" height="1350" rx="56" fill="url(#bg)"/>
  <rect width="1080" height="1350" rx="56" fill="url(#dots)"/>

  <text x="96" y="128" font-family="sans-serif" font-size="28" font-weight="800" letter-spacing="4" fill="${accent}">${escapeXml(data.periodLabel.toUpperCase().slice(0, 28))}</text>
  <text x="984" y="128" text-anchor="end" font-family="sans-serif" font-size="26" font-weight="800" letter-spacing="5" fill="${muted}">SHORTY</text>

  <!-- Stylized vinyl disc -->
  <circle cx="540" cy="400" r="196" fill="#0B0B0D" stroke="rgba(255,255,255,0.14)" stroke-width="4"/>
  <circle cx="540" cy="400" r="154" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="2"/>
  <circle cx="540" cy="400" r="118" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="2"/>
  <circle cx="540" cy="400" r="82" fill="${accent}" fill-opacity="0.3"/>
  <circle cx="540" cy="400" r="22" fill="#0B0B0D"/>

  <text x="540" y="694" text-anchor="middle" font-family="sans-serif" font-size="96" font-weight="800" fill="${fg}">${escapeXml(data.headlineValue.slice(0, 18))}</text>
  <text x="540" y="746" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="600" fill="${muted}">${escapeXml(data.headlineLabel.slice(0, 38))}</text>

  ${topTrackSection}
  ${artistsMarkup}

  <line x1="96" y1="1156" x2="984" y2="1156" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
  ${statsMarkup}
</svg>`;
}

function buildFallbackShareText(data: RecapShareCardData): string {
  const lines = [
    `${data.periodLabel} — Shorty`,
    `${data.headlineValue} ${data.headlineLabel}`,
  ];
  if (data.topTrackTitle) {
    lines.push(
      `Top Track: ${data.topTrackTitle}${data.topTrackArtist ? ` — ${data.topTrackArtist}` : ''}`
    );
  }
  if (data.topArtists && data.topArtists.length > 0) {
    lines.push(`Top Artists: ${data.topArtists.slice(0, 3).join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * Exports a 1080×1350 SVG recap card via `expo-file-system` + `expo-sharing`,
 * mirroring `LyricStoryCardModal.tsx` with plain-text `Share.share` fallback.
 */
export async function shareRecapCardSvg(
  data: RecapShareCardData
): Promise<'shared' | 'fallback' | 'failed'> {
  const message = buildFallbackShareText(data);

  try {
    if (Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
      const svg = buildRecapShareSvg(data);
      const file = new File(Paths.cache, `shorty_recap_${Date.now()}.svg`);
      file.create({ overwrite: true });
      file.write(svg);
      await Sharing.shareAsync(file.uri, {
        mimeType: 'image/svg+xml',
        dialogTitle: 'Share Shorty Recap',
      });
      return 'shared';
    }
    await Share.share({ message });
    return 'fallback';
  } catch {
    try {
      await Share.share({ message });
      return 'fallback';
    } catch {
      return 'failed';
    }
  }
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  meshRoot: {
    overflow: 'hidden',
  },
  blob: {
    position: 'absolute',
    borderRadius: 9999,
  },
  blobA: {
    width: 340,
    height: 340,
    top: -70,
    right: -80,
  },
  blobB: {
    width: 300,
    height: 300,
    top: '30%',
    left: -110,
  },
  blobC: {
    width: 360,
    height: 360,
    bottom: -100,
    right: -60,
  },
  wordPlaneOuter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  wordPlaneInner: {
    width: '240%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  giantWord: {
    fontFamily: FontFamily.extrabold,
    fontSize: 78,
    lineHeight: 82,
    letterSpacing: -2,
    includeFontPadding: false,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  spotlightCard: {
    backgroundColor: 'rgba(14, 12, 18, 0.56)',
    borderWidth: 1,
    borderRadius: Radius.sheet,
    borderCurve: 'continuous',
    padding: Spacing.md + 2,
    gap: Spacing.sm + 4,
  },
  spotlightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  spotlightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  spotlightArtWrap: {
    overflow: 'hidden',
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotlightFallbackGlyph: {
    fontSize: 32,
    fontFamily: FontFamily.bold,
  },
  spotlightMeta: {
    flex: 1,
    gap: 4,
  },
  spotlightBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radius.pill,
    marginBottom: 2,
  },
  spotlightBadgeText: {
    fontFamily: FontFamily.bold,
    fontSize: 10.5,
    letterSpacing: 1.1,
  },
  spotlightTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 20,
    lineHeight: 25,
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  spotlightSubtitle: {
    fontFamily: FontFamily.medium,
    fontSize: 13.5,
    lineHeight: 18,
    color: 'rgba(255, 255, 255, 0.72)',
  },
  spotlightFooter: {
    paddingTop: Spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.14)',
  },
  vinylCard: {
    borderRadius: Radius.sheet,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: Spacing.lg,
    overflow: 'hidden',
    gap: Spacing.md,
  },
  vinylHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  vinylPeriod: {
    fontFamily: FontFamily.bold,
    fontSize: 11.5,
    letterSpacing: 1.8,
  },
  vinylBrand: {
    fontFamily: FontFamily.extrabold,
    fontSize: 11.5,
    letterSpacing: 2.2,
    color: 'rgba(255,255,255,0.6)',
  },
  vinylCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.sm,
  },
  vinylDisc: {
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: '#0A0A0D',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vinylGrooveOuter: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  vinylGrooveInner: {
    position: 'absolute',
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  vinylLabel: {
    width: 66,
    height: 66,
    borderRadius: 33,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vinylCenterGlyph: {
    fontSize: 24,
    fontFamily: FontFamily.bold,
  },
  vinylSpindle: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#0A0A0D',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  vinylHeadlineBlock: {
    alignItems: 'center',
    gap: 2,
  },
  vinylHeadlineVal: {
    fontFamily: FontFamily.extrabold,
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  vinylHeadlineLbl: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
  },
  vinylTopTrack: {
    gap: 2,
  },
  vinylTopLabel: {
    fontFamily: FontFamily.bold,
    fontSize: 10.5,
    letterSpacing: 1.4,
  },
  vinylTopTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 17,
  },
  vinylTopArtist: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
  },
  vinylStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: Spacing.sm + 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.16)',
    gap: Spacing.sm,
  },
  vinylStatCell: {
    flex: 1,
    gap: 2,
  },
  vinylStatVal: {
    fontFamily: FontFamily.extrabold,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  vinylStatLbl: {
    fontFamily: FontFamily.medium,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
});
