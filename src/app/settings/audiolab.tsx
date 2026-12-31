import { router } from 'expo-router';
import {
  ArrowLeft,
  Cable,
  Radio,
  ShieldCheck,
  Speaker,
  Trash2,
  Usb,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MonochromeVerifyModal } from '@/components/settings/MonochromeVerifyModal';
import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaSwitchRow,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import {
  clearMonochromeCooldown,
  clearMonochromeSession,
  getMonochromeSessionStatus,
  hydrateMonochromeSession,
  subscribeMonochromeSession,
} from '@/services/api/flac';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { AudioPassMode } from '@/types/music';

const AUDIO_PASS_OPTIONS: {
  mode: AudioPassMode;
  title: string;
  description: string;
}[] = [
  {
    mode: 'song_rate',
    title: 'Song Rate',
    description: 'Default clean Android output with zero DSP (no USB override)',
  },
  {
    mode: 'bit_perfect',
    title: 'Bit-Perfect USB DAC',
    description: 'Android 14+ USB DAC only — bypasses OS mixer when supported',
  },
];

export default function AudioLabSettingsScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { isTablet, isLargeTablet } = useTabletLayout();
  const tabletColumnStyle = isTablet
    ? { maxWidth: isLargeTablet ? 760 : 680, width: '100%' as const, alignSelf: 'center' as const }
    : null;
  const {
    audioLab,
    updateAudioLab,
    setAudioPassMode,
    refreshAudioDeviceName,
    openOutputSwitcher,
    deviceName,
  } = useAudio();

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [verifyModalVisible, setVerifyModalVisible] = useState(false);
  const [monoStatus, setMonoStatus] = useState(() => getMonochromeSessionStatus());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const passModeTapRef = useRef(0);

  useEffect(() => {
    void refreshAudioDeviceName();
  }, [refreshAudioDeviceName]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    void hydrateMonochromeSession().then(() => setMonoStatus(getMonochromeSessionStatus()));
    const unsub = subscribeMonochromeSession(() => {
      setMonoStatus(getMonochromeSessionStatus());
    });
    return unsub;
  }, []);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMsg(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const handleSelectPassMode = useCallback(
    async (mode: AudioPassMode) => {
      haptics.selection();
      const tapId = ++passModeTapRef.current;
      const result = await setAudioPassMode(mode);
      if (tapId !== passModeTapRef.current) return;
      if (mode === 'song_rate') {
        showToast('Song Rate active — clean default output');
      } else if (result.applied && result.appliedMode === mode) {
        showToast('Bit-Perfect USB DAC active');
      } else {
        showToast(
          result.reason ??
            'Bit-Perfect USB DAC requires an Android 14+ build with a USB DAC.'
        );
      }
    },
    [haptics, setAudioPassMode, showToast]
  );

  const handleClearMonochromeSession = useCallback(async () => {
    haptics.light();
    await clearMonochromeSession();
    clearMonochromeCooldown();
    showToast('Monochrome session cleared');
  }, [haptics, showToast]);

  const activePassMode: AudioPassMode =
    audioLab.audioPassMode === 'song_rate' ? 'song_rate' : 'bit_perfect';

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Header */}
        <View style={[styles.topBar, tabletColumnStyle]}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/settings');
            }}
            style={[
              styles.iconButton,
              { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder },
            ]}
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.topTitleWrap}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>
              AudioLab & Lossless
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Raw uncompressed FLAC & output routing
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[styles.scrollContent, tabletColumnStyle]}
          showsVerticalScrollIndicator={false}
        >
          {toastMsg ? (
            <YumaGlassCard
              backgroundColor={hexToRgba(palette.primary, 0.2)}
              borderColor={hexToRgba(palette.primary, 0.45)}
              style={styles.toastCard}
            >
              <Text style={[styles.toastText, { color: palette.onSurface }]}>
                {toastMsg}
              </Text>
            </YumaGlassCard>
          ) : null}

          {/* Lossless FLAC & Monochrome */}
          <View style={styles.section}>
            <SectionHeader
              title="Lossless FLAC (Monochrome)"
              subtitle="Zero DSP · Verify once per session"
            />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Prefer Lossless FLAC"
                description="Try Monochrome FLAC before JioSaavn 320k AAC & YouTube Opus"
                icon={<Radio size={22} color={palette.primary} />}
                checked={audioLab.flacEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ flacEnabled: checked })}
              />

              {audioLab.flacEnabled ? (
                <YumaGlassCard style={styles.innerPanel}>
                  <View style={styles.inputGroup}>
                    <Text style={[styles.inputLabel, { color: palette.onSurfaceVariant }]}>
                      Monochrome Session
                    </Text>
                    <View
                      style={[
                        styles.providerRow,
                        {
                          backgroundColor: hexToRgba(palette.surfaceContainerHigh, 0.6),
                          borderColor: palette.glassBorder,
                        },
                      ]}
                    >
                      <ShieldCheck
                        size={20}
                        color={monoStatus.active ? '#4ADE80' : palette.onSurfaceVariant}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.providerName, { color: palette.onSurface }]}>
                          {monoStatus.active ? 'Verified & Active' : 'Verification needed'}
                        </Text>
                        <Text style={[styles.providerDesc, { color: palette.onSurfaceVariant }]}>
                          {monoStatus.active
                            ? `Expires in ~${Math.max(1, Math.round(monoStatus.remainingSec / 60))} min`
                            : 'Complete the check once to unlock Monochrome FLAC'}
                        </Text>
                      </View>
                      {monoStatus.active ? (
                        <YumaPressable
                          onPress={() => void handleClearMonochromeSession()}
                          hitSlop={8}
                        >
                          <Trash2 size={18} color={palette.error} />
                        </YumaPressable>
                      ) : null}
                    </View>
                    <YumaPressable
                      onPress={() => {
                        haptics.click();
                        setVerifyModalVisible(true);
                      }}
                      style={[styles.eqActionBtn, { backgroundColor: palette.primary }]}
                    >
                      <ShieldCheck size={17} color={palette.onPrimary} />
                      <Text style={[styles.eqActionText, { color: palette.onPrimary }]}>
                        {monoStatus.active ? 'Re-verify Monochrome' : 'Verify Monochrome'}
                      </Text>
                    </YumaPressable>
                  </View>
                </YumaGlassCard>
              ) : null}
            </YumaSegmentGroup>
          </View>

          {/* AudioPass / USB DAC */}
          <View style={styles.section}>
            <SectionHeader
              title="Output Routing"
              subtitle="Zero DSP · USB DAC bypass on Android 14+"
            />
            <YumaSegmentGroup>
              {AUDIO_PASS_OPTIONS.map((opt) => (
                <YumaPreferenceRow
                  key={opt.mode}
                  title={opt.title}
                  description={opt.description}
                  selected={activePassMode === opt.mode}
                  badge={activePassMode === opt.mode ? 'Active' : undefined}
                  icon={
                    opt.mode === 'bit_perfect' ? (
                      <Usb size={20} color={palette.primary} />
                    ) : (
                      <Cable size={20} color={palette.secondary} />
                    )
                  }
                  onPress={() => {
                    void handleSelectPassMode(opt.mode);
                  }}
                />
              ))}
              <YumaPreferenceRow
                title="Open Output Switcher"
                description={deviceName ? `Active: ${deviceName}` : 'Switch speaker, Bluetooth or USB DAC'}
                icon={<Speaker size={22} color={palette.primary} />}
                showChevron
                onPress={() => {
                  haptics.click();
                  void openOutputSwitcher();
                }}
              />
            </YumaSegmentGroup>
          </View>
        </ScrollView>

        <MonochromeVerifyModal
          visible={verifyModalVisible}
          onClose={() => setVerifyModalVisible(false)}
          onVerified={() => {
            clearMonochromeCooldown();
            setMonoStatus(getMonochromeSessionStatus());
            showToast('Monochrome verified — FLAC active');
          }}
        />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeArea: { flex: 1 },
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
  topTitleWrap: { flex: 1 },
  topTitle: { fontFamily: FontFamily.bold, fontSize: 18 },
  topSubtitle: { fontFamily: FontFamily.regular, fontSize: 12 },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: 160,
    gap: Spacing.lg,
  },
  toastCard: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    alignItems: 'center',
  },
  toastText: { fontFamily: FontFamily.semibold, fontSize: 13 },
  section: { gap: Spacing.sm },
  innerPanel: { padding: Spacing.md, gap: Spacing.md },
  eqActionBtn: {
    height: 44,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
  },
  eqActionText: { fontFamily: FontFamily.semibold, fontSize: 13 },
  inputGroup: { gap: 8 },
  inputLabel: { fontFamily: FontFamily.medium, fontSize: 12 },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    borderWidth: 0.5,
  },
  providerName: { fontFamily: FontFamily.semibold, fontSize: 13.5 },
  providerDesc: { fontFamily: FontFamily.regular, fontSize: 11.5 },
});
