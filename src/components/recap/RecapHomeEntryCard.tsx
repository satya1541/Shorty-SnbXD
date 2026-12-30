/**
 * Compact dark Home entry card linking to `/recap`.
 * Features a subtle Reanimated rotating sweep-gradient border and
 * dismiss state persisted in AsyncStorage.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, Sparkles, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { songDao } from '@/db';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

const DISMISS_STORAGE_KEY = 'shorty_recap_card_dismissed_v1';

interface QuickPreview {
  minutes: number;
  plays: number;
}

export function RecapHomeEntryCard() {
  const { palette, haptics, appearance } = useTheme();
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<QuickPreview | null>(null);
  const [isFocused, setIsFocused] = useState(true);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const rotation = useSharedValue(0);

  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => {
        setIsFocused(false);
      };
    }, [])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const dismissed = await AsyncStorage.getItem(DISMISS_STORAGE_KEY);
        if (dismissed === '1' || !active) return;

        const stats = await songDao.getRecapQuickPreview(30);
        if (!active) return;
        if (stats.totalPlays > 0) {
          setPreview({
            minutes: stats.totalListeningMinutes,
            plays: stats.totalPlays,
          });
          setVisible(true);
        }
      } catch {
        // Hide card silently if storage or DB read fails
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!visible || !isFocused || !isAppActive || appearance.reduceMotion) {
      cancelAnimation(rotation);
      return;
    }
    rotation.value = withRepeat(
      withTiming(360, { duration: 7200, easing: Easing.linear }),
      -1,
      false
    );
    return () => {
      cancelAnimation(rotation);
    };
  }, [appearance.reduceMotion, isAppActive, isFocused, rotation, visible]);

  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const handleDismiss = useCallback(async () => {
    haptics.light();
    setVisible(false);
    try {
      await AsyncStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // Ignore persistence failure
    }
  }, [haptics]);

  const handleOpen = useCallback(() => {
    haptics.click();
    router.push('/recap');
  }, [haptics]);

  if (!visible || !preview) return null;

  return (
    <View style={styles.outerWrap}>
      <View style={styles.borderShell}>
        <Animated.View pointerEvents="none" style={[styles.sweepSpinner, sweepStyle]}>
          <LinearGradient
            colors={[
              palette.primary,
              palette.secondary,
              hexToRgba(palette.primary, 0.15),
              palette.tertiary,
              palette.primary,
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <YumaPressable
          onPress={handleOpen}
          pressedScale={0.98}
          style={[
            styles.card,
            { backgroundColor: '#121218' },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Open Your Recap"
        >
          <LinearGradient
            colors={[
              hexToRgba(palette.primary, 0.16),
              'rgba(18,18,24,0.92)',
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          <View
            style={[
              styles.iconBadge,
              { backgroundColor: hexToRgba(palette.primary, 0.22) },
            ]}
          >
            <Sparkles size={18} color={palette.primary} />
          </View>

          <View style={styles.copy}>
            <Text numberOfLines={1} style={styles.title}>
              Your Recap is ready
            </Text>
            <Text numberOfLines={1} style={styles.subtitle}>
              {preview.minutes.toLocaleString()} mins • {preview.plays.toLocaleString()} plays in the last 30 days
            </Text>
          </View>

          <ChevronRight size={18} color={palette.primary} />

          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              void handleDismiss();
            }}
            hitSlop={10}
            style={styles.dismissBtn}
            accessibilityRole="button"
            accessibilityLabel="Dismiss Recap card"
          >
            <X size={15} color="rgba(255,255,255,0.58)" />
          </Pressable>
        </YumaPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    paddingHorizontal: Spacing.md,
    marginBottom: Spacing.sm,
  },
  borderShell: {
    borderRadius: Radius.segmentOuter,
    padding: 1.5,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  sweepSpinner: {
    position: 'absolute',
    width: '220%',
    aspectRatio: 1,
    left: '-60%',
    top: '-260%',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.segmentOuter - 1.5,
    paddingVertical: 13,
    paddingLeft: 13,
    paddingRight: 10,
    gap: 11,
    overflow: 'hidden',
  },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontFamily: FontFamily.bold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  subtitle: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    color: 'rgba(255,255,255,0.68)',
  },
  dismissBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 2,
  },
});
