import { router } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  Languages,
  Subtitles,
  Timer,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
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
import {
  DEFAULT_AI_CONFIG,
  getAiConfig,
  updateAiConfig,
} from '@/services/storage';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { AiConfig } from '@/types/music';

const LYRICS_PROVIDERS: Array<{ name: string; type: string; rank: number }> = [
  { name: 'BetterLyrics', type: 'Word-synced TTML', rank: 1 },
  { name: 'YouLy+', type: '5-mirror rich word sync', rank: 2 },
  { name: 'Unison', type: 'Community synced + translations', rank: 3 },
  { name: 'LRCLIB', type: 'Line-synced open library', rank: 4 },
  { name: 'SimpMusic', type: 'Fast LRC fallback', rank: 5 },
  { name: 'KuGou', type: 'KRC word-timing fallback', rank: 6 },
  { name: 'YouTube Music', type: 'Official browse lyrics', rank: 7 },
];

const AI_PROVIDERS: Array<{ value: AiConfig['provider']; label: string }> = [
  { value: 'none', label: 'Off' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'claude', label: 'Claude' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'custom', label: 'Custom' },
];

const DEFAULT_MODELS: Record<AiConfig['provider'], string> = {
  none: '',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  claude: 'claude-3-5-haiku-latest',
  openrouter: 'openai/gpt-4o-mini',
  custom: '',
};

const DEFAULT_URLS: Record<AiConfig['provider'], string> = {
  none: '',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  claude: 'https://api.anthropic.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  custom: '',
};

