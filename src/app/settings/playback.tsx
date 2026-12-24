import { router } from 'expo-router';
import {
  ArrowLeft,
  FastForward,
  Flame,
  Gauge,
  Infinity as InfinityIcon,
  Layers,
  Music2,
  ShieldAlert,
  Shuffle,
  SkipForward,
  ThumbsDown,
  VideoOff,
} from 'lucide-react-native';
import React, { useCallback } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaChip,
  YumaElasticSlider,
  YumaGlassCard,
  YumaPressable,
  YumaSegmentGroup,
  YumaSwitchRow,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { SponsorCategory, StreamingQuality } from '@/types/music';

const QUALITY_OPTIONS: Array<{ value: StreamingQuality; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'very_high', label: 'Very High' },
  { value: 'lossless', label: 'Lossless' },
];

const SPONSOR_CATEGORIES: Array<{ value: SponsorCategory; label: string }> = [
  { value: 'music_offtopic', label: 'Non-Music' },
  { value: 'intro', label: 'Intro' },
  { value: 'outro', label: 'Outro' },
  { value: 'sponsor', label: 'Sponsor' },
  { value: 'selfpromo', label: 'Self-Promo' },
];

export default function PlaybackSettingsScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { playbackSettings, updatePlaybackSettings } = useAudio();

  const toggleSponsorCategory = useCallback(
    (category: SponsorCategory) => {
      haptics.selection();
      const exists = playbackSettings.sponsorCategories.includes(category);
      const next = exists
        ? playbackSettings.sponsorCategories.filter((c) => c !== category)
        : [...playbackSettings.sponsorCategories, category];
      void updatePlaybackSettings({ sponsorCategories: next });
    },
    [haptics, playbackSettings.sponsorCategories, updatePlaybackSettings]
  );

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
              Playback & Queue
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Transitions, quality, speed & filters
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Transitions & Queue */}
          <View style={styles.section}>
            <SectionHeader title="Transitions & Automix" />
            <YumaSegmentGroup>
              <YumaGlassCard style={styles.sliderCard}>
                <View style={styles.sliderHeader}>
                  <View style={styles.sliderLabelRow}>
                    <Layers size={18} color={palette.primary} />
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      Crossfade
                    </Text>
                  </View>
                  <Text style={[styles.sliderValue, { color: palette.primary }]}>
                    {playbackSettings.crossfadeSeconds === 0
                      ? 'Off'
                      : `${playbackSettings.crossfadeSeconds}s`}
                  </Text>
                </View>
                <YumaElasticSlider
                  value={playbackSettings.crossfadeSeconds}
                  min={0}
                  max={12}
                  onValueChange={(v) =>
                    void updatePlaybackSettings({ crossfadeSeconds: Math.round(v) })
                  }
                />
              </YumaGlassCard>

              <YumaSwitchRow
                title="Gapless Playback"
                description="Preload next track for 0ms transitions"
                icon={<SkipForward size={22} color={palette.primary} />}
                checked={playbackSettings.gaplessEnabled}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ gaplessEnabled: checked })
                }
              />
              <YumaSwitchRow
                title="Infinite Automix"
                description="Auto-append similar songs when queue nears the end"
                icon={<InfinityIcon size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={playbackSettings.autoLoadMore}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ autoLoadMore: checked })
                }
              />
              <YumaSwitchRow
                title="Prefer JioSaavn"
                description="Prioritize 320k AAC streams for Indian & pop catalogs"
                icon={<Flame size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={playbackSettings.preferJioSaavn}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ preferJioSaavn: checked })
                }
              />
            </YumaSegmentGroup>
          </View>

          {/* Streaming Quality */}
          <View style={styles.section}>
            <SectionHeader title="Streaming Quality" subtitle="Higher quality uses more data" />
            <YumaGlassCard style={styles.chipsCard}>
              <View style={styles.chipWrap}>
                {QUALITY_OPTIONS.map((opt) => (
                  <YumaChip
                    key={opt.value}
                    label={opt.label}
                    selected={playbackSettings.streamingQuality === opt.value}
                    onPress={() => {
                      haptics.selection();
                      void updatePlaybackSettings({ streamingQuality: opt.value });
                    }}
                  />
                ))}
              </View>
            </YumaGlassCard>
          </View>

          {/* Speed & Pitch */}
          <View style={styles.section}>
            <SectionHeader
              title="Speed & Pitch"
              actionLabel={
                playbackSettings.playbackSpeed !== 1 || playbackSettings.pitchSemitones !== 0
                  ? 'Reset'
                  : undefined
              }
              onActionPress={
                playbackSettings.playbackSpeed !== 1 || playbackSettings.pitchSemitones !== 0
                  ? () => {
                      haptics.click();
                      void updatePlaybackSettings({ playbackSpeed: 1, pitchSemitones: 0 });
                    }
                  : undefined
              }
            />
            <YumaSegmentGroup>
              <YumaGlassCard style={styles.sliderCard}>
                <View style={styles.sliderHeader}>
                  <View style={styles.sliderLabelRow}>
                    <Gauge size={18} color={palette.primary} />
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      Playback Speed
                    </Text>
                  </View>
                  <Text style={[styles.sliderValue, { color: palette.primary }]}>
                    {playbackSettings.playbackSpeed.toFixed(2)}x
                  </Text>
                </View>
                <YumaElasticSlider
                  value={playbackSettings.playbackSpeed}
                  min={0.5}
                  max={2.0}
                  onValueChange={(v) =>
                    void updatePlaybackSettings({
                      playbackSpeed: Math.round(v * 20) / 20,
                    })
                  }
                />
              </YumaGlassCard>

              <YumaGlassCard style={styles.sliderCard}>
                <View style={styles.sliderHeader}>
                  <View style={styles.sliderLabelRow}>
                    <Music2 size={18} color={palette.secondary} />
                    <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                      Pitch Shift
                    </Text>
                  </View>
                  <Text style={[styles.sliderValue, { color: palette.secondary }]}>
                    {playbackSettings.pitchSemitones > 0
                      ? `+${playbackSettings.pitchSemitones}`
                      : playbackSettings.pitchSemitones}{' '}
                    st
                  </Text>
                </View>
                <YumaElasticSlider
                  value={playbackSettings.pitchSemitones}
                  min={-6}
                  max={6}
                  activeTrackColor={palette.secondary}
                  onValueChange={(v) =>
                    void updatePlaybackSettings({ pitchSemitones: Math.round(v) })
                  }
                />
              </YumaGlassCard>
            </YumaSegmentGroup>
          </View>

          {/* Filters */}
          <View style={styles.section}>
            <SectionHeader title="Queue & Content Filters" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Permanent Shuffle"
                description="Keep shuffle active across new queues"
                icon={<Shuffle size={22} color={palette.primary} />}
                checked={playbackSettings.permanentShuffle}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ permanentShuffle: checked })
                }
              />
              <YumaSwitchRow
                title="Hide Explicit Tracks"
                description="Filter explicit-rated songs from mixes"
                icon={<ShieldAlert size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={playbackSettings.hideExplicit}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ hideExplicit: checked })
                }
              />
              <YumaSwitchRow
                title="Hide Music Videos"
                description="Prefer official audio tracks over videos"
                icon={<VideoOff size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={playbackSettings.hideVideo}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ hideVideo: checked })
                }
              />
              <YumaSwitchRow
                title="Skip Disliked Songs"
                description="Automatically bypass tracks you disliked"
                icon={<ThumbsDown size={22} color={palette.error} />}
                iconBackgroundColor={hexToRgba(palette.error, 0.14)}
                checked={playbackSettings.skipDisliked}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ skipDisliked: checked })
                }
              />
            </YumaSegmentGroup>
          </View>

          {/* SponsorBlock */}
          <View style={styles.section}>
            <SectionHeader title="SponsorBlock" subtitle="Auto-skip intros, outros & non-music" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Enable SponsorBlock"
                description="Skip crowd-sourced segments with 1-tap Undo"
                icon={<FastForward size={22} color={palette.primary} />}
                checked={playbackSettings.sponsorBlockEnabled}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ sponsorBlockEnabled: checked })
                }
              />
              {playbackSettings.sponsorBlockEnabled ? (
                <YumaGlassCard style={styles.chipsCard}>
                  <Text style={[styles.disclosureLabel, { color: palette.onSurfaceVariant }]}>
                    Categories to skip
                  </Text>
                  <View style={styles.chipWrap}>
                    {SPONSOR_CATEGORIES.map((cat) => (
                      <YumaChip
                        key={cat.value}
                        label={cat.label}
                        selected={playbackSettings.sponsorCategories.includes(cat.value)}
                        onPress={() => toggleSponsorCategory(cat.value)}
                      />
                    ))}
                  </View>
                </YumaGlassCard>
              ) : null}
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
  chipsCard: { padding: Spacing.md, gap: Spacing.sm },
  disclosureLabel: { fontFamily: FontFamily.medium, fontSize: 12.5 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
