import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useState } from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { Radius, Spacing } from '@/theme/tokens';

import { getHeroCarouselHeight } from './HeroCarousel';

export interface ShimmerBoxProps {
  width?: number | `${number}%`;
  height: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

const SWEEP_DURATION_MS = 1280;

/**
 * Diagonal metallic sweep skeleton block running on the UI thread (Reanimated 4).
 * Uses `expo-linear-gradient` translated smoothly left -> right and respects Reduce Motion.
 */
export const ShimmerBox = React.memo(function ShimmerBox({
  width = '100%',
  height,
  borderRadius = Radius.sm,
  style,
}: ShimmerBoxProps) {
  const { palette, appearance } = useTheme();
  const [measuredWidth, setMeasuredWidth] = useState(
    typeof width === 'number' ? width : 260
  );
  const sweep = useSharedValue(0);

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const next = Math.round(e.nativeEvent.layout.width);
      if (next > 0 && Math.abs(next - measuredWidth) > 2) {
        setMeasuredWidth(next);
      }
    },
    [measuredWidth]
  );

  useEffect(() => {
    if (appearance.reduceMotion) {
      cancelAnimation(sweep);
      sweep.value = 0;
      return;
    }
    sweep.value = 0;
    sweep.value = withRepeat(
      withTiming(1, { duration: SWEEP_DURATION_MS, easing: Easing.inOut(Easing.cubic) }),
      -1,
      false
    );
    return () => {
      cancelAnimation(sweep);
    };
  }, [appearance.reduceMotion, sweep]);

  const bandWidth = Math.max(88, Math.round(measuredWidth * 0.65));

  const sweepStyle = useAnimatedStyle(() => {
    const startX = -bandWidth;
    const endX = measuredWidth + bandWidth * 0.2;
    return {
      transform: [{ translateX: startX + (endX - startX) * sweep.value }],
    };
  });

  const baseColor = palette.isDark
    ? hexToRgba(palette.onSurface, 0.075)
    : hexToRgba(palette.onSurface, 0.06);
  const highlightColor = palette.isDark
    ? 'rgba(255,255,255,0.115)'
    : 'rgba(255,255,255,0.68)';
  const midColor = palette.isDark
    ? 'rgba(255,255,255,0.035)'
    : 'rgba(255,255,255,0.22)';

  return (
    <View
      onLayout={typeof width === 'number' ? undefined : handleLayout}
      style={[
        styles.box,
        {
          width,
          height,
          borderRadius,
          backgroundColor: baseColor,
        },
        style,
      ]}
    >
      {!appearance.reduceMotion ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sweepBand,
            { width: bandWidth },
            sweepStyle,
          ]}
        >
          <LinearGradient
            colors={['transparent', midColor, highlightColor, midColor, 'transparent']}
            locations={[0, 0.25, 0.5, 0.75, 1]}
            start={{ x: 0, y: 0.2 }}
            end={{ x: 1, y: 0.8 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
    </View>
  );
});

export function ShimmerSongRows({ count = 5 }: { count?: number }) {
  return (
    <View style={styles.rows}>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={styles.songRow}>
          <ShimmerBox width={52} height={52} borderRadius={Radius.sm} />
          <View style={styles.songMeta}>
            <ShimmerBox width={i % 2 === 0 ? '72%' : '58%'} height={14} borderRadius={6} />
            <ShimmerBox width={i % 2 === 0 ? '48%' : '38%'} height={11} borderRadius={5} />
          </View>
          <ShimmerBox width={34} height={12} borderRadius={5} />
        </View>
      ))}
    </View>
  );
}

export function ShimmerMediaCarousel({ count = 4, size = 148 }: { count?: number; size?: number }) {
  return (
    <View style={styles.carousel}>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={[styles.mediaCard, { width: size }]}>
          <ShimmerBox width={size} height={size} borderRadius={Radius.md + 2} />
          <ShimmerBox width="82%" height={13} borderRadius={6} />
          <ShimmerBox width="56%" height={11} borderRadius={5} />
        </View>
      ))}
    </View>
  );
}

/**
 * Full-bleed Home Hero shimmer matching `HeroCarousel` height to avoid layout jump.
 */
export function ShimmerHeroCard() {
  const { width, height: windowHeight } = useWindowDimensions();
  const { palette } = useTheme();
  const heroHeight = getHeroCarouselHeight(width, windowHeight);

  return (
    <View style={[styles.heroEdge, { height: heroHeight }]}>
      <ShimmerBox
        width="100%"
        height={heroHeight}
        borderRadius={0}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={['transparent', hexToRgba(palette.background, 0.55), palette.background]}
        locations={[0.58, 0.86, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={styles.heroOverlay}>
        <ShimmerBox width={88} height={12} borderRadius={6} />
        <ShimmerBox width="68%" height={28} borderRadius={8} />
        <ShimmerBox width="44%" height={14} borderRadius={6} />
        <ShimmerBox width={104} height={36} borderRadius={18} style={{ marginTop: 6 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    overflow: 'hidden',
    position: 'relative',
  },
  sweepBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  rows: {
    gap: Spacing.xs,
  },
  songRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.sm + 2,
    gap: Spacing.sm + 4,
  },
  songMeta: {
    flex: 1,
    gap: 8,
  },
  carousel: {
    flexDirection: 'row',
    gap: Spacing.sm + 4,
    paddingHorizontal: Spacing.md,
  },
  mediaCard: {
    gap: 7,
  },
  heroEdge: {
    width: '100%',
    position: 'relative',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  heroOverlay: {
    paddingHorizontal: 20,
    paddingBottom: 28,
    gap: 10,
  },
});
