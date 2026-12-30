/**
 * Exact YumaPlayer Stardust Progress Bar (`PlayerProgressSlider.kt`) rendered
 * in a single GPU Skia `Canvas` pass with Reanimated UI-thread animation.
 *
 * Features ported 1:1 from YumaPlayer:
 * - Track height smoothly expands `10dp -> 15dp` (250ms) when pressed/dragged
 * - 3-stop luminance-adjusted horizontal gradient (bright covers never blow out)
 * - 500ms smooth accent color crossfade when switching songs
 * - 48 seeded 2D-drifting, twinkling, radius-pulsing particles with capsule edge fade
 * - Two-layer radial glow playhead tip (soft halo + crisp white core)
 * - 4 pause guards (0% CPU/GPU when not watching):
 *   1. App in background (`AppState !== 'active'`)
 *   2. Full player collapsed (`!isExpanded`)
 *   3. Playback paused (`!isPlaying`)
 *   4. Reduce Motion enabled (`reduceMotion`)
 */

import {
  Canvas,
  Circle,
  Group,
  LinearGradient,
  RadialGradient,
  RoundedRect,
  rect,
  rrect,
  vec,
} from '@shopify/react-native-skia';
import React, { useEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import {
  Easing,
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { hexToRgb } from '@/theme/palette';

const PARTICLE_COUNT = 48;
const REST_HEIGHT = 10;
const ACTIVE_HEIGHT = 15;
const TWO_PI = Math.PI * 2;
const CLOCK_LOOP_SECONDS = 120; // Long seamless period for particle drift & twinkle

interface StardustSeed {
  normX: number;
  normY: number;
  vx: number;
  vy: number;
  radiusScale: number;
  alpha: number;
  phase: number;
  twinkleSpeed: number;
}

function createSeeds(count: number): StardustSeed[] {
  let state = 42;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const out: StardustSeed[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push({
      normX: next(),
      normY: next(),
      vx: (next() - 0.5) * 0.08,
      vy: (next() - 0.5) * 0.22,
      radiusScale: 0.55 + next() * 0.85,
      alpha: 0.3 + next() * 0.65,
      phase: next() * TWO_PI,
      twinkleSpeed: 1.8 + next() * 2.8,
    });
  }
  return out;
}

const SEEDS = createSeeds(PARTICLE_COUNT);

function toRgbByte(v: number): number {
  'worklet';
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbString(r: number, g: number, b: number, a: number = 1): string {
  'worklet';
  return `rgba(${toRgbByte(r)}, ${toRgbByte(g)}, ${toRgbByte(b)}, ${a})`;
}

function computeGradientStops(r: number, g: number, b: number): [string, string, string] {
  'worklet';
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const lum = 0.2126 * rn + 0.7152 * gn + 0.0722 * bn;
  const brightExcess = Math.max(0, Math.min(1, (lum - 0.45) / 0.55));
  const startMul = 0.45 - brightExcess * 0.17;
  const midMul = 1 - brightExcess * 0.48;
  const endMul = 1 - brightExcess * 0.42;
  const whiteMix = 0.08 * (1 - brightExcess);

  const s0 = rgbString(r * startMul, g * startMul, b * startMul);
  const s1 = rgbString(r * midMul, g * midMul, b * midMul);
  const er = r * endMul;
  const eg = g * endMul;
  const eb = b * endMul;
  const s2 = rgbString(
    er + (255 - er) * whiteMix,
    eg + (255 - eg) * whiteMix,
    eb + (255 - eb) * whiteMix
  );
  return [s0, s1, s2];
}

interface SkiaStarProps {
  seed: StardustSeed;
  width: number;
  containerHeight: number;
  ratioSV: SharedValue<number>;
  trackHeightSV: SharedValue<number>;
  timeSecSV: SharedValue<number>;
}

const SkiaStar = React.memo(function SkiaStar({
  seed,
  width,
  containerHeight,
  ratioSV,
  trackHeightSV,
  timeSecSV,
}: SkiaStarProps) {
  const cx = useDerivedValue(() => {
    const t = timeSecSV.value;
    const raw = (seed.normX + seed.vx * t) % 1;
    const nx = raw < 0 ? raw + 1 : raw;
    return nx * width;
  }, [seed, width]);

  const cy = useDerivedValue(() => {
    const th = trackHeightSV.value;
    const top = (containerHeight - th) / 2;
    const t = timeSecSV.value;
    const raw = (seed.normY + seed.vy * t) % 1;
    const ny = raw < 0 ? raw + 1 : raw;
    return top + ny * th;
  }, [containerHeight, seed]);

  const r = useDerivedValue(() => {
    const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(seed.phase + seed.twinkleSpeed * timeSecSV.value));
    return 1.4 * seed.radiusScale * (0.85 + 0.25 * twinkle);
  }, [seed]);

  const opacity = useDerivedValue(() => {
    const frac = Math.max(0, Math.min(1, ratioSV.value));
    const fillW = width * frac;
    const particleReveal = Math.max(0, Math.min(1, (frac - 0.04) / 0.25));
    if (particleReveal <= 0 || fillW <= 0.5) return 0;

    const t = timeSecSV.value;
    const rawX = (seed.normX + seed.vx * t) % 1;
    const nx = rawX < 0 ? rawX + 1 : rawX;
    const px = nx * width;
    if (px <= 0 || px >= fillW) return 0;

    const rawY = (seed.normY + seed.vy * t) % 1;
    const ny = rawY < 0 ? rawY + 1 : rawY;

    const th = trackHeightSV.value;
    const fadePx = th * 1.2;
    const leftFade = Math.max(0, Math.min(1, px / fadePx));
    const rightFade = Math.max(0, Math.min(1, (fillW - px) / fadePx));
    const yFade = Math.max(0, Math.min(1, ny / 0.2)) * Math.max(0, Math.min(1, (1 - ny) / 0.2));
    const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(seed.phase + seed.twinkleSpeed * t));
    return seed.alpha * 0.85 * particleReveal * leftFade * rightFade * yFade * twinkle;
  }, [seed, width]);

  return <Circle cx={cx} cy={cy} r={r} color="#FFFFFF" opacity={opacity} />;
});

export interface YumaSkiaStardustBarProps {
  width: number;
  containerHeight?: number;
  ratioSV: SharedValue<number>;
  isInteracting: boolean;
  isPlaying: boolean;
  isExpanded: boolean;
  reduceMotion: boolean;
  accentColor: string;
  inactiveColor: string;
  /** Optional crossfade/transition start fraction (0..1). Values >= 0.999 hide the marker. */
  markerFraction?: number;
}

export function YumaSkiaStardustBar({
  width,
  containerHeight = 28,
  ratioSV,
  isInteracting,
  isPlaying,
  isExpanded,
  reduceMotion,
  accentColor,
  inactiveColor,
  markerFraction = 1,
}: YumaSkiaStardustBarProps) {
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  const targetRgb = useMemo(() => hexToRgb(accentColor), [accentColor]);
  const rSV = useSharedValue(targetRgb.r);
  const gSV = useSharedValue(targetRgb.g);
  const bSV = useSharedValue(targetRgb.b);
  const trackHeightSV = useSharedValue(REST_HEIGHT);
  const timeSecSV = useSharedValue(0);

  // 500ms smooth accent color crossfade on song skip
  useEffect(() => {
    if (reduceMotion) {
      rSV.value = targetRgb.r;
      gSV.value = targetRgb.g;
      bSV.value = targetRgb.b;
      return;
    }
    rSV.value = withTiming(targetRgb.r, { duration: 500, easing: Easing.inOut(Easing.ease) });
    gSV.value = withTiming(targetRgb.g, { duration: 500, easing: Easing.inOut(Easing.ease) });
    bSV.value = withTiming(targetRgb.b, { duration: 500, easing: Easing.inOut(Easing.ease) });
  }, [bSV, gSV, rSV, reduceMotion, targetRgb.b, targetRgb.g, targetRgb.r]);

  // 250ms tactile press-to-thicken morph (10dp -> 15dp)
  useEffect(() => {
    const targetH = isInteracting ? ACTIVE_HEIGHT : REST_HEIGHT;
    if (reduceMotion) {
      trackHeightSV.value = targetH;
      return;
    }
    trackHeightSV.value = withTiming(targetH, { duration: 250, easing: Easing.out(Easing.cubic) });
  }, [isInteracting, reduceMotion, trackHeightSV]);

  // 4 pause guards: background, collapsed, paused, reduceMotion
  const shouldAnimate = isAppActive && isExpanded && isPlaying && !reduceMotion;
  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(timeSecSV);
      return;
    }
    const start = timeSecSV.value % CLOCK_LOOP_SECONDS;
    timeSecSV.value = start;
    timeSecSV.value = withRepeat(
      withTiming(start + CLOCK_LOOP_SECONDS, {
        duration: CLOCK_LOOP_SECONDS * 1000,
        easing: Easing.linear,
      }),
      -1,
      false
    );
    return () => {
      cancelAnimation(timeSecSV);
    };
  }, [shouldAnimate, timeSecSV]);

  const trackTop = useDerivedValue(() => (containerHeight - trackHeightSV.value) / 2, [containerHeight]);
  const trackRadius = useDerivedValue(() => trackHeightSV.value / 2);
  const fillWidth = useDerivedValue(() => width * Math.max(0, Math.min(1, ratioSV.value)), [width]);

  const capsuleClip = useDerivedValue(() => {
    const th = trackHeightSV.value;
    const top = (containerHeight - th) / 2;
    return rrect(rect(0, top, Math.max(0, width), th), th / 2, th / 2);
  }, [containerHeight, width]);

  const gradientColors = useDerivedValue(() => computeGradientStops(rSV.value, gSV.value, bSV.value));

  const markerFracClamped = Math.max(0, Math.min(1, markerFraction));
  const markerStartSV = useSharedValue(markerFracClamped);
  useEffect(() => {
    if (reduceMotion) {
      markerStartSV.value = markerFracClamped;
      return;
    }
    markerStartSV.value = withTiming(markerFracClamped, {
      duration: 220,
      easing: Easing.linear,
    });
  }, [markerFracClamped, markerStartSV, reduceMotion]);

  const markerX = useDerivedValue(() => width * markerStartSV.value, [width]);
  const markerWidth = useDerivedValue(() => Math.max(0, width * (1 - markerStartSV.value)), [width]);
  const markerColor = useDerivedValue(() => rgbString(rSV.value, gSV.value, bSV.value, 0.45));

  const tipX = useDerivedValue(() => {
    const fw = width * Math.max(0, Math.min(1, ratioSV.value));
    return Math.max(0, fw - trackHeightSV.value * 0.5);
  }, [width]);

  const tipCenter = useDerivedValue(() => vec(tipX.value, containerHeight / 2), [containerHeight]);
  const glowRadius = useDerivedValue(() => trackHeightSV.value * 0.65);
  const coreRadius = useDerivedValue(() => trackHeightSV.value * 0.32);
  const tipOpacity = useDerivedValue(() => (fillWidth.value > 0.5 ? 1 : 0));

  if (width <= 0) {
    return <View style={[styles.placeholder, { height: containerHeight }]} />;
  }

  return (
    <Canvas pointerEvents="none" style={{ width, height: containerHeight }}>
      {/* Inactive capsule track */}
      <RoundedRect
        x={0}
        y={trackTop}
        width={width}
        height={trackHeightSV}
        r={trackRadius}
        color={inactiveColor}
      />

      {/* Upcoming crossfade / transition tail highlight (matches Yuma PlayerProgressSlider.kt) */}
      <RoundedRect
        x={markerX}
        y={trackTop}
        width={markerWidth}
        height={trackHeightSV}
        r={trackRadius}
        color={markerColor}
      />

      {/* Clipped active capsule with 3-stop gradient, 48 stars & two-layer glow tip */}
      <Group clip={capsuleClip}>
        <RoundedRect
          x={0}
          y={trackTop}
          width={fillWidth}
          height={trackHeightSV}
          r={trackRadius}
        >
          <LinearGradient
            start={vec(0, 0)}
            end={vec(width, 0)}
            colors={gradientColors}
            positions={[0, 0.6, 1]}
          />
        </RoundedRect>

        {SEEDS.map((seed, idx) => (
          <SkiaStar
            key={idx}
            seed={seed}
            width={width}
            containerHeight={containerHeight}
            ratioSV={ratioSV}
            trackHeightSV={trackHeightSV}
            timeSecSV={timeSecSV}
          />
        ))}

        {/* Two-layer radial glow playhead tip */}
        <Group opacity={tipOpacity}>
          <Circle c={tipCenter} r={glowRadius}>
            <RadialGradient
              c={tipCenter}
              r={glowRadius}
              colors={['rgba(255,255,255,0.28)', 'rgba(255,255,255,0)']}
            />
          </Circle>
          <Circle c={tipCenter} r={coreRadius} color="#FFFFFF" />
        </Group>
      </Group>
    </Canvas>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    width: '100%',
  },
});
