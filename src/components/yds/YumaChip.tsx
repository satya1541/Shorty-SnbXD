import React, { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';
import { ChipTokens, FontFamily, Motion } from '@/theme/tokens';

import { YumaPressable } from './YumaPressable';

export interface YumaChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  leadingIcon?: React.ReactNode;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/**
 * Expressive YDS pill filter chip.
 * Smoothly morphs corner radius (18 -> 12) and fills with `palette.primary` when selected,
 * matching YumaPlayer's `YumaChip.kt`.
 */
export function YumaChip({
  label,
  selected,
  onPress,
  leadingIcon,
  disabled = false,
  style,
  accessibilityLabel,
}: YumaChipProps) {
  const { palette, appearance } = useTheme();
  const progress = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    const target = selected ? 1 : 0;
    if (appearance.reduceMotion) {
      progress.value = target;
      return;
    }
    progress.value = withSpring(target, Motion.chipMorphSpring);
  }, [selected, appearance.reduceMotion, progress]);

  const containerStyle = useAnimatedStyle(() => {
    const borderRadius =
      ChipTokens.unselectedRadius +
      (ChipTokens.selectedRadius - ChipTokens.unselectedRadius) * progress.value;
    return {
      borderRadius,
      backgroundColor: interpolateColor(
        progress.value,
        [0, 1],
        [palette.glassBackground, palette.primary]
      ),
      borderColor: interpolateColor(
        progress.value,
        [0, 1],
        [palette.glassBorder, palette.primary]
      ),
    };
  });

  const textStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      progress.value,
      [0, 1],
      [palette.onSurfaceVariant, palette.onPrimary]
    ),
  }));

  return (
    <YumaPressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
      style={[disabled ? styles.disabled : null, style]}
    >
      <Animated.View style={[styles.chip, containerStyle]}>
        {leadingIcon ? <View style={styles.icon}>{leadingIcon}</View> : null}
        <Animated.Text
          numberOfLines={1}
          style={[
            styles.label,
            selected ? styles.labelSelected : styles.labelUnselected,
            textStyle,
          ]}
        >
          {label}
        </Animated.Text>
      </Animated.View>
    </YumaPressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    height: ChipTokens.height,
    paddingHorizontal: ChipTokens.paddingHorizontal,
    borderWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: ChipTokens.iconSpacing,
  },
  icon: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  label: {
    fontSize: 13.5,
    lineHeight: 18,
    letterSpacing: 0.1,
  },
  labelSelected: {
    fontFamily: FontFamily.semibold,
  },
  labelUnselected: {
    fontFamily: FontFamily.medium,
  },
  disabled: {
    opacity: 0.5,
  },
});
