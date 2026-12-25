import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import type { HomeBackgroundStyle } from '@/types/music';

// ─── Procedural Geometry Helpers (memoized once, zero per-frame JS work) ───

interface ParticleNode {
  x: number;
  y: number;
  r: number;
  alpha: number;
  colorIdx: 0 | 1 | 2;
}

interface ParticleEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number;
  colorIdx: 0 | 1 | 2;
}

function hash01(seed: number): number {
  const n = ((seed * 2654435761) >>> 0) % 10000;
  return n / 10000;
}

/**
 * Generates a two-layer constellation field inspired by YumaPlayer's
 * `ParticlesBackground.kt` — varied particle sizes with subtle connecting edges.
 */
function buildConstellation(
  count: number,
  seedOffset: number,
  maxDist: number
): { nodes: ParticleNode[]; edges: ParticleEdge[] } {
  const nodes: ParticleNode[] = [];
  for (let i = 0; i < count; i += 1) {
    const h1 = hash01(i + seedOffset * 13);
    const h2 = hash01(i * 3 + seedOffset * 29 + 7);
    const h3 = hash01(i * 7 + seedOffset * 53 + 19);
    const r = h3 < 0.6 ? 0.55 + h3 * 0.65 : h3 < 0.9 ? 1.0 + h3 * 0.7 : 1.55 + h3 * 0.7;
    nodes.push({
      x: h1 * 92 + 4,
      y: h2 * 92 + 4,
      r,
      alpha: 0.22 + h3 * 0.42,
      colorIdx: (i % 3) as 0 | 1 | 2,
    });
  }
  const edges: ParticleEdge[] = [];
  const maxDistSq = maxDist * maxDist;
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= maxDistSq) {
        const strength = 1 - Math.sqrt(dSq) / maxDist;
        edges.push({
          x1: nodes[i].x,
          y1: nodes[i].y,
          x2: nodes[j].x,
          y2: nodes[j].y,
          alpha: strength * 0.22,
          colorIdx: nodes[i].colorIdx,
        });
      }
    }
  }
  return { nodes, edges };
}

/**
 * Generates a 3D perspective-projected triangular wireframe mesh inspired by
 * YumaPlayer's `MeshBackground.kt` (two static parallax layers animated on UI thread).
 */
function buildWireframeMesh(
  rows: number,
  cols: number,
  phaseShift: number
): Array<{ d: string; colorIdx: 0 | 1 | 2; alpha: number }> {
  const pts: Array<{ x: number; y: number; depth: number }> = [];
  const cameraZ = 1.85;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const bx = c / (cols - 1);
      const by = r / (rows - 1);
      const wave =
        Math.sin(bx * Math.PI * 2.1 + phaseShift) * 0.08 +
        Math.cos(by * Math.PI * 2.4 + phaseShift * 1.3) * 0.09;
      const nx = (bx - 0.5) * 2.4;
      const ny = (by - 0.5) * 2.2;
      const nz = wave;
      const p = cameraZ / (cameraZ - nz);
      pts.push({
        x: nx * p * 54 + 50,
        y: ny * p * 54 + 50,
        depth: (nz + 0.2) / 0.4,
      });
    }
  }
  const tris: Array<{ d: string; colorIdx: 0 | 1 | 2; alpha: number }> = [];
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const i = r * cols + c;
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + cols];
      const p4 = pts[i + cols + 1];
      const alpha = Math.max(0.08, Math.min(0.24, 0.1 + p1.depth * 0.08));
      const colorIdx = ((r + c) % 3) as 0 | 1 | 2;
      tris.push({
        d: `M${p1.x.toFixed(1)},${p1.y.toFixed(1)} L${p2.x.toFixed(1)},${p2.y.toFixed(1)} L${p3.x.toFixed(1)},${p3.y.toFixed(1)} Z`,
        colorIdx,
        alpha,
      });
      tris.push({
        d: `M${p2.x.toFixed(1)},${p2.y.toFixed(1)} L${p4.x.toFixed(1)},${p4.y.toFixed(1)} L${p3.x.toFixed(1)},${p3.y.toFixed(1)} Z`,
        colorIdx: ((r + c + 1) % 3) as 0 | 1 | 2,
        alpha: alpha * 0.8,
      });
    }
  }
  return tris;
}

