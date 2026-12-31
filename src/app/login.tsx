import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  LogIn,
  LogOut,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserRound,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { WebViewNavigation } from 'react-native-webview';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaArcLoader,
  YumaSegmentGroup,
} from '@/components/yds';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import {
  CLEAN_CHROME_USER_AGENT,
  YOUTUBE_LOGIN_URL,
  saveYouTubeLoginContext,
} from '@/services/auth';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { SavedAccount } from '@/types/music';

type WebViewComponentType = typeof import('react-native-webview').WebView;

function loadWebViewComponent(): WebViewComponentType | null {
  if (Platform.OS === 'web') return null;
  try {
    // Guard require so Web / environments missing the native WebView binary degrade cleanly.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-webview') as { WebView?: WebViewComponentType };
    return mod.WebView ?? null;
  } catch {
    return null;
  }
}

const WebViewComp = loadWebViewComponent();

const STOP_EXTRACTION_JS = `
(function() {
  try {
    window.__shortyYtmStopped = true;
    if (window.__shortyYtmTimer) {
      clearTimeout(window.__shortyYtmTimer);
      window.__shortyYtmTimer = null;
    }
  } catch (e) {}
  true;
})();
`;

/**
 * Builds an injected JS payload mirroring YumaPlayer's `LoginScreen.kt` extraction loop:
 * polls every 500ms up to 20 attempts once on a `youtube.com` page, extracting merged
 * `document.cookie`, `VISITOR_DATA`, `DATASYNC_ID`, and `PO_TOKEN`.
 */
