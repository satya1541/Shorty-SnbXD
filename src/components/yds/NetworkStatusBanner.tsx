import { Wifi, WifiOff } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/contexts/ThemeContext';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius } from '@/theme/tokens';

type ConnectivityState = 'online' | 'offline' | 'reconnected';

const PROBE_URLS = [
  'https://clients3.google.com/generate_204',
  'https://www.google.com/generate_204',
];
const PROBE_TIMEOUT_MS = 3500;
const ONLINE_POLL_MS = 30000;
const OFFLINE_POLL_MS = 5000;
const RECONNECTED_HOLD_MS = 2200;

async function checkInternetReachable(): Promise<boolean> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }

  for (const url of PROBE_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.status >= 200 && res.status < 400) {
        return true;
      }
    } catch {
      // Try next probe URL
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

/**
 * Pure-JS zero-native-dependency connectivity pill banner.
 * - Slides down cleanly when offline (`WifiOff` + "No internet connection").
 * - Plays a smooth spring reveal expansion when connectivity returns (`Wifi` + "Back online"),
 *   then collapses back out automatically.
 */
export function NetworkStatusBanner() {
  const { palette, appearance, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<ConnectivityState>('online');
  const statusRef = useRef<ConnectivityState>('online');
  statusRef.current = status;

  const failCountRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const isAppActiveRef = useRef(AppState.currentState === 'active');

  const visibleSV = useSharedValue(0);
  const revealSV = useSharedValue(0);

  const clearTimers = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const showOfflineBanner = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setStatus('offline');
    logPlaybackDebug('NETWORK', 'Connection lost (offline)', `failCount=${failCountRef.current}`);
    if (appearance.reduceMotion) {
      visibleSV.value = 1;
      revealSV.value = 0;
      return;
    }
    revealSV.value = 0;
    visibleSV.value = withSpring(1, { damping: 24, stiffness: 260, mass: 0.85 });
  }, [appearance.reduceMotion, revealSV, visibleSV]);

  const showReconnectedReveal = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setStatus('reconnected');
    logPlaybackDebug('NETWORK', 'Connection restored (back online)');
    if (appearance.reduceMotion) {
      visibleSV.value = 1;
      revealSV.value = 1;
    } else {
      visibleSV.value = withSpring(1, { damping: 22, stiffness: 280, mass: 0.8 });
      revealSV.value = 0;
      revealSV.value = withDelay(
        40,
        withSpring(1, { damping: 18, stiffness: 220, mass: 0.8 })
      );
    }

    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      if (appearance.reduceMotion) {
        visibleSV.value = 0;
        revealSV.value = 0;
        setStatus('online');
        return;
      }
      visibleSV.value = withTiming(0, {
        duration: 280,
        easing: Easing.in(Easing.cubic),
      });
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        revealSV.value = 0;
        setStatus('online');
      }, 300);
    }, RECONNECTED_HOLD_MS);
  }, [appearance.reduceMotion, revealSV, visibleSV]);

  const scheduleNextPoll = useCallback(
    (delayMs: number, runCheck: () => void) => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (!isAppActiveRef.current) {
        pollTimerRef.current = null;
        return;
      }
      pollTimerRef.current = setTimeout(runCheck, delayMs);
    },
    []
  );

  const runProbe = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const reachable = await checkInternetReachable();
      if (reachable) {
        failCountRef.current = 0;
        if (statusRef.current === 'offline') {
          showReconnectedReveal();
        }
        scheduleNextPoll(ONLINE_POLL_MS, () => {
          void runProbe();
        });
      } else {
        failCountRef.current += 1;
        // Require 2 consecutive misses (or immediate when offline/web-offline) to avoid radio-switch blips.
        const webDefinitelyOffline =
          Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false;
        if (failCountRef.current >= 2 || webDefinitelyOffline) {
          if (statusRef.current !== 'offline') {
            showOfflineBanner();
          }
          scheduleNextPoll(OFFLINE_POLL_MS, () => {
            void runProbe();
          });
        } else {
          scheduleNextPoll(1500, () => {
            void runProbe();
          });
        }
      }
    } finally {
      inFlightRef.current = false;
    }
  }, [scheduleNextPoll, showOfflineBanner, showReconnectedReveal]);

  useEffect(() => {
    void runProbe();

    const appStateSub = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      isAppActiveRef.current = active;
      if (active) {
        void runProbe();
      } else if (pollTimerRef.current) {
        // Pause polling while backgrounded so the cellular radio can sleep.
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    });

    let cleanupWeb: (() => void) | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handleOnline = () => {
        failCountRef.current = 0;
        void runProbe();
      };
      const handleOffline = () => {
        failCountRef.current = 2;
        showOfflineBanner();
        scheduleNextPoll(OFFLINE_POLL_MS, () => {
          void runProbe();
        });
      };
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      cleanupWeb = () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      };
    }

    return () => {
      clearTimers();
      appStateSub.remove();
      cleanupWeb?.();
    };
  }, [clearTimers, runProbe, scheduleNextPoll, showOfflineBanner]);

  const wrapperStyle = useAnimatedStyle(() => {
    const v = visibleSV.value;
    const r = revealSV.value;
    return {
      opacity: interpolate(v, [0, 0.25, 1], [0, 1, 1], 'clamp'),
      transform: [
        { translateY: interpolate(v, [0, 1], [-56, 0], 'clamp') },
        { scale: interpolate(v, [0, 1], [0.88, 1], 'clamp') * (1 + r * 0.03 * (1 - r)) },
      ],
    };
  });

  const sweepStyle = useAnimatedStyle(() => {
    const r = revealSV.value;
    return {
      opacity: interpolate(r, [0, 0.15, 0.85, 1], [0, 0.45, 0.2, 0], 'clamp'),
      transform: [{ scaleX: interpolate(r, [0, 1], [0.05, 1], 'clamp') }],
    };
  });

  const isReconnected = status === 'reconnected';
  const topOffset = Math.max(insets.top, 10) + 6;
  const accentColor = isReconnected ? '#34D399' : '#F87171';
  const bgColor = isReconnected
    ? hexToRgba(isDark ? '#0B241B' : '#ECFDF5', 0.96)
    : hexToRgba(palette.surfaceContainerHigh, 0.96);
  const borderColor = isReconnected
    ? hexToRgba('#34D399', 0.45)
    : hexToRgba('#F87171', 0.38);

  if (status === 'online') {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      style={[styles.host, { top: topOffset }]}
    >
      <Animated.View
        style={[
          styles.pill,
          {
            backgroundColor: bgColor,
            borderColor,
          },
          wrapperStyle,
        ]}
      >
        {isReconnected ? (
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.revealSweep,
              { backgroundColor: '#34D399' },
              sweepStyle,
            ]}
          />
        ) : null}
        {isReconnected ? (
          <Wifi size={15} color={accentColor} />
        ) : (
          <WifiOff size={15} color={accentColor} />
        )}
        <Text
          style={[
            styles.label,
            { color: isReconnected ? (isDark ? '#D1FAE5' : '#065F46') : palette.onSurface },
          ]}
        >
          {isReconnected ? 'Back online' : 'No internet connection'}
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 999,
    elevation: 999,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  revealSweep: {
    borderRadius: Radius.pill,
  },
  label: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
    letterSpacing: 0.1,
  },
});