/** Soft SVG RadialGradient glow circle (zero hard edges). */
const SoftGlowLayer = React.memo(function SoftGlowLayer({
  id,
  color,
  coreAlpha,
  midAlpha,
  cx = '50%',
  cy = '50%',
  rx = '50%',
  ry = '50%',
}: {
  id: string;
  color: string;
  coreAlpha: number;
  midAlpha: number;
  cx?: string;
  cy?: string;
  rx?: string;
  ry?: string;
}) {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
      <Defs>
        <RadialGradient id={id} cx={cx} cy={cy} rx={rx} ry={ry}>
          <Stop offset="0" stopColor={color} stopOpacity={coreAlpha} />
          <Stop offset="0.38" stopColor={color} stopOpacity={midAlpha} />
          <Stop offset="0.72" stopColor={color} stopOpacity={midAlpha * 0.28} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill={`url(#${id})`} />
    </Svg>
  );
});

export interface AnimatedHomeBackgroundProps {
  variant?: HomeBackgroundStyle;
  isPlaying?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * YumaPlayer-inspired UI-thread ambient background engine:
 * - `solid`     : Pure flat background (0 GPU cost)
 * - `aurora`    : Soft multi-stop flowing light curtains + twinkling dust
 * - `mesh`      : Perspective-projected triangular wireframe mesh (2 breathing layers)
 * - `lava`      : Soft radial metaball wax blobs climbing & stretching (no hard edges)
 * - `particles` : Constellation field with connecting lines between nearby nodes
 *
 * All variants include Yuma's subtle top ambient radial glow (`HomePremiumBackground`)
 * and pause automatically when app backgrounds or `reduceMotion` is enabled.
 */
export const AnimatedHomeBackground = React.memo(function AnimatedHomeBackground({
  variant,
  isPlaying = true,
  style,
}: AnimatedHomeBackgroundProps) {
  const { palette, appearance } = useTheme();
  const activeVariant = variant ?? appearance.homeBackground;
  const clockA = useSharedValue(0);
  const clockB = useSharedValue(0);
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  const shouldAnimate = activeVariant !== 'solid' && !appearance.reduceMotion && appActive;

  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(clockA);
      cancelAnimation(clockB);
      return;
    }
    const baseMs = isPlaying ? 16000 : 26000;
    clockA.value = withRepeat(
      withTiming(Math.PI * 2, { duration: baseMs, easing: Easing.linear }),
      -1,
      false
    );
    clockB.value = withRepeat(
      withTiming(Math.PI * 2, { duration: Math.round(baseMs * 1.47), easing: Easing.linear }),
      -1,
      false
    );
    return () => {
      cancelAnimation(clockA);
      cancelAnimation(clockB);
    };
  }, [shouldAnimate, isPlaying, clockA, clockB]);

  // Precomputed geometry (memoized once per mount)
  const constellationA = useMemo(
    () => buildConstellation(Platform.OS === 'android' ? 18 : 24, 1, 28),
    []
  );
  const constellationB = useMemo(
    () => buildConstellation(Platform.OS === 'android' ? 14 : 18, 7, 30),
    []
  );
  const meshTrisA = useMemo(() => buildWireframeMesh(7, 6, 0.4), []);
  const meshTrisB = useMemo(() => buildWireframeMesh(6, 5, 2.1), []);
  const auroraDust = useMemo(
    () =>
      Array.from({ length: Platform.OS === 'android' ? 18 : 26 }).map((_, i) => ({
        x: hash01(i * 11 + 3) * 94 + 3,
        y: hash01(i * 17 + 19) * 86 + 4,
        r: 0.35 + hash01(i * 23 + 5) * 0.65,
        alpha: 0.16 + hash01(i * 31 + 13) * 0.34,
      })),
    []
  );

  // Smooth UI-thread animated transforms
  const curtain1Style = useAnimatedStyle(() => ({
    opacity: 0.72 + 0.28 * Math.sin(clockA.value),
    transform: [
      { translateX: Math.sin(clockA.value) * 32 },
      { translateY: Math.cos(clockB.value) * 18 },
      { rotate: `${-16 + Math.sin(clockA.value) * 7}deg` },
      { scaleX: 1 + 0.12 * Math.sin(clockB.value) },
    ],
  }));

  const curtain2Style = useAnimatedStyle(() => ({
    opacity: 0.6 + 0.3 * Math.cos(clockB.value),
    transform: [
      { translateX: Math.cos(clockB.value + 1.4) * 38 },
      { translateY: Math.sin(clockA.value + 0.8) * 22 },
      { rotate: `${18 + Math.cos(clockB.value) * 8}deg` },
      { scaleY: 1 + 0.14 * Math.cos(clockA.value) },
    ],
  }));

  const curtain3Style = useAnimatedStyle(() => ({
    opacity: 0.5 + 0.25 * Math.sin(clockA.value + 2.2),
    transform: [
      { translateX: Math.sin(clockB.value + 2.6) * 28 },
      { translateY: Math.cos(clockA.value + 1.9) * 24 },
      { scale: 1 + 0.1 * Math.sin(clockA.value + 1.1) },
    ],
  }));

  const lava1Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.sin(clockA.value) * 36 },
      { translateY: Math.cos(clockA.value) * 120 },
      { scaleX: 1 + 0.08 * Math.sin(clockB.value) },
      { scaleY: 1 + 0.22 * Math.abs(Math.sin(clockA.value)) },
    ],
  }));

  const lava2Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.cos(clockB.value + 1.8) * 44 },
      { translateY: Math.sin(clockB.value + 0.6) * -130 },
      { scaleX: 1 + 0.1 * Math.cos(clockA.value) },
      { scaleY: 1 + 0.24 * Math.abs(Math.cos(clockB.value)) },
    ],
  }));

  const lava3Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.sin(clockB.value + 3.4) * 32 },
      { translateY: Math.cos(clockA.value + 2.1) * 95 },
      { scale: 1 + 0.14 * Math.sin(clockB.value + 0.7) },
    ],
  }));

  const lava4Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.cos(clockA.value + 4.1) * 28 },
      { translateY: Math.sin(clockA.value + 3.0) * -85 },
      { scaleY: 1 + 0.18 * Math.abs(Math.sin(clockB.value)) },
    ],
  }));

  const meshLayer1Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.sin(clockA.value) * 14 },
      { translateY: Math.cos(clockA.value) * 10 },
      { scale: 1.08 + 0.045 * Math.sin(clockB.value) },
      { rotate: `${Math.sin(clockA.value) * 1.8}deg` },
    ],
  }));

  const meshLayer2Style = useAnimatedStyle(() => ({
    opacity: 0.5 + 0.35 * Math.sin(clockB.value),
    transform: [
      { translateX: Math.cos(clockB.value) * -16 },
      { translateY: Math.sin(clockB.value) * 12 },
      { scale: 1.12 + 0.05 * Math.cos(clockA.value) },
      { rotate: `${Math.cos(clockB.value) * -2.2}deg` },
    ],
  }));

  const particleLayer1Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.sin(clockA.value) * 18 },
      { translateY: Math.cos(clockA.value) * 22 },
      { rotate: `${Math.sin(clockA.value) * 2.5}deg` },
    ],
  }));

  const particleLayer2Style = useAnimatedStyle(() => ({
    opacity: 0.65 + 0.35 * Math.sin(clockB.value),
    transform: [
      { translateX: Math.cos(clockB.value) * -20 },
      { translateY: Math.sin(clockB.value) * 18 },
      { scale: 1.03 + 0.04 * Math.sin(clockA.value) },
    ],
  }));

  const triColors = [palette.primary, palette.secondary, palette.tertiary];
  const strength = palette.pureBlack ? 0.85 : palette.isDark ? 1.0 : 0.72;

  if (activeVariant === 'solid') {
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: palette.background },
          style,
        ]}
      />
    );
  }

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        styles.container,
        { backgroundColor: palette.background },
        style,
      ]}
    >
      {/* Subtle base vertical wash */}
      <LinearGradient
        colors={palette.gradientStops}
        locations={[0, 0.45, 1]}
        start={{ x: 0.25, y: 0 }}
        end={{ x: 0.75, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Yuma HomePremiumBackground soft top radial halo (gives instant depth) */}
      <View style={styles.topGlowWrap}>
        <SoftGlowLayer
          id="topHalo"
          color={palette.primary}
          coreAlpha={0.22 * strength}
          midAlpha={0.1 * strength}
          cx="50%"
          cy="14%"
          rx="62%"
          ry="48%"
        />
      </View>

      {activeVariant === 'aurora' ? (
        <>
          <Animated.View style={[styles.auroraRibbonA, curtain1Style]}>
            <SoftGlowLayer
              id="auroraA"
              color={palette.primary}
              coreAlpha={0.34 * strength}
              midAlpha={0.15 * strength}
              rx="48%"
              ry="46%"
            />
          </Animated.View>
          <Animated.View style={[styles.auroraRibbonB, curtain2Style]}>
            <SoftGlowLayer
              id="auroraB"
              color={palette.secondary}
              coreAlpha={0.3 * strength}
              midAlpha={0.13 * strength}
              rx="46%"
              ry="48%"
            />
          </Animated.View>
          <Animated.View style={[styles.auroraRibbonC, curtain3Style]}>
            <SoftGlowLayer
              id="auroraC"
              color={palette.tertiary}
              coreAlpha={0.24 * strength}
              midAlpha={0.1 * strength}
              rx="48%"
              ry="46%"
            />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, particleLayer2Style]}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
              {auroraDust.map((d, i) => (
                <Circle
                  key={i}
                  cx={d.x}
                  cy={d.y}
                  r={d.r}
                  fill={i % 3 === 0 ? palette.primary : palette.onSurface}
                  fillOpacity={d.alpha * strength}
                />
              ))}
            </Svg>
          </Animated.View>
        </>
      ) : null}

      {activeVariant === 'mesh' ? (
        <>
          <Animated.View style={[StyleSheet.absoluteFill, meshLayer1Style]}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
              {meshTrisA.map((tri, i) => (
                <Path
                  key={i}
                  d={tri.d}
                  fill="none"
                  stroke={triColors[tri.colorIdx]}
                  strokeWidth={0.32}
                  strokeOpacity={tri.alpha * strength * 1.45}
                />
              ))}
            </Svg>
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, meshLayer2Style]}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
              {meshTrisB.map((tri, i) => (
                <Path
                  key={i}
                  d={tri.d}
                  fill="none"
                  stroke={triColors[tri.colorIdx]}
                  strokeWidth={0.26}
                  strokeOpacity={tri.alpha * strength * 1.2}
                />
              ))}
            </Svg>
          </Animated.View>
        </>
      ) : null}

      {activeVariant === 'lava' ? (
        <>
          <Animated.View style={[styles.lavaGlowA, lava1Style]}>
            <SoftGlowLayer
              id="lavaA"
              color={palette.primary}
              coreAlpha={0.36 * strength}
              midAlpha={0.18 * strength}
            />
          </Animated.View>
          <Animated.View style={[styles.lavaGlowB, lava2Style]}>
            <SoftGlowLayer
              id="lavaB"
              color={palette.secondary}
              coreAlpha={0.32 * strength}
              midAlpha={0.15 * strength}
            />
          </Animated.View>
          <Animated.View style={[styles.lavaGlowC, lava3Style]}>
            <SoftGlowLayer
              id="lavaC"
              color={palette.tertiary}
              coreAlpha={0.26 * strength}
              midAlpha={0.12 * strength}
            />
          </Animated.View>
          <Animated.View style={[styles.lavaGlowD, lava4Style]}>
            <SoftGlowLayer
              id="lavaD"
              color={palette.primary}
              coreAlpha={0.22 * strength}
              midAlpha={0.1 * strength}
            />
          </Animated.View>
        </>
      ) : null}

      {activeVariant === 'particles' ? (
        <>
          <Animated.View style={[StyleSheet.absoluteFill, particleLayer1Style]}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
              {constellationA.edges.map((e, i) => (
                <Line
                  key={`ea${i}`}
                  x1={e.x1}
                  y1={e.y1}
                  x2={e.x2}
                  y2={e.y2}
                  stroke={triColors[e.colorIdx]}
                  strokeWidth={0.2}
                  strokeOpacity={e.alpha * strength * 1.4}
                />
              ))}
              {constellationA.nodes.map((n, i) => (
                <Circle
                  key={`na${i}`}
                  cx={n.x}
                  cy={n.y}
                  r={n.r}
                  fill={triColors[n.colorIdx]}
                  fillOpacity={n.alpha * strength}
                />
              ))}
            </Svg>
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, particleLayer2Style]}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
              {constellationB.edges.map((e, i) => (
                <Line
                  key={`eb${i}`}
                  x1={e.x1}
                  y1={e.y1}
                  x2={e.x2}
                  y2={e.y2}
                  stroke={hexToRgba(palette.onSurface, 0.55)}
                  strokeWidth={0.16}
                  strokeOpacity={e.alpha * strength}
                />
              ))}
              {constellationB.nodes.map((n, i) => (
                <Circle
                  key={`nb${i}`}
                  cx={n.x}
                  cy={n.y}
                  r={n.r * 0.85}
                  fill={palette.onSurface}
                  fillOpacity={n.alpha * strength * 0.72}
                />
              ))}
            </Svg>
          </Animated.View>
        </>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  topGlowWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '62%',
  },
  auroraRibbonA: {
    position: 'absolute',
    top: -120,
    left: '-28%',
    width: '125%',
    height: 460,
  },
  auroraRibbonB: {
    position: 'absolute',
    top: 10,
    right: '-30%',
    width: '115%',
    height: 520,
  },
  auroraRibbonC: {
    position: 'absolute',
    top: '32%',
    left: '-18%',
    width: '120%',
    height: 420,
  },
  lavaGlowA: {
    position: 'absolute',
    top: '8%',
    left: '-22%',
    width: 380,
    height: 380,
  },
  lavaGlowB: {
    position: 'absolute',
    top: '34%',
    right: '-24%',
    width: 360,
    height: 360,
  },
  lavaGlowC: {
    position: 'absolute',
    bottom: '8%',
    left: '6%',
    width: 320,
    height: 320,
  },
  lavaGlowD: {
    position: 'absolute',
    top: '56%',
    left: '-16%',
    width: 280,
    height: 280,
  },
});