function buildSessionExtractionJs(restart: boolean): string {
  const shouldRestart = restart ? 'true' : 'false';
  return `
(function() {
  try {
    var MAX_ATTEMPTS = 20;
    var POLL_MS = 500;
    var restart = ${shouldRestart};

    function normalizeValue(v) {
      if (typeof v !== 'string') return '';
      var trimmed = v.trim();
      if (!trimmed || trimmed.toLowerCase() === 'null') return '';
      return trimmed;
    }

    function isYouTubePage() {
      var href = (window.location && window.location.href) ? String(window.location.href).toLowerCase() : '';
      return href.indexOf('youtube.com') !== -1;
    }

    function mergeCookies() {
      if (!window.__shortyCookieMap) {
        window.__shortyCookieMap = {};
      }
      var raw = document.cookie || '';
      if (raw) {
        var parts = raw.split(';');
        for (var i = 0; i < parts.length; i++) {
          var part = parts[i].trim();
          if (!part) continue;
          var sep = part.indexOf('=');
          if (sep <= 0) continue;
          var k = part.slice(0, sep).trim();
          var val = part.slice(sep + 1).trim();
          if (k) {
            window.__shortyCookieMap[k] = val;
          }
        }
      }
      var keys = Object.keys(window.__shortyCookieMap);
      if (keys.length === 0) return '';
      var out = [];
      for (var j = 0; j < keys.length; j++) {
        out.push(keys[j] + '=' + window.__shortyCookieMap[keys[j]]);
      }
      return out.join('; ');
    }

    function readVisitorData() {
      try {
        if (window.ytcfg && typeof window.ytcfg.get === 'function') {
          var v = normalizeValue(window.ytcfg.get('VISITOR_DATA'));
          if (v) return v;
        }
        var y = window.yt && window.yt.config_;
        if (y) {
          var yv = normalizeValue(y.VISITOR_DATA);
          if (yv) return yv;
        }
        var s = document.querySelectorAll('script');
        for (var i = 0; i < s.length; i++) {
          var text = s[i].textContent || '';
          var m = text.match(/"VISITOR_DATA":"([^"]+)"/);
          if (m && m[1]) return normalizeValue(m[1]);
        }
      } catch (e) {}
      return '';
    }

    function readDataSyncId() {
      try {
        if (window.ytcfg && typeof window.ytcfg.get === 'function') {
          var d = normalizeValue(window.ytcfg.get('DATASYNC_ID'));
          if (d) return d;
        }
        var y = window.yt && window.yt.config_;
        if (y) {
          var yd = normalizeValue(y.DATASYNC_ID);
          if (yd) return yd;
        }
        var s = document.querySelectorAll('script');
        for (var i = 0; i < s.length; i++) {
          var text = s[i].textContent || '';
          var m = text.match(/["'](?:DATASYNC_ID|dataSyncId)["']\\s*:\\s*["']([^"']+)["']/);
          if (m && m[1]) return normalizeValue(m[1]);
        }
      } catch (e) {}
      return '';
    }

    function readPoToken() {
      try {
        if (window.ytcfg && typeof window.ytcfg.get === 'function') {
          var t = normalizeValue(window.ytcfg.get('PO_TOKEN'));
          if (t) return t;
        }
        var s = document.querySelectorAll('script');
        for (var i = 0; i < s.length; i++) {
          var text = s[i].textContent || '';
          var m = text.match(/"PO_TOKEN":"([^"]+)"/);
          if (m && m[1]) return normalizeValue(m[1]);
        }
      } catch (e) {}
      return '';
    }

    function postSnapshot(attempt, force) {
      if (!window.ReactNativeWebView || !window.ReactNativeWebView.postMessage) return;
      var cookie = mergeCookies();
      var visitorData = readVisitorData();
      var dataSyncId = readDataSyncId();
      var poToken = readPoToken();

      var sig = [
        cookie ? cookie.length : 0,
        cookie.indexOf('SAPISID=') !== -1 ? 1 : 0,
        cookie.indexOf('__Secure-3PAPISID=') !== -1 ? 1 : 0,
        visitorData,
        dataSyncId,
        poToken
      ].join('|');

      if (cookie || visitorData || dataSyncId || poToken) {
        if (force || window.__shortyLastSig !== sig) {
          window.__shortyLastSig = sig;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'yt_session_extract',
            cookie: cookie || null,
            visitorData: visitorData || null,
            dataSyncId: dataSyncId || null,
            poToken: poToken || null,
            attempt: attempt,
            href: window.location.href
          }));
        }
      }
    }

    if (window.__shortyYtmStopped && !restart) return true;
    if (restart) {
      window.__shortyYtmStopped = false;
    }

    postSnapshot(0, restart);

    if (!isYouTubePage()) return true;
    if (!restart && window.__shortyYtmRunning) return true;

    if (window.__shortyYtmTimer) {
      clearTimeout(window.__shortyYtmTimer);
      window.__shortyYtmTimer = null;
    }

    window.__shortyYtmRunning = true;
    var attempt = 0;

    function tick() {
      if (window.__shortyYtmStopped) {
        window.__shortyYtmRunning = false;
        window.__shortyYtmTimer = null;
        return;
      }
      postSnapshot(attempt, false);
      attempt += 1;
      if (attempt >= MAX_ATTEMPTS) {
        window.__shortyYtmRunning = false;
        window.__shortyYtmTimer = null;
        return;
      }
      window.__shortyYtmTimer = setTimeout(tick, POLL_MS);
    }

    window.__shortyYtmTimer = setTimeout(tick, POLL_MS);
  } catch (e) {}
  true;
})();
`;
}

const INITIAL_EXTRACTION_JS = buildSessionExtractionJs(false);
const RESTART_EXTRACTION_JS = buildSessionExtractionJs(true);

function hasRequiredLoginCookie(cookie: string): boolean {
  return cookie.includes('SAPISID=') || cookie.includes('__Secure-3PAPISID=');
}

function normalizeToken(value?: string | null): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  return trimmed;
}

function mergeCookieStrings(
  map: Map<string, string>,
  incoming?: string | null
): string {
  if (incoming) {
    const parts = incoming.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const sep = trimmed.indexOf('=');
      if (sep <= 0) continue;
      const key = trimmed.slice(0, sep).trim();
      const val = trimmed.slice(sep + 1).trim();
      if (key) {
        map.set(key, val);
      }
    }
  }
  if (map.size === 0) return '';
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

interface WebSessionPayload {
  type?: string;
  cookie?: string | null;
  visitorData?: string | null;
  dataSyncId?: string | null;
  poToken?: string | null;
}

