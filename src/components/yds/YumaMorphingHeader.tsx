import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Music2 } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';

export type MorphingHeaderType = 'artist' | 'album' | 'playlist';

const HEADER_RATIO: Record<MorphingHeaderType, number> = {
  artist: 1.05,
  album: 0.92,
  playlist: 0.92,
};

const MID_SCALE: Record<MorphingHeaderType, number> = {
  artist: 0.68,
  album: 0.52,
  playlist: 0.52,
};

export interface YumaMorphingHeaderProps {
  imageUrl?: string | null;
  scrollY: SharedValue<number>;
  type?: MorphingHeaderType;
  collapseDistance?: number;
  loading?: boolean;
  children?: React.ReactNode;
}

/**
 * YumaPlayer YumaMorphingHeader.kt parity:
 * As `scrollY` increases, the full-bleed hero artwork morphs smoothly:
 * rectangle (`0%` radius) → rounded squircle (`18%`) → fading circle (`50%`)
 * receding upward into the status bar.
 */
export function YumaMorphingHeader({
  imageUrl,
  scrollY,
  type = 'album',
  collapseDistance = 280,
  loading = false,
  children,
}: YumaMorphingHeaderProps) {
  const { palette, appearance } = useTheme();
  const { width } = useWindowDimensions();
  const expandedHeight = Math.round(Math.min(440, Math.max(280, width * HEADER_RATIO[type])));
  const midScale = MID_SCALE[type];

  const artAnimStyle = useAnimatedStyle(() => {
    if (appearance.reduceMotion) {
      return { opacity: 1, transform: [{ scale: 1 }], borderRadius: 0 };
    }
    const f = Math.min(1, Math.max(0, scrollY.value / Math.max(1, collapseDistance)));
    const scale = interpolate(
      f,
      [0, 0.55, 1],
      [1, midScale, 0.16],
      Extrapolation.CLAMP
    );
    const translateY = interpolate(
      f,
      [0, 0.5, 1],
      [0, 12, -expandedHeight * 0.42],
      Extrapolation.CLAMP
    );
    const borderRadius = interpolate(
      f,
      [0, 0.5, 1],
      [0, expandedHeight * 0.14, expandedHeight * 0.5],
      Extrapolation.CLAMP
    );
    const opacity = interpolate(f, [0, 0.65, 1], [1, 0.92, 0], Extrapolation.CLAMP);

    return {
      opacity,
      borderRadius,
      transform: [{ translateY }, { scale }],
    };
  });

  const scrimAnimStyle = useAnimatedStyle(() => {
    const f = Math.min(1, Math.max(0, scrollY.value / Math.max(1, collapseDistance)));
    return {
      opacity: interpolate(f, [0, 0.55], [1, 0], Extrapolation.CLAMP),
    };
  });

  return (
    <View style={[styles.container, { height: expandedHeight }]}>
      <Animated.View
        style={[
          styles.artWrap,
          { backgroundColor: loading && !imageUrl ? 'transparent' : palette.surfaceContainerHigh },
          artAnimStyle,
        ]}
      >
        {imageUrl ? (
          <Image
            source={{ uri: upscaleThumbnailUrl(imageUrl, 1440) ?? imageUrl }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={220}
          />
        ) : loading ? null : (
          <View style={styles.fallback}>
            <Music2 size={64} color={palette.onSurfaceVariant} />
          </View>
        )}

        {imageUrl || !loading ? (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, scrimAnimStyle]}>
            <LinearGradient
              colors={[hexToRgba('#000000', 0.48), 'transparent']}
              locations={[0, 0.34]}
              style={StyleSheet.absoluteFill}
            />
            <LinearGradient
              colors={[
                hexToRgba(palette.background, 0),
                hexToRgba(palette.background, 0.42),
                hexToRgba(palette.background, 0.85),
                palette.background,
              ]}
              locations={[0.46, 0.72, 0.9, 1]}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        ) : null}
      </Animated.View>

      {children ? <View style={styles.overlay}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  artWrap: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
  },
});
