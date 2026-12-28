import { router } from 'expo-router';
import { ShieldAlert, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInUp,
  FadeOutUp,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MonochromeVerifyModal } from '@/components/settings/MonochromeVerifyModal';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import {
  clearMonochromeCooldown,
  getMonochromeSessionStatus,
  hydrateMonochromeSession,
  subscribeMonochromeSession,
} from '@/services/api/flac';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius } from '@/theme/tokens';

const CHECK_INTERVAL_MS = 30_000;

/**
 * Compact global in-app pill shown when Lossless FLAC (Monochrome) is enabled
 * and the session token is missing or expired.
 *
 * - Tapping the pill opens `MonochromeVerifyModal` directly (no need to visit
 *   Settings → AudioLab or tap "Verify Monochrome").
 * - After the user completes verification, the modal closes automatically and
 *   routes back to the Home tab.
 */
export function MonochromeSessionBanner() {
  const { palette, appearance, isDark, haptics } = useTheme();
  const { audioLab } = useAudio();
  const insets = useSafeAreaInsets();

  const [hydrated, setHydrated] = useState(false);
  const [sessionActive, setSessionActive] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const [verifyModalVisible, setVerifyModalVisible] = useState(false);

  const syncStatus = useCallback(() => {
    const active = getMonochromeSessionStatus().active;
    setSessionActive(active);
    if (active) {
      setDismissed(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void hydrateMonochromeSession().then(() => {
      if (!mounted) return;
      setHydrated(true);
      syncStatus();
    });

    const unsub = subscribeMonochromeSession(syncStatus);
    let interval: ReturnType<typeof setInterval> | null = null;
    const stopInterval = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };
    const startInterval = () => {
      stopInterval();
      if (AppState.currentState !== 'active') return;
      interval = setInterval(() => {
        if (AppState.currentState === 'active') {
          syncStatus();
        }
      }, CHECK_INTERVAL_MS);
    };

    startInterval();
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncStatus();
        startInterval();
      } else {
        stopInterval();
      }
    });

    return () => {
      mounted = false;
      unsub();
      appStateSub.remove();
      stopInterval();
    };
  }, [syncStatus]);

  const handleOpenVerify = useCallback(() => {
    haptics.click();
    setVerifyModalVisible(true);
  }, [haptics]);

  const handleVerified = useCallback(() => {
    clearMonochromeCooldown();
    setSessionActive(true);
    setDismissed(false);
    setVerifyModalVisible(false);
    router.navigate('/(tabs)');
  }, []);

  const shouldShowBanner =
    hydrated && audioLab.flacEnabled && !sessionActive && !dismissed && !verifyModalVisible;

  if (!shouldShowBanner && !verifyModalVisible) {
    return null;
  }

  const topOffset = Math.max(insets.top, 10) + 52;
  const bgColor = hexToRgba(isDark ? '#2B1F0A' : '#FFFBEB', 0.96);
  const borderColor = hexToRgba('#F59E0B', 0.48);
  const textColor = isDark ? '#FDE68A' : '#92400E';

  return (
    <>
      {shouldShowBanner ? (
        <View pointerEvents="box-none" style={[styles.host, { top: topOffset }]}>
          <Animated.View
            entering={appearance.reduceMotion ? undefined : FadeInUp.duration(220)}
            exiting={appearance.reduceMotion ? undefined : FadeOutUp.duration(180)}
            style={[styles.pill, { backgroundColor: bgColor, borderColor }]}
          >
            <Pressable
              onPress={handleOpenVerify}
              style={styles.pillMain}
              hitSlop={6}
            >
              <ShieldAlert size={15} color="#F59E0B" />
              <Text style={[styles.label, { color: textColor }]} numberOfLines={1}>
                Monochrome FLAC expired · Tap to verify
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                haptics.light();
                setDismissed(true);
              }}
              hitSlop={8}
              style={[styles.closeBtn, { backgroundColor: hexToRgba(palette.onSurface, 0.08) }]}
            >
              <X size={13} color={textColor} />
            </Pressable>
          </Animated.View>
        </View>
      ) : null}

      <MonochromeVerifyModal
        visible={verifyModalVisible}
        onClose={() => setVerifyModalVisible(false)}
        onVerified={handleVerified}
      />
    </>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 998,
    elevation: 998,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 13,
    paddingRight: 7,
    paddingVertical: 7,
    borderRadius: Radius.pill,
    borderWidth: 1,
    maxWidth: '100%',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 8,
  },
  pillMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  label: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  closeBtn: {
    width: 22,
    height: 22,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