interface CapturedFlags {
  cookie: boolean;
  visitorData: boolean;
  dataSyncId: boolean;
  poToken: boolean;
}

export default function LoginScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { isTablet } = useTabletLayout();
  const tabletCardStyle = isTablet
    ? { maxWidth: 480, width: '100%' as const, alignSelf: 'center' as const }
    : null;
  const {
    accounts,
    activeAccount,
    isGuest,
    isSignedIn,
    signInWithYouTubeCookies,
    switchAccount,
    removeAccount,
    signOut,
    continueAsGuest,
  } = useAuth();

  const webViewRef = useRef<InstanceType<WebViewComponentType> | null>(null);

  const cookieMapRef = useRef<Map<string, string>>(new Map());
  const visitorDataRef = useRef<string | null>(null);
  const dataSyncIdRef = useRef<string | null>(null);
  const poTokenRef = useRef<string | null>(null);

  const capturingRef = useRef(false);
  const completedRef = useRef(false);
  const lastFailedSignatureRef = useRef<string | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [showWebView, setShowWebView] = useState(false);
  const hasLoadedOnceRef = useRef(false);
  const [webLoading, setWebLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [signedInAccount, setSignedInAccount] = useState<SavedAccount | null>(null);
  const [captured, setCaptured] = useState<CapturedFlags>({
    cookie: false,
    visitorData: false,
    dataSyncId: false,
    poToken: false,
  });

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const handleCookieSignIn = useCallback(
    async (
      cookie: string,
      visitorData?: string | null,
      dataSyncId?: string | null,
      poToken?: string | null,
      isManual = false
    ) => {
      if (capturingRef.current || completedRef.current) return;

      const trimmed = cookie.trim();
      if (!trimmed) {
        setErrorMessage('Paste a valid YouTube Music cookie string containing SAPISID.');
        haptics.reject();
        return;
      }

      const normVisitor = normalizeToken(visitorData) ?? visitorDataRef.current;
      const normDataSync = normalizeToken(dataSyncId) ?? dataSyncIdRef.current;
      const normPoToken = normalizeToken(poToken) ?? poTokenRef.current;
      const attemptSig = `${trimmed.length}|${normVisitor ?? ''}|${normDataSync ?? ''}`;

      if (!isManual && lastFailedSignatureRef.current === attemptSig) {
        return;
      }

      capturingRef.current = true;
      setErrorMessage(null);
      setStatusMessage('Verifying YouTube Music session...');

      try {
        if (normVisitor || normDataSync || normPoToken) {
          await saveYouTubeLoginContext({
            visitorData: normVisitor,
            dataSyncId: normDataSync,
            poToken: normPoToken,
          });
        }

        const account = await signInWithYouTubeCookies(trimmed, normVisitor, normDataSync);
        if (account) {
          completedRef.current = true;
          lastFailedSignatureRef.current = null;
          webViewRef.current?.injectJavaScript(STOP_EXTRACTION_JS);
          // Immediately unmount the embedded Google WebView once login & tokens succeed.
          setShowWebView(false);
          setSignedInAccount(account);
          setStatusMessage(`Signed in as ${account.name}`);
          haptics.confirm();
          redirectTimerRef.current = setTimeout(() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/');
            }
          }, 700);
        } else {
          lastFailedSignatureRef.current = attemptSig;
          capturingRef.current = false;
          setStatusMessage(null);
          setErrorMessage(
            'Could not extract YouTube Music account. Please ensure cookies include SAPISID.'
          );
          haptics.reject();
        }
      } catch (err) {
        lastFailedSignatureRef.current = attemptSig;
        capturingRef.current = false;
        setStatusMessage(null);
        setErrorMessage(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
        haptics.reject();
      }
    },
    [haptics, signInWithYouTubeCookies]
  );

  const handleWebViewMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const payload = JSON.parse(event.nativeEvent.data) as WebSessionPayload;
        if (payload.type !== 'yt_session_extract' && payload.type !== 'yt_cookies') {
          return;
        }

        const mergedCookie = mergeCookieStrings(cookieMapRef.current, payload.cookie);
        const nextVisitor = normalizeToken(payload.visitorData);
        const nextDataSyncId = normalizeToken(payload.dataSyncId);
        const nextPoToken = normalizeToken(payload.poToken);

        const contextPatch: {
          visitorData?: string;
          dataSyncId?: string;
          poToken?: string;
        } = {};

        if (nextVisitor && nextVisitor !== visitorDataRef.current) {
          visitorDataRef.current = nextVisitor;
          contextPatch.visitorData = nextVisitor;
        }
        if (nextDataSyncId && nextDataSyncId !== dataSyncIdRef.current) {
          dataSyncIdRef.current = nextDataSyncId;
          contextPatch.dataSyncId = nextDataSyncId;
        }
        if (nextPoToken && nextPoToken !== poTokenRef.current) {
          poTokenRef.current = nextPoToken;
          contextPatch.poToken = nextPoToken;
        }

        if (Object.keys(contextPatch).length > 0) {
          void saveYouTubeLoginContext(contextPatch);
        }

        const hasCookie = hasRequiredLoginCookie(mergedCookie);
        setCaptured((prev) => {
          const nextFlags: CapturedFlags = {
            cookie: hasCookie,
            visitorData: Boolean(visitorDataRef.current),
            dataSyncId: Boolean(dataSyncIdRef.current),
            poToken: Boolean(poTokenRef.current),
          };
          if (
            prev.cookie === nextFlags.cookie &&
            prev.visitorData === nextFlags.visitorData &&
            prev.dataSyncId === nextFlags.dataSyncId &&
            prev.poToken === nextFlags.poToken
          ) {
            return prev;
          }
          return nextFlags;
        });

        if (hasCookie && !completedRef.current) {
          void handleCookieSignIn(
            mergedCookie,
            visitorDataRef.current,
            dataSyncIdRef.current,
            poTokenRef.current,
            false
          );
        }
      } catch {
        // Ignore unrelated WebView messages.
      }
    },
    [handleCookieSignIn]
  );

  const handleNavigationChange = useCallback((navState: WebViewNavigation) => {
    const url = (navState.url ?? '').toLowerCase();
    if (url.includes('youtube.com')) {
      webViewRef.current?.injectJavaScript(INITIAL_EXTRACTION_JS);
    }
  }, []);

  const handleManualReadSession = useCallback(() => {
    lastFailedSignatureRef.current = null;
    haptics.click();
    webViewRef.current?.injectJavaScript(RESTART_EXTRACTION_JS);
  }, [haptics]);

  const handleGuestPress = useCallback(async () => {
    haptics.click();
    await continueAsGuest();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [continueAsGuest, haptics]);

  const handleOpenWebLogin = useCallback(() => {
    haptics.click();
    cookieMapRef.current.clear();
    visitorDataRef.current = null;
    dataSyncIdRef.current = null;
    poTokenRef.current = null;
    lastFailedSignatureRef.current = null;
    completedRef.current = false;
    capturingRef.current = false;
    hasLoadedOnceRef.current = false;
    setErrorMessage(null);
    setStatusMessage(null);
    setWebLoading(true);
    setCaptured({
      cookie: false,
      visitorData: false,
      dataSyncId: false,
      poToken: false,
    });
    setShowWebView(true);
  }, [haptics]);

  const handleCloseWebLogin = useCallback(() => {
    haptics.click();
    webViewRef.current?.injectJavaScript(STOP_EXTRACTION_JS);
    setShowWebView(false);
    setWebLoading(false);
  }, [haptics]);

  const handleLogoutPress = useCallback(async () => {
    haptics.medium();
    await signOut();
    cookieMapRef.current.clear();
    visitorDataRef.current = null;
    dataSyncIdRef.current = null;
    poTokenRef.current = null;
    lastFailedSignatureRef.current = null;
    completedRef.current = false;
    capturingRef.current = false;
    hasLoadedOnceRef.current = false;
    setCaptured({
      cookie: false,
      visitorData: false,
      dataSyncId: false,
      poToken: false,
    });
    setSignedInAccount(null);
    setShowWebView(false);
    setStatusMessage('Logged out');
    setErrorMessage(null);
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [haptics, signOut]);

  const handleSwitchAccount = useCallback(
    async (accountId: string) => {
      haptics.confirm();
      await switchAccount(accountId);
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/');
      }
    },
    [haptics, switchAccount]
  );

  const handleRemoveAccount = useCallback(
    async (accountId: string) => {
      haptics.light();
      await removeAccount(accountId);
    },
    [haptics, removeAccount]
  );

  const DARK_GOOGLE_INIT_JS = `
    (function() {
      try {
        var meta = document.querySelector('meta[name="color-scheme"]');
        if (!meta) {
          meta = document.createElement('meta');
          meta.name = 'color-scheme';
          meta.content = 'dark';
          (document.head || document.documentElement).appendChild(meta);
        }
        document.documentElement.style.colorScheme = 'dark';
        if (document.documentElement.style) {
          document.documentElement.style.backgroundColor = '#131314';
        }
      } catch (e) {}
    })();
    true;
  `;

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Top Bar */}
        <View style={[styles.topBar, tabletCardStyle]}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/');
            }}
            style={[
              styles.iconButton,
              {
                backgroundColor: palette.glassBackground,
                borderColor: palette.glassBorder,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>

          <View style={styles.topTitleWrap}>
            <Text numberOfLines={1} style={[styles.topTitle, { color: palette.onSurface }]}>
              Account
            </Text>
            <Text numberOfLines={1} style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Sync library, likes & playlists
            </Text>
          </View>

          {isSignedIn ? (
            <YumaPressable
              onPress={handleLogoutPress}
              style={[
                styles.guestButton,
                {
                  backgroundColor: hexToRgba(palette.error, 0.16),
                  borderColor: hexToRgba(palette.error, 0.35),
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Log out"
            >
              <Text style={[styles.guestButtonText, { color: palette.error }]}>Log out</Text>
            </YumaPressable>
          ) : (
            <YumaPressable
              onPress={handleGuestPress}
              style={[
                styles.guestButton,
                {
                  backgroundColor: hexToRgba(palette.primary, 0.16),
                  borderColor: hexToRgba(palette.primary, 0.35),
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Continue as Guest"
            >
              <Text style={[styles.guestButtonText, { color: palette.primary }]}>Guest</Text>
            </YumaPressable>
          )}
        </View>

        <ScrollView
          contentContainerStyle={[styles.scrollContent, tabletCardStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Status / Success banner */}
          {signedInAccount ? (
            <YumaGlassCard
              backgroundColor={hexToRgba('#4ADE80', 0.14)}
              borderColor={hexToRgba('#4ADE80', 0.4)}
              style={styles.bannerCard}
            >
              <CheckCircle2 size={22} color="#4ADE80" />
              <View style={styles.bannerTextWrap}>
                <Text style={[styles.bannerTitle, { color: palette.onSurface }]}>
                  Welcome, {signedInAccount.name}
                </Text>
                <Text style={[styles.bannerSub, { color: palette.onSurfaceVariant }]}>
                  Session saved securely. Returning...
                </Text>
              </View>
            </YumaGlassCard>
          ) : null}

          {errorMessage && !showWebView ? (
            <YumaGlassCard
              backgroundColor={hexToRgba(palette.error, 0.14)}
              borderColor={hexToRgba(palette.error, 0.4)}
              style={styles.bannerCard}
            >
              <ShieldCheck size={20} color={palette.error} />
              <Text style={[styles.bannerSub, { color: palette.error, flex: 1 }]}>
                {errorMessage}
              </Text>
            </YumaGlassCard>
          ) : null}

          {statusMessage && !signedInAccount && !showWebView ? (
            <YumaGlassCard style={styles.bannerCard}>
              <YumaArcLoader size="sm" color={palette.primary} />
              <Text style={[styles.bannerSub, { color: palette.onSurface, flex: 1 }]}>
                {statusMessage}
              </Text>
            </YumaGlassCard>
          ) : null}

          {/* Saved Accounts */}
          {accounts.length > 0 ? (
            <View style={styles.section}>
              <SectionHeader
                title="Saved Accounts"
                subtitle="Tap to switch immediately"
              />
              <YumaSegmentGroup>
                {accounts.map((acc) => {
                  const isActive = !isGuest && activeAccount?.id === acc.id;
                  return (
                    <YumaPreferenceRow
                      key={acc.id}
                      title={acc.name}
                      description={acc.channelHandle || acc.email || 'YouTube Music'}
                      selected={isActive}
                      badge={isActive ? 'Active' : undefined}
                      onPress={() => handleSwitchAccount(acc.id)}
                      icon={
                        acc.avatarUrl ? (
                          <Image
                            source={{ uri: acc.avatarUrl }}
                            style={styles.avatarImage}
                            contentFit="cover"
                          />
                        ) : (
                          <UserRound size={20} color={palette.primary} />
                        )
                      }
                      trailing={
                        <View style={styles.accountTrailing}>
                          {isActive ? (
                            <UserCheck size={18} color={palette.primary} />
                          ) : null}
                          <YumaPressable
                            onPress={() => handleRemoveAccount(acc.id)}
                            hitSlop={10}
                            style={styles.removeBtn}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${acc.name}`}
                          >
                            <Trash2 size={16} color={palette.onSurfaceVariant} />
                          </YumaPressable>
                        </View>
                      }
                    />
                  );
                })}
              </YumaSegmentGroup>
            </View>
          ) : null}

            {/* Account Actions */ }
          {!signedInAccount && WebViewComp ? (
            <View style={styles.section}>
              <SectionHeader
                title={activeAccount ? 'Add Account' : 'Sign in to YouTube Music'}
                subtitle="Cookies stay encrypted on-device"
              />
              <YumaSegmentGroup>
                <YumaPreferenceRow
                  title={activeAccount ? 'Add another Google account' : 'Login'}
                  description="Web browser"
                  icon={<LogIn size={20} color={palette.primary} />}
                  iconBackgroundColor={hexToRgba(palette.primary, 0.14)}
                  showChevron
                  onPress={handleOpenWebLogin}
                />
              </YumaSegmentGroup>
            </View>
          ) : null}

          {/* Log out (when signed in) or Continue as Guest (when signed out) */}
          <View style={styles.section}>
            <YumaSegmentGroup>
              {isSignedIn ? (
                <YumaPreferenceRow
                  title="Log out"
                  description="Sign out of the active YouTube Music account"
                  icon={<LogOut size={20} color={palette.error} />}
                  iconBackgroundColor={hexToRgba(palette.error, 0.14)}
                  showChevron
                  onPress={handleLogoutPress}
                />
              ) : (
                <YumaPreferenceRow
                  title="Continue as Guest"
                  description="Stream, search, create local playlists & use AudioLab"
                  icon={<UserRound size={20} color={palette.secondary} />}
                  iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                  showChevron
                  onPress={handleGuestPress}
                />
              )}
            </YumaSegmentGroup>
          </View>
        </ScrollView>
      </SafeAreaView>

      {/* Full-screen dark Google Sign-In Modal */}
      {WebViewComp ? (
        <Modal
          visible={showWebView}
          animationType="slide"
          presentationStyle="fullScreen"
          statusBarTranslucent
          onRequestClose={handleCloseWebLogin}
        >
          <View style={styles.modalRoot}>
            <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
              <View style={styles.modalTopBar}>
                <YumaPressable
                  onPress={handleCloseWebLogin}
                  hitSlop={10}
                  style={styles.modalBackBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Close Login"
                >
                  <ArrowLeft size={20} color="#FFFFFF" />
                </YumaPressable>
                <Text style={styles.modalTitle}>Login</Text>
                {captured.cookie ? (
                  <YumaPressable
                    onPress={handleManualReadSession}
                    style={styles.modalReadyPill}
                  >
                    <Text style={styles.modalReadyText}>Verify</Text>
                  </YumaPressable>
                ) : (
                  <View style={styles.modalSpacer} />
                )}
              </View>

              {statusMessage ? (
                <View style={styles.modalStatusBar}>
                  <YumaArcLoader size="sm" color="#A8C7FA" />
                  <Text numberOfLines={1} style={styles.modalStatusText}>
                    {statusMessage}
                  </Text>
                </View>
              ) : errorMessage ? (
                <View style={[styles.modalStatusBar, styles.modalErrorBar]}>
                  <Text numberOfLines={2} style={styles.modalErrorText}>
                    {errorMessage}
                  </Text>
                </View>
              ) : null}

              <View style={styles.modalWebWrap}>
                <WebViewComp
                  ref={webViewRef}
                  source={{ uri: YOUTUBE_LOGIN_URL }}
                  userAgent={CLEAN_CHROME_USER_AGENT}
                  incognito
                  sharedCookiesEnabled={false}
                  thirdPartyCookiesEnabled
                  javaScriptEnabled
                  domStorageEnabled
                  cacheEnabled={false}
                  forceDarkOn
                  setSupportMultipleWindows={false}
                  injectedJavaScriptBeforeContentLoaded={DARK_GOOGLE_INIT_JS}
                  injectedJavaScript={INITIAL_EXTRACTION_JS}
                  onLoadStart={() => {
                    if (!hasLoadedOnceRef.current) {
                      setWebLoading(true);
                    }
                  }}
                  onLoadEnd={() => {
                    hasLoadedOnceRef.current = true;
                    setWebLoading(false);
                    webViewRef.current?.injectJavaScript(RESTART_EXTRACTION_JS);
                  }}
                  onError={() => {
                    hasLoadedOnceRef.current = true;
                    setWebLoading(false);
                  }}
                  onNavigationStateChange={handleNavigationChange}
                  onMessage={handleWebViewMessage}
                  style={styles.modalWebView}
                />
                {webLoading && !hasLoadedOnceRef.current ? (
                  <View pointerEvents="none" style={styles.modalOverlay}>
                    <YumaArcLoader size="lg" color="#A8C7FA" />
                    <Text style={styles.modalOverlayText}>
                      Loading Google Sign-In...
                    </Text>
                  </View>
                ) : null}
              </View>
            </SafeAreaView>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: Radius.sm,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitleWrap: {
    flex: 1,
  },
  topTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
    lineHeight: 22,
  },
  topSubtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  tokenCountPill: {
    paddingHorizontal: 10,
    height: 30,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenCountText: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  guestButton: {
    paddingHorizontal: 14,
    height: 36,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestButtonText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: 160,
    gap: Spacing.md,
  },
  section: {
    gap: Spacing.sm,
  },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
  },
  bannerTextWrap: {
    flex: 1,
  },
  bannerTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  bannerSub: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  avatarImage: {
    width: Spacing.iconBoxSize,
    height: Spacing.iconBoxSize,
    borderRadius: Radius.sm,
  },
  accountTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  removeBtn: {
    padding: 6,
  },
  modalRoot: {
    flex: 1,
    backgroundColor: '#131314',
  },
  modalSafe: {
    flex: 1,
    backgroundColor: '#131314',
  },
  modalTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
    backgroundColor: '#1B1B1F',
  },
  modalBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  modalTitle: {
    flex: 1,
    fontFamily: FontFamily.bold,
    fontSize: 19,
    color: '#FFFFFF',
  },
  modalReadyPill: {
    paddingHorizontal: 14,
    height: 32,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(168,199,250,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalReadyText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
    color: '#A8C7FA',
  },
  modalSpacer: {
    width: 38,
  },
  modalStatusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    backgroundColor: '#1E2430',
  },
  modalStatusText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: 13,
    color: '#D3E3FD',
  },
  modalErrorBar: {
    backgroundColor: 'rgba(242,184,181,0.14)',
  },
  modalErrorText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: 13,
    color: '#F2B8B5',
  },
  modalWebWrap: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#131314',
  },
  modalWebView: {
    flex: 1,
    backgroundColor: '#131314',
  },
  modalOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#131314',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  modalOverlayText: {
    fontFamily: FontFamily.medium,
    fontSize: 14,
    color: '#E3E3E3',
  },
});
