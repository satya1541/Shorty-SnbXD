import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import type { HomeBackgroundStyle } from '@/types/music';

interface ParticleSpec {
  leftPct: `${number}%`;
  topPct: `${number}%`;
  size: number;
  baseAlpha: number;
  driftY: number;
  driftX: number;
  phase: number;
}

function createParticles(count: number): ParticleSpec[] {
  const list: ParticleSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const h1 = ((i * 2654435761) >>> 0) % 1000 / 1000;
    const h2 = (((i + 17) * 2246822519) >>> 0) % 1000 / 1000;
    const h3 = (((i + 53) * 3266489917) >>> 0) % 1000 / 1000;
    list.push({
      leftPct: `${Math.round(h1 * 94 + 3)}%`,
      topPct: `${Math.round(h2 * 92 + 4)}%`,
      size: i % 5 === 0 ? 5.5 + h3 * 2.5 : 2.2 + h3 * 3.2,
      baseAlpha: i % 5 === 0 ? 0.14 + h2 * 0.18 : 0.22 + h2 * 0.34,
      driftY: 18 + h3 * 26,
      driftX: (h1 - 0.5) * 20,
      phase: h1 * Math.PI * 2,
    });
  }
  return list;
}

interface FloatingParticleProps {
  spec: ParticleSpec;
  clock: SharedValue<number>;
  color: string;
}

const FloatingParticle = React.memo(function FloatingParticle({ spec, clock, color }: FloatingParticleProps) {
  const style = useAnimatedStyle(() => {
    const t = clock.value + spec.phase;
    return {
      opacity: spec.baseAlpha * (0.65 + 0.35 * Math.sin(t * 2)),
      transform: [
        { translateX: Math.sin(t) * spec.driftX },
        { translateY: Math.cos(t * 0.8) * spec.driftY },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: spec.leftPct,
          top: spec.topPct,
          width: spec.size,
          height: spec.size,
          borderRadius: spec.size / 2,
          backgroundColor: color,
        },
        style,
      ]}
    />
  );
});

