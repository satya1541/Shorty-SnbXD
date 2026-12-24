import React, { useCallback } from 'react';
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';
import { Motion } from '@/theme/tokens';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface YumaPressableProps extends Omit<PressableProps, 'style' | 'children'> {
  pressedScale?: number;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

const PRESS_DOWN_EASING = Easing.bezier(0.25, 0.1, 0.25, 1);

/**
 * Tactile UI-thread spring press wrapper (YDS 2.2: scale -> 0.96).
 * Respects `appearance.reduceMotion` and triggers a subtle light haptic tick.
 */
export function YumaPressable({
  pressedScale = Motion.pressScale,
  haptic = true,
  disabled,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  style,
  children,
  ...rest
}: YumaPressableProps) {
  const { appearance, haptics } = useTheme();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = useCallback(
    (event: GestureResponderEvent) => {
      if (!disabled) {
        if (appearance.reduceMotion) {
          scale.value = 1;
        } else {
          scale.value = withTiming(pressedScale, {
            duration: Motion.pressDownDurationMs,
            easing: PRESS_DOWN_EASING,
          });
        }
      }
      onPressIn?.(event);
    },
    [disabled, appearance.reduceMotion, pressedScale, scale, onPressIn]
  );

  const handlePressOut = useCallback(
    (event: GestureResponderEvent) => {
      if (appearance.reduceMotion) {
        scale.value = 1;
      } else {
        scale.value = withSpring(1, Motion.pressSpring);
      }
      onPressOut?.(event);
    },
    [appearance.reduceMotion, scale, onPressOut]
  );

  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      if (disabled) return;
      if (haptic) haptics.click();
      onPress?.(event);
    },
    [disabled, haptic, haptics, onPress]
  );

  const handleLongPress = useCallback(
    (event: GestureResponderEvent) => {
      if (disabled) return;
      if (haptic) haptics.longPress();
      onLongPress?.(event);
    },
    [disabled, haptic, haptics, onLongPress]
  );

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[animatedStyle, style]}
    >
      {children}
    </AnimatedPressable>
  );
}
