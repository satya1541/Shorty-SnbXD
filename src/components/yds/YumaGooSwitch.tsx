import { useCallback, useEffect, useId, useMemo } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { Motion, SwitchTokens } from '@/theme/tokens';

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface YumaGooSwitchProps {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  checkedTrackColor?: string;
  checkedThumbColor?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/**
 * Gooey trailing toggle switch ported from YumaPlayer's `YumaGooSwitch.kt`.
 * Uses a fast `lead` spring and elastic `trail` spring (dampingRatio 0.48,
 * stiffness 175) to stretch a liquid pinched bridge pill between thumbs.
 */
export function YumaGooSwitch({
  checked,
  onCheckedChange,
  disabled = false,
  checkedTrackColor,
  checkedThumbColor,
  style,
  accessibilityLabel,
}: YumaGooSwitchProps) {
  const { palette, appearance, haptics, isDark } = useTheme();
  const rawId = useId();
  const glowId = useMemo(() => `yds-goo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawId]);

  const width = SwitchTokens.width;
  const height = SwitchTokens.height;
  const cornerRadius = height / 2;
  const thumbRadius = (height - SwitchTokens.thumbInset * 2) / 2;
  const minX = height / 2;
  const maxX = width - height / 2;
  const centerY = height / 2;
  const travelDistance = Math.max(1, maxX - minX);
  const ledRadius = SwitchTokens.ledDotDiameter / 2;
  const alphaMul = disabled ? SwitchTokens.disabledAlpha : 1;

  const activeColor = checkedTrackColor ?? palette.primary;
  const uncheckedTrackHex = isDark ? 'rgba(243, 242, 245, 0.14)' : 'rgba(23, 23, 27, 0.12)';
  const checkedTrackRgba = hexToRgba(activeColor, SwitchTokens.checkedTrackAlpha);
  const uncheckedBorderHex = palette.outlineVariant;
  const checkedBorderRgba = hexToRgba(activeColor, SwitchTokens.checkedBorderAlpha);
  const uncheckedThumbHex = '#FFFFFF';
  const activeThumbHex = checkedThumbColor ?? activeColor;
  const uncheckedDotHex = 'rgba(0, 0, 0, 0.38)';

  const lead = useSharedValue(checked ? 1 : 0);
  const trail = useSharedValue(checked ? 1 : 0);
  const pressScale = useSharedValue(1);

  useEffect(() => {
    const target = checked ? 1 : 0;
    if (appearance.reduceMotion) {
      lead.value = target;
      trail.value = target;
      return;
    }
    lead.value = withSpring(target, Motion.snappySpring);
    trail.value = withSpring(target, Motion.gooTrailSpring);
  }, [checked, appearance.reduceMotion, lead, trail]);

  const handlePress = useCallback(() => {
    if (disabled || !onCheckedChange) return;
    const next = !checked;
    if (next) haptics.toggleOn();
    else haptics.toggleOff();
    onCheckedChange(next);
  }, [disabled, onCheckedChange, checked, haptics]);

  const handlePressIn = useCallback(() => {
    if (disabled || appearance.reduceMotion) return;
    pressScale.value = withSpring(Motion.switchPressScale, Motion.snappySpring);
  }, [disabled, appearance.reduceMotion, pressScale]);

  const handlePressOut = useCallback(() => {
    if (appearance.reduceMotion) {
      pressScale.value = 1;
      return;
    }
    pressScale.value = withSpring(1, Motion.pressSpring);
  }, [appearance.reduceMotion, pressScale]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
    opacity: alphaMul,
  }));

  const trackProps = useAnimatedProps(() => {
    const t = Math.min(1, Math.max(0, lead.value));
    return {
      fill: interpolateColor(t, [0, 1], [uncheckedTrackHex, checkedTrackRgba]),
      stroke: interpolateColor(t, [0, 1], [uncheckedBorderHex, checkedBorderRgba]),
    };
  });

  const bridgeProps = useAnimatedProps(() => {
    const leadX = minX + (maxX - minX) * lead.value;
    const trailX = minX + (maxX - minX) * trail.value;
    const distance = Math.abs(leadX - trailX);
    const t = Math.min(1, Math.max(0, lead.value));
    const fill = interpolateColor(t, [0, 1], [uncheckedThumbHex, activeThumbHex]);

    if (distance < 0.6) {
      return { d: '', fill };
    }

    const stretchRatio = Math.min(1, distance / travelDistance);
    const trailR = thumbRadius * (1 - 0.12 * stretchRatio);
    const leftX = Math.min(leadX, trailX);
    const rightX = Math.max(leadX, trailX);
    const leftR = leadX <= trailX ? thumbRadius : trailR;
    const rightR = leadX <= trailX ? trailR : thumbRadius;
    const midX = (leftX + rightX) / 2;
    const minR = Math.min(leftR, rightR);
    const pinch = thumbRadius * 0.3 * Math.min(1, distance / (thumbRadius * 2.4));

    const d = [
      `M ${leftX} ${centerY - leftR}`,
      `Q ${midX} ${centerY - minR + pinch} ${rightX} ${centerY - rightR}`,
      `L ${rightX} ${centerY + rightR}`,
      `Q ${midX} ${centerY + minR - pinch} ${leftX} ${centerY + leftR}`,
      'Z',
    ].join(' ');

    return { d, fill };
  });

  const trailCircleProps = useAnimatedProps(() => {
    const leadX = minX + (maxX - minX) * lead.value;
    const trailX = minX + (maxX - minX) * trail.value;
    const stretchRatio = Math.min(1, Math.abs(leadX - trailX) / travelDistance);
    const t = Math.min(1, Math.max(0, lead.value));
    return {
      cx: trailX,
      r: thumbRadius * (1 - 0.12 * stretchRatio),
      fill: interpolateColor(t, [0, 1], [uncheckedThumbHex, activeThumbHex]),
    };
  });

  const leadCircleProps = useAnimatedProps(() => {
    const leadX = minX + (maxX - minX) * lead.value;
    const t = Math.min(1, Math.max(0, lead.value));
    return {
      cx: leadX,
      fill: interpolateColor(t, [0, 1], [uncheckedThumbHex, activeThumbHex]),
    };
  });

  const glowCircleProps = useAnimatedProps(() => {
    const leadX = minX + (maxX - minX) * lead.value;
    const t = Math.min(1, Math.max(0, lead.value));
    return {
      cx: leadX,
      opacity: t,
    };
  });

  const dotProps = useAnimatedProps(() => {
    const leadX = minX + (maxX - minX) * lead.value;
    const t = Math.min(1, Math.max(0, lead.value));
    return {
      cx: leadX,
      fill: interpolateColor(t, [0, 1], [uncheckedDotHex, '#FFFFFF']),
    };
  });

  const svg = (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <Defs>
        <RadialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.35} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <AnimatedRect
        x={SwitchTokens.borderWidth / 2}
        y={SwitchTokens.borderWidth / 2}
        width={width - SwitchTokens.borderWidth}
        height={height - SwitchTokens.borderWidth}
        rx={cornerRadius}
        ry={cornerRadius}
        strokeWidth={SwitchTokens.borderWidth}
        animatedProps={trackProps}
      />
      <AnimatedPath animatedProps={bridgeProps} />
      <AnimatedCircle cy={centerY} r={thumbRadius} animatedProps={trailCircleProps} />
      <AnimatedCircle cy={centerY} r={thumbRadius} animatedProps={leadCircleProps} />
      <AnimatedCircle
        cy={centerY}
        r={thumbRadius}
        fill={`url(#${glowId})`}
        animatedProps={glowCircleProps}
      />
      <AnimatedCircle cy={centerY} r={ledRadius} animatedProps={dotProps} />
    </Svg>
  );

  if (!onCheckedChange) {
    return (
      <Animated.View style={[styles.container, containerStyle, style]}>
        {svg}
      </Animated.View>
    );
  }

  return (
    <AnimatedPressable
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked, disabled }}
      style={[styles.container, containerStyle, style]}
    >
      <View pointerEvents="none">{svg}</View>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  container: {
    width: SwitchTokens.width,
    height: SwitchTokens.height,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
