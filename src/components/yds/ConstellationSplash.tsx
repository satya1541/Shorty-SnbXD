import { Image } from 'expo-image';
import React, { useEffect } from 'react';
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
  const shouldShow =
    visible && appearance.splashAnimationEnabled && !appearance.reduceMotion;

  const logoScale = useSharedValue(0.92);
  const logoOpacity = useSharedValue(1);
  const overlayOpacity = useSharedValue(1);

  useEffect(() => {
    if (!visible) return;
    if (!shouldShow) {
      onFinish();
      return;
    }

    logoScale.set(0.92);
    logoOpacity.set(1);
    overlayOpacity.set(1);

    logoScale.set(
      withSequence(
        withTiming(1.04, { duration: 420, easing: Easing.out(Easing.cubic) }),
        withTiming(1, { duration: 240, easing: Easing.out(Easing.quad) })
      )
    );

    overlayOpacity.set(
      withDelay(
        760,
        withTiming(
          0,
          { duration: 300, easing: Easing.in(Easing.cubic) },
          (finished) => {
            if (finished) {
              scheduleOnRN(onFinish);
            }
          }
        )
      )
    );
  }, [logoOpacity, logoScale, onFinish, overlayOpacity, shouldShow, visible]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const iconStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));

  if (!shouldShow) return null;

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