export default function LyricsSettingsScreen() {
  const { palette, appearance, updateAppearance, haptics } = useTheme();
  const { updateLyricsOffset } = useAudio();

  const [aiConfig, setAiConfigState] = useState<AiConfig>(DEFAULT_AI_CONFIG);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getAiConfig()
      .then((cfg) => {
        if (active) setAiConfigState(cfg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const flashSaved = useCallback((text: string) => {
    setSavedNotice(text);
    setTimeout(() => {
      setSavedNotice((prev) => (prev === text ? null : prev));
    }, 2000);
  }, []);

  const patchAi = useCallback(
    async (patch: Partial<AiConfig>, notice?: string) => {
      setAiConfigState((prev) => ({ ...prev, ...patch }));
      const next = await updateAiConfig(patch);
      setAiConfigState(next);
      if (notice) flashSaved(notice);
    },
    [flashSaved]
  );

  const offsetSeconds = appearance.lyricsOffsetMs / 1000;

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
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
              Lyrics & AI
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              7-provider waterfall & BYO-Key translation
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {savedNotice ? (
            <YumaGlassCard
              backgroundColor={hexToRgba('#4ADE80', 0.14)}
              borderColor={hexToRgba('#4ADE80', 0.4)}
              style={styles.toastCard}
            >
              <CheckCircle2 size={16} color="#4ADE80" />
              <Text style={[styles.toastText, { color: palette.onSurface }]}>
                {savedNotice}
              </Text>
            </YumaGlassCard>
          ) : null}

          {/* Timing & Display */}
          <View style={styles.section}>
            <SectionHeader
              title="Timing & Display"
              actionLabel={appearance.lyricsOffsetMs !== 0 ? 'Reset' : undefined}
              onActionPress={
                appearance.lyricsOffsetMs !== 0
                  ? () => {
                      haptics.click();
                      updateAppearance({ lyricsOffsetMs: 0 });
                      updateLyricsOffset(0);
                    }
                  : undefined
              }
            />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Romanize Lyrics"
                description="Transliterate Hangul, Kana, Devanagari & Cyrillic"
                icon={<Languages size={22} color={palette.primary} />}
                checked={appearance.romanizeLyrics}
                onCheckedChange={(checked) => updateAppearance({ romanizeLyrics: checked })}
              />

              <YumaGlassCard style={styles.sliderCard}>
                <View style={styles.sliderHeader}>
                  <View style={styles.sliderLabelRow}>
                    <Timer size={18} color={palette.secondary} />
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      Sync Offset
                    </Text>
                  </View>
                  <Text style={[styles.sliderValue, { color: palette.secondary }]}>
                    {offsetSeconds > 0
                      ? `+${offsetSeconds.toFixed(1)}s`
                      : `${offsetSeconds.toFixed(1)}s`}
                  </Text>
                </View>
                <YumaElasticSlider
                  value={offsetSeconds}
                  min={-5}
                  max={5}
                  activeTrackColor={palette.secondary}
                  onValueChange={(sec) => {
                    const ms = Math.round(sec * 2) * 500;
                    updateAppearance({ lyricsOffsetMs: ms });
                    updateLyricsOffset(ms);
                  }}
                />
              </YumaGlassCard>
            </YumaSegmentGroup>
          </View>

          {/* BYO-Key AI */}
          <View style={styles.section}>
            <SectionHeader
              title="BYO-Key AI Assistant"
              subtitle="Translate & explain lyric meanings privately"
            />
            <YumaSegmentGroup>
              <YumaGlassCard style={styles.panelCard}>
                <View style={styles.aiHeaderRow}>
                  <Languages size={18} color={palette.primary} />
                  <Text style={[styles.panelTitle, { color: palette.onSurface }]}>
                    AI Provider
                  </Text>
                </View>
                <View style={styles.chipWrap}>
                  {AI_PROVIDERS.map((opt) => (
                    <YumaChip
                      key={opt.value}
                      label={opt.label}
                      selected={aiConfig.provider === opt.value}
                      onPress={() => {
                        haptics.selection();
                        void patchAi(
                          {
                            provider: opt.value,
                            model: aiConfig.model || DEFAULT_MODELS[opt.value],
                            baseUrl: aiConfig.baseUrl || DEFAULT_URLS[opt.value],
                          },
                          opt.value === 'none' ? 'AI disabled' : `Selected ${opt.label}`
                        );
                      }}
                    />
                  ))}
                </View>
              </YumaGlassCard>

              {aiConfig.provider !== 'none' ? (
                <YumaGlassCard style={styles.panelCard}>
                  <View style={styles.inputGroup}>
                    <Text style={[styles.inputLabel, { color: palette.onSurfaceVariant }]}>
                      API Key (stored in SecureStore)
                    </Text>
                    <TextInput
                      value={aiConfig.apiKey}
                      onChangeText={(v) => void patchAi({ apiKey: v })}
                      placeholder="sk-..."
                      placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                      secureTextEntry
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

                  <View style={styles.inputGroup}>
                    <Text style={[styles.inputLabel, { color: palette.onSurfaceVariant }]}>
                      Base URL
                    </Text>
                    <TextInput
                      value={aiConfig.baseUrl}
                      onChangeText={(v) => void patchAi({ baseUrl: v })}
                      placeholder={DEFAULT_URLS[aiConfig.provider] || 'https://api.example.com/v1'}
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

                  <View style={styles.inputGroup}>
                    <Text style={[styles.inputLabel, { color: palette.onSurfaceVariant }]}>
                      Model Name
                    </Text>
                    <TextInput
                      value={aiConfig.model}
                      onChangeText={(v) => void patchAi({ model: v })}
                      placeholder={DEFAULT_MODELS[aiConfig.provider] || 'model-id'}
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

                  <View style={styles.inputGroup}>
                    <Text style={[styles.inputLabel, { color: palette.onSurfaceVariant }]}>
                      Target Translation Language
                    </Text>
                    <TextInput
                      value={aiConfig.targetLanguage}
                      onChangeText={(v) => void patchAi({ targetLanguage: v })}
                      placeholder="en, hi, ja, es..."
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

          {/* 7-Provider Waterfall Status */}
          <View style={styles.section}>
            <SectionHeader
              title="Lyrics Waterfall"
              subtitle="Queried concurrently for fastest word sync"
            />
            <YumaSegmentGroup>
              {LYRICS_PROVIDERS.map((p) => (
                <YumaPreferenceRow
                  key={p.name}
                  title={p.name}
                  description={p.type}
                  icon={<Subtitles size={20} color={palette.primary} />}
                  badge={`#${p.rank}`}
                  trailing={
                    <View style={[styles.activeDot, { backgroundColor: '#4ADE80' }]} />
                  }
                />
              ))}
            </YumaSegmentGroup>
          </View>
        </ScrollView>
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    padding: Spacing.sm + 2,
  },
  toastText: { fontFamily: FontFamily.semibold, fontSize: 13 },
  section: { gap: Spacing.sm },
  sliderCard: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 6,
    gap: 4,
  },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sliderLabelRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  sliderTitle: { fontFamily: FontFamily.bold, fontSize: 15 },
  sliderValue: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  panelCard: { padding: Spacing.md, gap: Spacing.md },
  aiHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  panelTitle: { fontFamily: FontFamily.bold, fontSize: 15 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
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
  activeDot: { width: 8, height: 8, borderRadius: 4 },
});
