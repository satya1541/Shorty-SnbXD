// Keep side-effect import first per react-native-gesture-handler setup docs.
// eslint-disable-next-line import/no-duplicates
import 'react-native-gesture-handler';

import { useFonts } from 'expo-font';
import * as Linking from 'expo-linking';
import { Stack, router } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SplashScreen from 'expo-splash-screen';
import { setVideoCacheSizeAsync } from 'expo-video';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
// eslint-disable-next-line import/no-duplicates
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { TrackActionsSheet, UnifiedPlayerSheet } from '@/components/player';
import {
  ApkUpdateModal,
  BackdropRecessionProvider,
  ConstellationSplash,
  MonochromeSessionBanner,
  NetworkStatusBanner,
  YumaBackdropShell,
} from '@/components/yds';
import { AudioProvider, useAudio } from '@/contexts/AudioContext';
import { AuthProvider } from '@/contexts/AuthContext';
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext';
import { initDatabase } from '@/db';
import { TABLET_BREAKPOINT } from '@/hooks/useTabletLayout';
import { POPPINS_FONT_ASSETS } from '@/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

const STARTUP_TIMEOUT_MS = 3500;
const CANVAS_VIDEO_CACHE_MAX_BYTES = 250 * 1024 * 1024; // 250 MB LRU cap (oldest videos auto-evict)
let canvasCacheCapApplied = false;

function parseShortyDeepLink(url: string): { host: string; action: string } | null {
  try {
    const parsed = Linking.parse(url);
    const host = (parsed.hostname ?? '').toLowerCase();
    const path = (parsed.path ?? '').replace(/^\/+|\/+$/g, '').toLowerCase();

    if (host === 'widget' || host === 'tile') {
      return { host, action: path };
    }

    // Fallback for URI forms where path carries `widget/<action>` or `tile/<action>`.
    const segments = path.split('/').filter(Boolean);
    if (segments.length >= 2 && (segments[0] === 'widget' || segments[0] === 'tile')) {
      return { host: segments[0], action: segments[1] };
    }
    return null;
  } catch {
    return null;
  }
}

function ShortyShell() {
  const { palette, appearance, isDark } = useTheme();
  const { togglePlayPause, skipNext, skipPrevious } = useAudio();
  const handledInitialUrlRef = useRef(false);
  const lastOrientationModeRef = useRef<'phone' | 'tablet' | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  // Cap expo-video's LRU cache at 250 MB once at startup (before any Canvas player mounts).
  useEffect(() => {
    if (Platform.OS === 'web' || canvasCacheCapApplied) return;
    canvasCacheCapApplied = true;
    void setVideoCacheSizeAsync(CANVAS_VIDEO_CACHE_MAX_BYTES).catch(() => {});
  }, []);

  // Keep phones locked to portrait while letting tablets (sw600dp+) rotate freely.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const mode = Math.min(windowWidth, windowHeight) >= TABLET_BREAKPOINT ? 'tablet' : 'phone';
    if (lastOrientationModeRef.current === mode) return;
    lastOrientationModeRef.current = mode;
    if (mode === 'tablet') {
      void ScreenOrientation.unlockAsync().catch(() => {});
    } else {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    }
  }, [windowWidth, windowHeight]);

  const actionsRef = useRef({ togglePlayPause, skipNext, skipPrevious });
  useEffect(() => {
    actionsRef.current = { togglePlayPause, skipNext, skipPrevious };
  }, [togglePlayPause, skipNext, skipPrevious]);

  const handleDeepLink = useCallback((rawUrl: string | null | undefined) => {
    if (!rawUrl) return;
    const target = parseShortyDeepLink(rawUrl);
    if (!target) return;

    if (target.host === 'widget') {
      switch (target.action) {
        case 'toggle':
          void actionsRef.current.togglePlayPause();
          break;
        case 'next':
          void actionsRef.current.skipNext();
          break;
        case 'prev':
          void actionsRef.current.skipPrevious();
          break;
        case 'open':
          router.navigate('/(tabs)');
          break;
        default:
          break;
      }
      return;
    }

    if (target.host === 'tile') {
      switch (target.action) {
        case 'aod':
          router.navigate('/(tabs)');
          break;
        case 'recognize':
          router.navigate('/(tabs)/search');
          break;
        default:
          break;
      }
    }
  }, []);

  useEffect(() => {
    if (!handledInitialUrlRef.current) {
      handledInitialUrlRef.current = true;
      Linking.getInitialURL()
        .then((url) => {
          handleDeepLink(url);
        })
        .catch(() => {});
    }

    const subscription = Linking.addEventListener('url', ({ url }) => {
      handleDeepLink(url);
    });

    return () => {
      subscription.remove();
    };
  }, [handleDeepLink]);

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <YumaBackdropShell>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.background },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="explore" />
          <Stack.Screen name="album/[id]" />
          <Stack.Screen name="artist/[id]" />
          <Stack.Screen name="playlist/[id]" />
          <Stack.Screen name="recap" />
          <Stack.Screen name="stats" />
          <Stack.Screen name="login" />
          <Stack.Screen name="settings/index" />
          <Stack.Screen name="settings/audiolab" />
          <Stack.Screen name="settings/playback" />
          <Stack.Screen name="settings/appearance" />
          <Stack.Screen name="settings/lyrics" />
          <Stack.Screen name="settings/storage" />
          <Stack.Screen name="settings/integrations" />
        </Stack>
      </YumaBackdropShell>

      <UnifiedPlayerSheet />
      <TrackActionsSheet />
      <NetworkStatusBanner />
      <MonochromeSessionBanner />
      <ApkUpdateModal />
      {showSplash ? (
        <ConstellationSplash
          visible={showSplash}
          shape={appearance.splashShape}
          onFinish={() => setShowSplash(false)}
        />
      ) : null}
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(POPPINS_FONT_ASSETS);
  const [dbReady, setDbReady] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const splashHiddenRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    initDatabase()
      .catch((error) => {
        console.warn('[Shorty] Failed to initialize database:', error);
      })
      .finally(() => {
        if (mounted) {
          setDbReady(true);
        }
      });

    const timeoutId = setTimeout(() => {
      if (mounted) {
        setTimedOut(true);
      }
    }, STARTUP_TIMEOUT_MS);

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
    };
  }, []);

  const isAppReady = dbReady && (timedOut || fontsLoaded || Boolean(fontError));

  useEffect(() => {
    if (isAppReady && !splashHiddenRef.current) {
      splashHiddenRef.current = true;
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [isAppReady]);

  if (!isAppReady) {
    return null;
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <ThemeProvider>
          <AuthProvider>
            <AudioProvider>
              <BackdropRecessionProvider>
                <ShortyShell />
              </BackdropRecessionProvider>
            </AudioProvider>
          </AuthProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#361047',
  },
});