export interface AnimatedHomeBackgroundProps {
  variant?: HomeBackgroundStyle;
  isPlaying?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Subtle UI-thread animated canvas supporting all 5 Yuma/Shorty modes:
 * `solid` | `mesh` | `lava` | `particles` | `aurora`.
 * Respects `appearance.reduceMotion`.
 */
export const AnimatedHomeBackground = React.memo(function AnimatedHomeBackground({
  variant,
  isPlaying = true,
  style,
}: AnimatedHomeBackgroundProps) {
  const { palette, appearance } = useTheme();
  const activeVariant = variant ?? appearance.homeBackground;
  const clock = useSharedValue(0);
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
      cancelAnimation(clock);
      return;
    }
    const durationMs = isPlaying ? 14000 : 24000;
    clock.value = withRepeat(
      withTiming(Math.PI * 2, { duration: durationMs, easing: Easing.linear }),
      -1,
      false
    );
    return () => {
      cancelAnimation(clock);
    };
  }, [shouldAnimate, isPlaying, clock]);

  const orb1Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.cos(clock.value) * 34 },
      { translateY: Math.sin(clock.value) * 26 },
      { scale: 1 + 0.08 * Math.sin(clock.value) },
    ],
  }));

  const orb2Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.sin(clock.value + 2.1) * 38 },
      { translateY: Math.cos(clock.value * 0.9 + 1.4) * 30 },
      { scale: 1 + 0.1 * Math.cos(clock.value) },
    ],
  }));

  const orb3Style = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.cos(clock.value * 0.7 + 4.2) * 28 },
      { translateY: Math.sin(clock.value * 1.1 + 3.1) * 24 },
      { scale: 1 + 0.06 * Math.sin(clock.value + 1) },
    ],
  }));

  const particleCount = Platform.OS === 'android' ? 16 : 24;
  const particles = useMemo(() => createParticles(particleCount), [particleCount]);
  const blobAlpha = palette.pureBlack ? 0.16 : palette.isDark ? 0.22 : 0.14;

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
      <LinearGradient
        colors={palette.gradientStops}
        locations={[0, 0.45, 1]}
        start={{ x: 0.2, y: 0 }}
        end={{ x: 0.8, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {activeVariant === 'aurora' ? (
        <>
          <Animated.View
            style={[
              styles.auroraOrb,
              styles.auroraTopLeft,
              { backgroundColor: hexToRgba(palette.primary, blobAlpha) },
              orb1Style,
            ]}
          />
          <Animated.View
            style={[
              styles.auroraOrb,
              styles.auroraTopRight,
              { backgroundColor: hexToRgba(palette.secondary, blobAlpha * 0.85) },
              orb2Style,
            ]}
          />
          <Animated.View
            style={[
              styles.auroraOrb,
              styles.auroraCenter,
              { backgroundColor: hexToRgba(palette.tertiary, blobAlpha * 0.6) },
              orb3Style,
            ]}
          />
        </>
      ) : null}

      {activeVariant === 'mesh' ? (
        <>
          <Animated.View
            style={[
              styles.meshBlob,
              styles.meshTop,
              { backgroundColor: hexToRgba(palette.primary, blobAlpha * 0.95) },
              orb1Style,
            ]}
          />
          <Animated.View
            style={[
              styles.meshBlob,
              styles.meshMidRight,
              { backgroundColor: hexToRgba(palette.tertiary, blobAlpha * 0.78) },
              orb2Style,
            ]}
          />
          <Animated.View
            style={[
              styles.meshBlob,
              styles.meshBottomLeft,
              { backgroundColor: hexToRgba(palette.secondary, blobAlpha * 0.72) },
              orb3Style,
            ]}
          />
        </>
      ) : null}

      {activeVariant === 'lava' ? (
        <>
          <Animated.View
            style={[
              styles.lavaBlob,
              styles.lavaOne,
              { backgroundColor: hexToRgba(palette.primary, blobAlpha * 1.15) },
              orb1Style,
            ]}
          />
          <Animated.View
            style={[
              styles.lavaBlob,
              styles.lavaTwo,
              { backgroundColor: hexToRgba(palette.secondary, blobAlpha * 0.95) },
              orb2Style,
            ]}
          />
          <Animated.View
            style={[
              styles.lavaBlob,
              styles.lavaThree,
              { backgroundColor: hexToRgba(palette.tertiary, blobAlpha * 0.8) },
              orb3Style,
            ]}
          />
        </>
      ) : null}

      {activeVariant === 'particles' ? (
        <View
          pointerEvents="none"
          renderToHardwareTextureAndroid={Platform.OS === 'android'}
          style={StyleSheet.absoluteFill}
        >
          <Animated.View
            style={[
              styles.auroraOrb,
              styles.auroraTopLeft,
              { backgroundColor: hexToRgba(palette.primary, blobAlpha * 0.55) },
              orb1Style,
            ]}
          />
          {particles.map((spec, index) => (
            <FloatingParticle
              key={index}
              spec={spec}
              clock={clock}
              color={index % 3 === 0 ? palette.primary : palette.onSurface}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  auroraOrb: {
    position: 'absolute',
    width: 320,
    height: 320,
    borderRadius: 160,
  },
  auroraTopLeft: {
    top: -110,
    left: -90,
  },
  auroraTopRight: {
    top: -60,
    right: -130,
  },
  auroraCenter: {
    top: '28%',
    left: '14%',
    width: 280,
    height: 280,
    borderRadius: 140,
  },
  meshBlob: {
    position: 'absolute',
    width: 300,
    height: 240,
    borderRadius: 120,
  },
  meshTop: {
    top: -80,
    left: '10%',
  },
  meshMidRight: {
    top: '22%',
    right: -110,
  },
  meshBottomLeft: {
    bottom: -90,
    left: -100,
  },
  lavaBlob: {
    position: 'absolute',
    borderRadius: 9999,
  },
  lavaOne: {
    width: 240,
    height: 240,
    top: -50,
    left: -50,
  },
  lavaTwo: {
    width: 210,
    height: 210,
    top: '30%',
    right: -60,
  },
  lavaThree: {
    width: 260,
    height: 200,
    bottom: -70,
    left: '18%',
  },
});
