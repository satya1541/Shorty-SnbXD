import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useTheme } from '@/contexts/ThemeContext';
import type { SplashShape } from '@/types/music';

const SHORTY_SPLASH_BG = '#361047';
const SHORTY_ICON_ASSET = require('../../../assets/images/splash-icon.png');

export interface ConstellationSplashProps {
  visible: boolean;
  shape?: SplashShape;
  onFinish: () => void;
}

/**
 * Animated Shorty app icon splash screen displayed seamlessly over #361047.
 */
export function ConstellationSplash({
  visible,
  onFinish,
}: ConstellationSplashProps) {
  const { appearance } = useTheme();
  const [mounted, setMounted] = useState(visible);

  const logoScale = useSharedValue(0.92);
  const logoOpacity = useSharedValue(1);
  const overlayOpacity = useSharedValue(1);

  useEffect(() => {
    if (!visible) return;
    if (!appearance.splashAnimationEnabled || appearance.reduceMotion) {
      setMounted(false);
      onFinish();
      return;
    }

    setMounted(true);
    logoScale.value = 0.92;
    logoOpacity.value = 1;
    overlayOpacity.value = 1;

    logoScale.value = withSequence(
      withTiming(1.04, { duration: 420, easing: Easing.out(Easing.cubic) }),
      withTiming(1, { duration: 240, easing: Easing.out(Easing.quad) })
    );

    overlayOpacity.value = withDelay(
      760,
      withTiming(0, { duration: 300, easing: Easing.in(Easing.cubic) }, (finished) => {
        if (finished) {
          scheduleOnRN(setMounted, false);
          scheduleOnRN(onFinish);
        }
      })
    );
  }, [
    appearance.reduceMotion,
    appearance.splashAnimationEnabled,
    logoOpacity,
    logoScale,
    onFinish,
    overlayOpacity,
    visible,
  ]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const iconStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));

  if (!mounted) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        styles.overlay,
        { backgroundColor: SHORTY_SPLASH_BG },
        containerStyle,
      ]}
    >
      <Animated.View style={[styles.logoWrap, iconStyle]}>
        <Image
          source={SHORTY_ICON_ASSET}
          style={styles.logo}
          contentFit="contain"
          priority="high"
        />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoWrap: {
    width: 240,
    height: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: 220,
    height: 220,
  },
});
