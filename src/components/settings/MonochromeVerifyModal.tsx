/**
 * Visible WebView modal allowing the user to complete Monochrome's verification
 * check (`https://monochrome.st/challenge`) directly. Does NOT automate, click,
 * or bypass the challenge — it only observes the token produced after the user
 * finishes verification and exchanges it with `apiv2.monochrome.st/session`.
 */

import { CheckCircle2, ShieldCheck, X } from 'lucide-react-native';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { YumaPressable } from '@/components/yds/YumaPressable';
import { useTheme } from '@/contexts/ThemeContext';
import {
  MONOCHROME_CHALLENGE_URL,
  MONOCHROME_TURNSTILE_FIELD,
  exchangeMonochromeTurnstileToken,
} from '@/services/api/flac/monochromeSession';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

interface MonochromeVerifyModalProps {
  visible: boolean;
  onClose: () => void;
  onVerified: () => void;
}

// Passively reads the verification field value once populated by the user.
const OBSERVE_TOKEN_JS = `
(function () {
  var sent = false;
  function readToken() {
    if (sent) return;
    var el = document.querySelector('input[name="${MONOCHROME_TURNSTILE_FIELD}"], textarea[name="${MONOCHROME_TURNSTILE_FIELD}"]');
    if (el && el.value && el.value.length > 10) {
      sent = true;
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'token', token: el.value }));
    }
  }
  var timer = setInterval(readToken, 500);
  document.addEventListener('submit', function () { setTimeout(readToken, 50); }, true);
  window.addEventListener('beforeunload', function () { clearInterval(timer); });
})();
true;
`;

export function MonochromeVerifyModal({
  visible,
  onClose,
  onVerified,
}: MonochromeVerifyModalProps) {
  const { palette, haptics } = useTheme();
  const exchangingRef = useRef(false);
  const [status, setStatus] = useState<'idle' | 'exchanging' | 'done' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const handleClose = useCallback(() => {
    exchangingRef.current = false;
    setStatus('idle');
    setErrorMsg(null);
    setLoading(true);
    onClose();
  }, [onClose]);

  const handleMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      if (exchangingRef.current) return;
      try {
        const payload = JSON.parse(event.nativeEvent.data) as { type?: string; token?: string };
        if (payload.type !== 'token' || !payload.token) return;
        exchangingRef.current = true;
        setStatus('exchanging');
        setErrorMsg(null);
        const result = await exchangeMonochromeTurnstileToken(payload.token);
        if (result.ok) {
          haptics.confirm();
          setStatus('done');
          onVerified();
          setTimeout(() => {
            handleClose();
          }, 700);
        } else {
          exchangingRef.current = false;
          haptics.reject();
          setStatus('error');
          setErrorMsg(result.error ?? 'Could not save Monochrome session.');
        }
      } catch {
        // Ignore unrelated WebView messages.
      }
    },
    [handleClose, haptics, onVerified]
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} />
        <SafeAreaView edges={['bottom']} style={styles.sheetWrap}>
          <View
            style={[
              styles.card,
              {
                backgroundColor: palette.surfaceContainer,
                borderColor: palette.outlineVariant,
              },
            ]}
          >
            <View style={[styles.header, { borderBottomColor: hexToRgba(palette.outlineVariant, 0.5) }]}>
              <View style={styles.headerLeft}>
                <ShieldCheck size={19} color={palette.primary} />
                <View style={styles.headerTextWrap}>
                  <Text numberOfLines={1} style={[styles.title, { color: palette.onSurface }]}>
                    Verify Monochrome
                  </Text>
                </View>
              </View>
              <YumaPressable
                onPress={handleClose}
                style={[styles.closeBtn, { backgroundColor: hexToRgba(palette.surfaceContainerHigh, 0.9) }]}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <X size={18} color={palette.onSurface} />
              </YumaPressable>
            </View>

            {status === 'exchanging' ? (
              <View style={styles.stateWrap}>
                <ActivityIndicator size="large" color={palette.primary} />
                <Text style={[styles.stateText, { color: palette.onSurface }]}>
                  Activating Monochrome session…
                </Text>
              </View>
            ) : status === 'done' ? (
              <View style={styles.stateWrap}>
                <CheckCircle2 size={42} color="#4ADE80" />
                <Text style={[styles.stateText, { color: palette.onSurface }]}>
                  Monochrome session active
                </Text>
              </View>
            ) : (
              <View style={styles.webWrap}>
                {errorMsg ? (
                  <View style={[styles.errorBanner, { backgroundColor: hexToRgba(palette.error, 0.14) }]}>
                    <Text style={[styles.errorText, { color: palette.error }]}>{errorMsg}</Text>
                  </View>
                ) : null}
                <WebView
                  source={{ uri: MONOCHROME_CHALLENGE_URL }}
                  injectedJavaScript={OBSERVE_TOKEN_JS}
                  onMessage={(e) => void handleMessage(e)}
                  onLoadStart={() => setLoading(true)}
                  onLoadEnd={() => setLoading(false)}
                  javaScriptEnabled
                  domStorageEnabled
                  startInLoadingState={false}
                  style={{ flex: 1, backgroundColor: palette.surfaceContainer }}
                />
                {loading ? (
                  <View
                    style={[
                      styles.loaderOverlay,
                      { backgroundColor: hexToRgba(palette.surfaceContainer, 0.78) },
                    ]}
                  >
                    <ActivityIndicator size="small" color={palette.primary} />
                  </View>
                ) : null}
              </View>
            )}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
  },
  sheetWrap: {
    width: '100%',
  },
  card: {
    borderRadius: Radius.sheetList,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    flex: 1,
    paddingRight: Spacing.sm,
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    fontFamily: FontFamily.semibold,
    fontSize: 15.5,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    marginTop: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webWrap: {
    minHeight: 280,
    maxHeight: '65%',
    position: 'relative',
  },
  loaderOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateWrap: {
    height: 100,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  stateText: {
    fontFamily: FontFamily.medium,
    fontSize: 15,
    textAlign: 'center',
  },
  errorBanner: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  errorText: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    textAlign: 'center',
  },
});
