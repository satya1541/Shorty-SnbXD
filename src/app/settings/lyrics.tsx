import { router } from 'expo-router';
import {
  ArrowLeft,
  Languages,
  Subtitles,
  Timer,
} from 'lucide-react-native';
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaElasticSlider,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaSwitchRow,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

const LYRICS_PROVIDERS: { name: string; type: string; rank: number; status: 'full' | 'partial' }[] = [
  { name: 'lrc.red', type: 'Word-synced TTML (by ISRC) · Live', rank: 1, status: 'full' },
  { name: 'YouLy+', type: 'Word-synced TTML (binimum.org) · Live', rank: 2, status: 'full' },
  { name: 'LRCLIB', type: 'Line-synced open library · Live', rank: 3, status: 'full' },
  { name: 'BetterLyrics', type: 'Cached tracks only (401 uncached)', rank: 4, status: 'partial' },
  { name: 'Unison', type: 'Partial (global meta lookup)', rank: 5, status: 'partial' },
  { name: 'KuGou', type: 'Partial (global / East Asian)', rank: 6, status: 'partial' },
  { name: 'YouTube Music', type: 'In-app InnerTube browse fallback', rank: 7, status: 'partial' },
];

export default function LyricsSettingsScreen() {
  const { palette, appearance, updateAppearance, haptics } = useTheme();
  const { updateLyricsOffset } = useAudio();
  const { isTablet, isLargeTablet } = useTabletLayout();
  const tabletColumnStyle = isTablet
    ? { maxWidth: isLargeTablet ? 760 : 680, width: '100%' as const, alignSelf: 'center' as const }
    : null;

  const offsetSeconds = appearance.lyricsOffsetMs / 1000;

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={[styles.topBar, tabletColumnStyle]}>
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
              Lyrics
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Timing, romanization & provider status
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[styles.scrollContent, tabletColumnStyle]}
          showsVerticalScrollIndicator={false}
        >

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

          {/* 7-Provider Waterfall Status */}
          <View style={styles.section}>
            <SectionHeader
              title="Lyrics Waterfall"
              subtitle="Green = fully live · Amber = partial or cached-only"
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
                    <View
                      style={[
                        styles.activeDot,
                        { backgroundColor: p.status === 'full' ? '#4ADE80' : '#FBBF24' },
                      ]}
                    />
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
