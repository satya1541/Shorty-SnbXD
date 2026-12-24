import React, { useMemo } from 'react';
import {
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import {
  GlassAlphas,
  GlassBorderThickness,
  getSegmentRadii,
  type YumaSegmentPosition,
} from '@/theme/tokens';

export interface YumaGlassCardProps extends ViewProps {
  position?: YumaSegmentPosition;
  backgroundColor?: string;
  borderColor?: string;
  borderTopColor?: string;
  borderBottomColor?: string;
  borderTopAlpha?: number;
  borderBottomAlpha?: number;
  strokeWidth?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/**
 * YDS 2.2 static translucent glass card (NO backdrop blur, NO dividers, NO SVG overhead).
 * Uses native directional hairline borders with top-to-bottom specular alpha so lists
 * scroll at a locked 60–120 FPS on Android 12+ with zero `onLayout` double-renders.
 */
export const YumaGlassCard = React.memo(function YumaGlassCard({
  position = 'single',
  backgroundColor,
  borderColor,
  borderTopColor,
  borderBottomColor,
  borderTopAlpha,
  borderBottomAlpha,
  strokeWidth = GlassBorderThickness,
  borderRadius,
  style,
  children,
  ...rest
}: YumaGlassCardProps) {
  const { palette, isDark } = useTheme();

  const radii = useMemo(() => {
    if (borderRadius !== undefined) {
      return {
        borderTopLeftRadius: borderRadius,
        borderTopRightRadius: borderRadius,
        borderBottomRightRadius: borderRadius,
        borderBottomLeftRadius: borderRadius,
      };
    }
    return getSegmentRadii(position);
  }, [borderRadius, position]);

  const borderStyle = useMemo<ViewStyle>(() => {
    if (strokeWidth <= 0) return { borderWidth: 0 };
    const [defaultTopAlpha, defaultBottomAlpha] = GlassAlphas[position];
    const topAlpha = borderTopAlpha ?? defaultTopAlpha;
    const bottomAlpha = borderBottomAlpha ?? defaultBottomAlpha;
    const midAlpha = (topAlpha + bottomAlpha) * 0.5;
    const baseTop = borderTopColor ?? borderColor ?? (isDark ? '#FFFFFF' : '#141416');
    const baseBottom = borderBottomColor ?? borderColor ?? (isDark ? '#FFFFFF' : '#141416');

    return {
      borderWidth: strokeWidth,
      borderTopColor: hexToRgba(baseTop, topAlpha),
      borderBottomColor: hexToRgba(baseBottom, bottomAlpha),
      borderLeftColor: hexToRgba(baseTop, midAlpha),
      borderRightColor: hexToRgba(baseBottom, midAlpha),
    };
  }, [
    borderBottomAlpha,
    borderBottomColor,
    borderColor,
    borderTopAlpha,
    borderTopColor,
    isDark,
    position,
    strokeWidth,
  ]);

  return (
    <View
      {...rest}
      style={[
        styles.base,
        radii,
        borderStyle,
        { backgroundColor: backgroundColor ?? palette.glassBackground },
        style,
      ]}
    >
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    position: 'relative',
  },
});
