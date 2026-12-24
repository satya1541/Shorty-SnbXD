import React, { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';

export type YumaArcLoaderSize = 'xs' | 'sm' | 'md' | 'lg' | number;

const SIZE_MAP: Record<'xs' | 'sm' | 'md' | 'lg', number> = {
  xs: 12,
  sm: 18,
  md: 26,
  lg: 38,
};

export interface YumaArcLoaderProps {
  size?: YumaArcLoaderSize;
  color?: string;
  trackColor?: string;
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Unified YDS 2.2 UI-thread SVG arc loader.
 * Replaces system `ActivityIndicator` across Shorty with a smooth rotating arc
 * and faint track ring that respects Reduce Motion.
 */
export const YumaArcLoader = React.memo(function YumaArcLoader({
  size = 'sm',
  color,
  trackColor,
  strokeWidth,
  style,
}: YumaArcLoaderProps) {
  const { palette, appearance } = useTheme();
  const px = typeof size === 'number' ? size : SIZE_MAP[size];
  const stroke = strokeWidth ?? Math.max(1.8, Math.min(3.5, Math.round(px * 0.1 * 10) / 10));
  const resolvedColor = color ?? palette.primary;
  const resolvedTrack = trackColor ?? hexToRgba(resolvedColor, 0.2);

  const radius = Math.max(1, (px - stroke) / 2);
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.28;

  const rot = useSharedValue(0);

  useEffect(() => {
    if (appearance.reduceMotion) {
      cancelAnimation(rot);
      rot.value = 0;
      return;
    }
    rot.value = withRepeat(
      withTiming(360, { duration: 840, easing: Easing.linear }),
      -1,
      false
    );
    return () => {
      cancelAnimation(rot);
    };
  }, [appearance.reduceMotion, rot]);

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rot.value}deg` }],
  }));

  return (
    <View
      accessibilityRole="progressbar"
      style={[styles.wrap, { width: px, height: px }, style]}
    >
      <Animated.View style={[styles.wrap, { width: px, height: px }, spinStyle]}>
        <Svg width={px} height={px} viewBox={`0 0 ${px} ${px}`}>
          <Circle
            cx={px / 2}
            cy={px / 2}
            r={radius}
            stroke={resolvedTrack}
            strokeWidth={stroke}
            fill="none"
          />
          <Circle
            cx={px / 2}
            cy={px / 2}
            r={radius}
            stroke={resolvedColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
            fill="none"
          />
        </Svg>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
