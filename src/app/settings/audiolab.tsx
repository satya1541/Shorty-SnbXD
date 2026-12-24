import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import {
  ArrowLeft,
  AudioLines,
  Cable,
  ClipboardPaste,
  Disc3,
  Download,
  Headphones,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sliders,
  AudioWaveform,
  Speaker,
  Trash2,
  Usb,
  Waves,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaChip,
  YumaElasticSlider,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaSwitchRow,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { MonochromeVerifyModal } from '@/components/settings/MonochromeVerifyModal';
import {
  clearMonochromeCooldown,
  clearMonochromeSession,
  getMonochromeSessionStatus,
  hydrateMonochromeSession,
  subscribeMonochromeSession,
} from '@/services/api/flac';
import {
  AUDIO_LAB_PRESETS,
  AUDIO_LAB_PRESET_LIST,
  AudioLabBridge,
  EQ_FREQUENCY_LABELS,
  createEqBands,
  exportEqPresetJson,
  importEqPresetJson,
} from '@/services/media';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { AcousticPresetId, AudioPassMode } from '@/types/music';

const AUDIO_PASS_OPTIONS: Array<{
  mode: AudioPassMode;
  title: string;
  description: string;
}> = [
  {
    mode: 'song_rate',
    title: 'Song Rate',
    description: 'Matches track sample rate automatically',
  },
  {
    mode: 'bit_perfect',
    title: 'Bit-Perfect',
    description: 'Bypass mixer resampling when supported',
  },
  {
    mode: 'exclusive_usb',
    title: 'Exclusive USB',
    description: 'Direct exclusive path to USB audio interface',
  },
  {
    mode: 'exclusive_dac',
    title: 'Exclusive DAC',
    description: 'Hardware clock control for external DAC',
  },
  {
    mode: 'direct_usb',
    title: 'Direct USB',
    description: 'Raw USB Audio Class streaming',
  },
];

export default function AudioLabSettingsScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { audioLab, updateAudioLab, openOutputSwitcher, deviceName } = useAudio();

  const bridgeStatus = useMemo(() => AudioLabBridge.getStatus(), []);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [verifyModalVisible, setVerifyModalVisible] = useState(false);
  const [monoStatus, setMonoStatus] = useState(() => getMonochromeSessionStatus());

  useEffect(() => {
    void hydrateMonochromeSession().then(() => setMonoStatus(getMonochromeSessionStatus()));
    const unsub = subscribeMonochromeSession(() => {
      setMonoStatus(getMonochromeSessionStatus());
    });
    return unsub;
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const handleSelectPreset = useCallback(
    (presetId: AcousticPresetId) => {
      haptics.selection();
      const preset = AUDIO_LAB_PRESETS[presetId];
      if (!preset) return;
      void updateAudioLab({
        presetId,
        bands: createEqBands(preset.gainsDb),
        bassBoost: preset.bassBoost,
        virtualizer: preset.virtualizer,
        ...(preset.spatialEnabled !== undefined ? { spatialEnabled: preset.spatialEnabled } : {}),
        ...(preset.stageEnabled !== undefined ? { stageEnabled: preset.stageEnabled } : {}),
      });
    },
    [haptics, updateAudioLab]
  );

  const handleBandChange = useCallback(
    (index: number, nextGainDb: number) => {
      const snapped = Math.round(nextGainDb * 2) / 2;
      const nextBands = audioLab.bands.map((band, i) =>
        i === index ? { ...band, gainDb: snapped } : band
      );
      void updateAudioLab({ bands: nextBands });
    },
    [audioLab.bands, updateAudioLab]
  );

  const handleExportEq = useCallback(async () => {
    haptics.click();
    const json = exportEqPresetJson(audioLab);
    try {
      await Clipboard.setStringAsync(json);
      if (Platform.OS !== 'web') {
        const file = new File(Paths.cache, `shorty-eq-${audioLab.presetId}.json`);
        if (file.exists) file.delete();
        file.create({ overwrite: true });
        await file.write(json);
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(file.uri, {
            mimeType: 'application/json',
            dialogTitle: 'Export EQ Preset JSON',
          });
        }
      }
      showToast('EQ preset copied & exported');
      haptics.confirm();
    } catch {
      showToast('Copied EQ JSON to clipboard');
    }
  }, [audioLab, haptics, showToast]);

  const handleImportEq = useCallback(async () => {
    haptics.click();
    try {
      const text = await Clipboard.getStringAsync();
      if (!text.trim()) {
        showToast('Clipboard is empty — copy EQ JSON first');
        haptics.reject();
        return;
      }
      const imported = importEqPresetJson(text);
      await updateAudioLab(imported.patch);
      showToast(`Imported "${imported.name}"`);
      haptics.confirm();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid EQ JSON');
      haptics.reject();
    }
  }, [haptics, showToast, updateAudioLab]);

  const handleClearMonochromeSession = useCallback(async () => {
    haptics.light();
    await clearMonochromeSession();
    clearMonochromeCooldown();
    showToast('Monochrome session cleared');
  }, [haptics, showToast]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Header */}
        <View style={styles.topBar}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/settings');
            }}
            style={[styles.iconButton, { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder }]}
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.topTitleWrap}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>
              AudioLab & Lossless
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              DSP, Crossmix, FLAC & AudioPass
            </Text>
          </View>
          <View
            style={[
              styles.dspPill,
              {
                backgroundColor: hexToRgba(
                  bridgeStatus.supported ? '#4ADE80' : palette.primary,
                  0.16
                ),
              },
            ]}
          >
            <View
              style={[
                styles.dspDot,
                { backgroundColor: bridgeStatus.supported ? '#4ADE80' : palette.primary },
              ]}
            />
            <Text
              style={[
                styles.dspPillText,
                { color: bridgeStatus.supported ? '#4ADE80' : palette.primary },
              ]}
            >
              {bridgeStatus.supported ? 'Native DSP' : 'Preview'}
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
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

          {/* 10-Band Parametric EQ */}
          <View style={styles.section}>
            <SectionHeader
              title="Parametric 10-Band EQ"
              subtitle={bridgeStatus.supported ? 'Hardware session active' : 'Tuning saved for dev builds'}
              actionLabel={audioLab.eqEnabled ? 'Reset' : undefined}
              onActionPress={audioLab.eqEnabled ? () => handleSelectPreset('flat') : undefined}
            />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Enable Equalizer"
                description="10-band parametric shaping (-12dB to +12dB)"
                icon={<Sliders size={22} color={palette.primary} />}
                checked={audioLab.eqEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ eqEnabled: checked })}
              />

              {audioLab.eqEnabled ? (
                <YumaGlassCard style={styles.innerPanel}>
                  {/* 8 Preset Chips */}
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.presetScroll}
                  >
                    {AUDIO_LAB_PRESET_LIST.map((preset) => (
                      <YumaChip
                        key={preset.id}
                        label={preset.label}
                        selected={audioLab.presetId === preset.id}
                        onPress={() => handleSelectPreset(preset.id)}
                      />
                    ))}
                  </ScrollView>

                  {/* 10 Band Sliders */}
                  <View style={styles.bandList}>
                    {audioLab.bands.map((band, idx) => (
                      <View key={band.frequencyHz} style={styles.bandRow}>
                        <Text style={[styles.bandFreq, { color: palette.onSurfaceVariant }]}>
                          {EQ_FREQUENCY_LABELS[idx] ?? band.frequencyHz}
                        </Text>
                        <View style={styles.bandSliderWrap}>
                          <YumaElasticSlider
                            value={band.gainDb}
                            min={-12}
                            max={12}
                            onValueChange={(val) => handleBandChange(idx, val)}
                            accessibilityLabel={`${EQ_FREQUENCY_LABELS[idx]} Hz`}
                          />
                        </View>
                        <Text style={[styles.bandValue, { color: palette.primary }]}>
                          {band.gainDb > 0 ? `+${band.gainDb.toFixed(1)}` : band.gainDb.toFixed(1)}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {/* BassBoost & Virtualizer */}
                  <View style={styles.sliderBlock}>
                    <View style={styles.sliderHeader}>
                      <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                        Bass Boost
                      </Text>
                      <Text style={[styles.sliderReadout, { color: palette.primary }]}>
                        {Math.round(audioLab.bassBoost / 10)}%
                      </Text>
                    </View>
                    <YumaElasticSlider
                      value={audioLab.bassBoost}
                      min={0}
                      max={1000}
                      onValueChange={(v) => void updateAudioLab({ bassBoost: Math.round(v) })}
                      stardust
                    />
                  </View>

                  <View style={styles.sliderBlock}>
                    <View style={styles.sliderHeader}>
                      <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                        Virtualizer
                      </Text>
                      <Text style={[styles.sliderReadout, { color: palette.primary }]}>
                        {Math.round(audioLab.virtualizer / 10)}%
                      </Text>
                    </View>
                    <YumaElasticSlider
                      value={audioLab.virtualizer}
                      min={0}
                      max={1000}
                      onValueChange={(v) => void updateAudioLab({ virtualizer: Math.round(v) })}
                    />
                  </View>

                  {/* Export / Import EQ JSON */}
                  <View style={styles.eqActionsRow}>
                    <YumaPressable
                      onPress={() => void handleExportEq()}
                      style={[styles.eqActionBtn, { backgroundColor: hexToRgba(palette.primary, 0.16) }]}
                    >
                      <Download size={16} color={palette.primary} />
                      <Text style={[styles.eqActionText, { color: palette.primary }]}>
                        Export JSON
                      </Text>
                    </YumaPressable>
                    <YumaPressable
                      onPress={() => void handleImportEq()}
                      style={[styles.eqActionBtn, { backgroundColor: hexToRgba(palette.secondary, 0.16) }]}
                    >
                      <ClipboardPaste size={16} color={palette.secondary} />
                      <Text style={[styles.eqActionText, { color: palette.secondary }]}>
                        Import Clipboard
                      </Text>
                    </YumaPressable>
                  </View>
                </YumaGlassCard>
              ) : null}
            </YumaSegmentGroup>
          </View>

          {/* AudioFX */}
          <View style={styles.section}>
            <SectionHeader title="AudioFX" subtitle="Spatial & atmospheric processing" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="8D Audio"
                description="Orbiting binaural panning around your head"
                icon={<Headphones size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={audioLab.eightDEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ eightDEnabled: checked })}
              />
              {audioLab.eightDEnabled ? (
                <YumaGlassCard style={styles.disclosureSliderCard}>
                  <View style={styles.sliderHeader}>
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      8D Orbit Speed
                    </Text>
                    <Text style={[styles.sliderReadout, { color: palette.secondary }]}>
                      {audioLab.eightDSpeed.toFixed(1)} Hz
                    </Text>
                  </View>
                  <YumaElasticSlider
                    value={audioLab.eightDSpeed}
                    min={0.1}
                    max={2.0}
                    onValueChange={(v) =>
                      void updateAudioLab({ eightDSpeed: Math.round(v * 10) / 10 })
                    }
                    activeTrackColor={palette.secondary}
                  />
                </YumaGlassCard>
              ) : null}

              <YumaSwitchRow
                title="Reverb"
                description="Concert hall acoustic decay tail"
                icon={<Waves size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={audioLab.reverbEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ reverbEnabled: checked })}
              />
              {audioLab.reverbEnabled ? (
                <YumaGlassCard style={styles.disclosureSliderCard}>
                  <View style={styles.sliderHeader}>
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      Reverb Wet Mix
                    </Text>
                    <Text style={[styles.sliderReadout, { color: palette.tertiary }]}>
                      {Math.round(audioLab.reverbWet * 100)}%
                    </Text>
                  </View>
                  <YumaElasticSlider
                    value={audioLab.reverbWet}
                    min={0}
                    max={1}
                    onValueChange={(v) =>
                      void updateAudioLab({ reverbWet: Math.round(v * 100) / 100 })
                    }
                    activeTrackColor={palette.tertiary}
                  />
                </YumaGlassCard>
              ) : null}

              <YumaSwitchRow
                title="Spatial Audio"
                description="Expanded stereo image depth"
                icon={<AudioWaveform size={22} color={palette.primary} />}
                checked={audioLab.spatialEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ spatialEnabled: checked })}
              />
              <YumaSwitchRow
                title="Virtual Stage"
                description="Front-facing studio monitor presentation"
                icon={<Speaker size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={audioLab.stageEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ stageEnabled: checked })}
              />
              <YumaSwitchRow
                title="EBU R128 Loudness"
                description="Bypassed natively to avoid limiter compression & clipping"
                icon={<AudioLines size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={audioLab.loudnessNormalization}
                onCheckedChange={(checked) =>
                  void updateAudioLab({ loudnessNormalization: checked })
                }
              />
            </YumaSegmentGroup>
          </View>

          {/* Crossmix DJ Transitions */}
          <View style={styles.section}>
            <SectionHeader title="Crossmix DJ Transitions" subtitle="Beat-matched bass-swap fades" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Enable Crossmix"
                description="Auto-match tempo & blend outgoing tracks"
                icon={<Disc3 size={22} color={palette.primary} />}
                checked={audioLab.crossmixEnabled}
                onCheckedChange={(checked) => void updateAudioLab({ crossmixEnabled: checked })}
              />
              {audioLab.crossmixEnabled ? (
                <YumaGlassCard style={styles.disclosureSliderCard}>
                  <View style={styles.sliderHeader}>
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      Transition Length
                    </Text>
                    <Text style={[styles.sliderReadout, { color: palette.primary }]}>
                      {Math.round(audioLab.crossmixSeconds)}s
                    </Text>
                  </View>
                  <YumaElasticSlider
                    value={audioLab.crossmixSeconds}
                    min={1}
                    max={16}
                    onValueChange={(v) => void updateAudioLab({ crossmixSeconds: Math.round(v) })}
                  />
                </YumaGlassCard>
              ) : null}
            </YumaSegmentGroup>
          </View>

          {/* Lossless FLAC & Monochrome */}
          <View style={styles.section}>
            <SectionHeader title="Lossless FLAC (Monochrome)" subtitle="On by default · Verify once per session" />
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
                        <YumaPressable onPress={() => void handleClearMonochromeSession()} hitSlop={8}>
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

                  <View style={styles.inputGroup}>
                    <Text style={[styles.inputLabel, { color: palette.onSurfaceVariant }]}>
                      Monochrome Server URL
                    </Text>
                    <TextInput
                      value={audioLab.monochromeUrl}
                      onChangeText={(v) => void updateAudioLab({ monochromeUrl: v })}
                      placeholder="https://tracks.monochrome.st"
                      placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[
                        styles.textInput,
                        {
                          color: palette.onSurface,
                          borderColor: palette.outlineVariant,
                          backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                        },
                      ]}
                    />
                  </View>
                </YumaGlassCard>
              ) : null}
            </YumaSegmentGroup>
          </View>

          {/* AudioPass / USB DAC */}
          <View style={styles.section}>
            <SectionHeader title="AudioPass & USB DAC" subtitle="Bit-perfect output routing" />
            <YumaSegmentGroup>
              {AUDIO_PASS_OPTIONS.map((opt) => (
                <YumaPreferenceRow
                  key={opt.mode}
                  title={opt.title}
                  description={opt.description}
                  selected={audioLab.audioPassMode === opt.mode}
                  badge={audioLab.audioPassMode === opt.mode ? 'Active' : undefined}
                  icon={
                    opt.mode.includes('usb') ? (
                      <Usb size={20} color={palette.primary} />
                    ) : (
                      <Cable size={20} color={palette.secondary} />
                    )
                  }
                  onPress={() => {
                    haptics.selection();
                    void updateAudioLab({ audioPassMode: opt.mode });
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

          {/* Reset row */}
          <YumaSegmentGroup>
            <YumaPreferenceRow
              title="Reset AudioLab Defaults"
              description="Clear EQ, effects and return to Song Rate"
              icon={<RotateCcw size={20} color={palette.error} />}
              iconBackgroundColor={hexToRgba(palette.error, 0.14)}
              onPress={() => {
                haptics.medium();
                handleSelectPreset('flat');
                void updateAudioLab({
                  eqEnabled: false,
                  eightDEnabled: false,
                  reverbEnabled: false,
                  spatialEnabled: false,
                  stageEnabled: false,
                  crossmixEnabled: false,
                  audioPassMode: 'song_rate',
                });
                showToast('AudioLab reset to defaults');
              }}
            />
          </YumaSegmentGroup>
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
  dspPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.pill,
  },
  dspDot: { width: 7, height: 7, borderRadius: 4 },
  dspPillText: { fontFamily: FontFamily.semibold, fontSize: 11.5 },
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
  disclosureSliderCard: { paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm + 4, gap: 4 },
  presetScroll: { gap: Spacing.sm, paddingVertical: 2 },
  bandList: { gap: 2 },
  bandRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  bandFreq: { fontFamily: FontFamily.medium, fontSize: 11.5, width: 32 },
  bandSliderWrap: { flex: 1 },
  bandValue: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
    width: 38,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  sliderBlock: { gap: 2 },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sliderTitle: { fontFamily: FontFamily.semibold, fontSize: 13.5 },
  sliderReadout: {
    fontFamily: FontFamily.bold,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  eqActionsRow: { flexDirection: 'row', gap: Spacing.sm },
  eqActionBtn: {
    flex: 1,
    height: 44,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
  },
  eqActionText: { fontFamily: FontFamily.semibold, fontSize: 13 },
  inputGroup: { gap: 6 },
  inputLabel: { fontFamily: FontFamily.medium, fontSize: 12 },
  textInput: {
    height: 44,
    borderRadius: Radius.sm,
    borderWidth: 0.75,
    paddingHorizontal: Spacing.sm + 4,
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
  },
  providerList: { gap: 6 },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    borderWidth: 0.5,
  },
  providerRank: { fontFamily: FontFamily.extrabold, fontSize: 14, width: 18, textAlign: 'center' },
  providerName: { fontFamily: FontFamily.semibold, fontSize: 13.5 },
  providerDesc: { fontFamily: FontFamily.regular, fontSize: 11.5 },
  orderBtn: { padding: 6 },
  addonInputRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addonItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.sm,
  },
  addonText: { fontFamily: FontFamily.regular, fontSize: 12.5, flex: 1 },
});
