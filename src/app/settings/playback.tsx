import { router } from 'expo-router';
import {
  ArrowLeft,
  AudioLines,
  FastForward,
  Flame,
  Infinity as InfinityIcon,
  Shuffle,
  SkipForward,
} from 'lucide-react-native';
import React, { useCallback } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaChip,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaSwitchRow,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { SponsorCategory } from '@/types/music';

const SPONSOR_CATEGORIES: { value: SponsorCategory; label: string }[] = [
  { value: 'music_offtopic', label: 'Non-Music' },
  { value: 'intro', label: 'Intro' },
  { value: 'outro', label: 'Outro' },
  { value: 'sponsor', label: 'Sponsor' },
  { value: 'selfpromo', label: 'Self-Promo' },
];

export default function PlaybackSettingsScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { playbackSettings, updatePlaybackSettings } = useAudio();
  const { isTablet, isLargeTablet } = useTabletLayout();
  const tabletColumnStyle = isTablet
    ? { maxWidth: isLargeTablet ? 760 : 680, width: '100%' as const, alignSelf: 'center' as const }
    : null;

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
              Playback & Queue
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Audio quality, smooth switching & skip intros
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[styles.scrollContent, tabletColumnStyle]}
          showsVerticalScrollIndicator={false}
        >
          {/* Streaming Quality (Locked to Lossless / Raw) */}
          <View style={styles.section}>
            <SectionHeader title="Streaming Quality" subtitle="Always plays the best quality available" />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title="Highest Quality"
                description="Automatically plays the clearest version of each song"
                icon={<AudioLines size={22} color={palette.primary} />}
                badge="Active"
              />
            </YumaSegmentGroup>
          </View>

          {/* Transitions & Queue */}
          <View style={styles.section}>
            <SectionHeader title="Playback" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Smooth Transitions"
                description="Get the next song ready so there is no silence"
                icon={<SkipForward size={22} color={palette.primary} />}
                checked={playbackSettings.gaplessEnabled}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ gaplessEnabled: checked })
                }
              />
              <YumaSwitchRow
                title="Autoplay Similar Songs"
                description="Keep the music going when your queue ends"
                icon={<InfinityIcon size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={playbackSettings.autoLoadMore}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ autoLoadMore: checked })
                }
              />
              <YumaSwitchRow
                title="Prefer Regional Hits"
                description="Great for Indian and pop songs"
                icon={<Flame size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={playbackSettings.preferJioSaavn}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ preferJioSaavn: checked })
                }
              />
              <YumaSwitchRow
                title="Always Shuffle"
                description="Keep shuffle on for every playlist"
                icon={<Shuffle size={22} color={palette.primary} />}
                checked={playbackSettings.permanentShuffle}
                onCheckedChange={(checked) =>
                  void updatePlaybackSettings({ permanentShuffle: checked })
                }
              />
            </YumaSegmentGroup>
          </View>

          {/* SponsorBlock */}
          <View style={styles.section}>
            <SectionHeader title="Skip Intros & Ads" subtitle="Jump past talking, intros, and outros" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Auto-Skip Non-Music Parts"
                description="Skip long intros and sponsors (with Undo)"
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
  chipsCard: { padding: Spacing.md, gap: Spacing.sm },
  disclosureLabel: { fontFamily: FontFamily.medium, fontSize: 12.5 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
