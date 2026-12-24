import React, { useEffect } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';

const REVEAL_DURATION_MS = 520;
const REVEAL_EASING = Easing.bezier(0.2, 0, 0, 1);
const seenKeys = new Set<string>();

export interface RevealOnAppearProps {
  revealKey: string;
  index?: number;
  delayMs?: number;
  distance?: number;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * YumaPlayer RevealOnAppear.kt parity:
 * Gently fades in and rises `20dp` (`520ms`, CubicBezier `[0.2, 0, 0, 1]`),
 * staggered by `min(index, 4) * 60ms`, played once per key.
 */
export function RevealOnAppear({
  revealKey,
  index = 0,
  delayMs,
  distance = 20,
  enabled = true,
  style,
  children,
}: RevealOnAppearProps) {
  const { appearance } = useTheme();
  const alreadySeen = seenKeys.has(revealKey);
  const shouldAnimate = enabled && !appearance.reduceMotion && !alreadySeen;
  const progress = useSharedValue(shouldAnimate ? 0 : 1);

  useEffect(() => {
    if (!shouldAnimate) {
      progress.value = 1;
      return;
    }
    seenKeys.add(revealKey);
    const delay = delayMs ?? Math.min(index, 4) * 60;
    progress.value = withDelay(
      delay,
      withTiming(1, { duration: REVEAL_DURATION_MS, easing: REVEAL_EASING })
    );
  }, [delayMs, index, progress, revealKey, shouldAnimate]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * distance }],
  }));

  if (!shouldAnimate && !style) {
    return <>{children}</>;
  }

  return <Animated.View style={[style, animStyle]}>{children}</Animated.View>;
}

/** Clears reveal history (e.g., on explicit pull-to-refresh). */
export function resetRevealSeenKeys(): void {
  seenKeys.clear();
}
