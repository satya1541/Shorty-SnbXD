import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Disc3,
  Headphones,
  Mic2,
  Play,
  Share2,
  BarChart3,
  TrendingUp,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  YumaChip,
  YumaGlassCard,
  YumaPressable,
  YumaArcLoader,
  YumaRollingText,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { songDao } from '@/db';
import { fetchArtistGenres } from '@/services/api';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { RecapStats, Track } from '@/types/music';

type PeriodDays = 30 | 90 | 365;

const PERIOD_OPTIONS: Array<{ days: PeriodDays; label: string }> = [
  { days: 30, label: '30 Days' },
  { days: 90, label: '90 Days' },
  { days: 365, label: '1 Year' },
];

function formatMinutes(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return `${hrs}h ${rem}m`;
  }
  return `${mins}m`;
}

export default function RecapScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const { palette, haptics } = useTheme();
  const { playTrack } = useAudio();

  const pagerRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [periodDays, setPeriodDays] = useState<PeriodDays>(365);
  const [activeSlide, setActiveSlide] = useState(0);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<RecapStats | null>(null);
  const [genres, setGenres] = useState<Array<{ genre: string; count: number }>>([]);
  const [genreLoading, setGenreLoading] = useState(false);

  const slideWidth = Math.max(280, windowWidth);

  const loadRecap = useCallback(async (days: PeriodDays) => {
    setLoading(true);
    try {
      const data = await songDao.getRecapStats(days);
      setStats(data);
      setGenres(data.topGenres);

      // Optional iTunes genre enrichment for top artists.
      const topArtistNames = data.topArtists.slice(0, 6).map((a) => a.artist.name).filter(Boolean);
      if (topArtistNames.length > 0) {
        setGenreLoading(true);
        const settled = await Promise.allSettled(
          topArtistNames.map((name) => fetchArtistGenres(name))
        );
        const counts = new Map<string, number>();
        settled.forEach((result) => {
          if (result.status === 'fulfilled') {
            result.value.forEach((g) => {
              counts.set(g, (counts.get(g) ?? 0) + 1);
            });
          }
        });
        const enriched = Array.from(counts.entries())
          .map(([genre, count]) => ({ genre, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8);
        setGenres(enriched);
        setGenreLoading(false);
      }
    } catch {
      setStats(null);
      setGenres([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecap(periodDays);
  }, [loadRecap, periodDays]);

  const handleScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const index = Math.round(e.nativeEvent.contentOffset.x / slideWidth);
      if (index !== activeSlide) {
        setActiveSlide(Math.max(0, Math.min(3, index)));
        haptics.segmentTick();
      }
    },
    [activeSlide, haptics, slideWidth]
  );

  const goToSlide = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(3, index));
      setActiveSlide(clamped);
      pagerRef.current?.scrollTo({ x: clamped * slideWidth, animated: true });
      haptics.segmentTick();
    },
    [haptics, slideWidth]
  );

  const handleShare = useCallback(async () => {
    if (!stats) return;
    haptics.click();
    const topTracksText = stats.topTracks
      .slice(0, 5)
      .map((item, idx) => `${idx + 1}. ${item.track.title} — ${item.track.artist}`)
      .join('\n');
    const topGenreText = genres.slice(0, 3).map((g) => g.genre).join(', ');

    const message = [
      `My Shorty Recap (${stats.periodLabel})`,
      `${stats.totalListeningMinutes} mins • ${stats.totalPlays} plays • ${stats.uniqueArtists} artists`,
      topGenreText ? `Top Genres: ${topGenreText}` : '',
      topTracksText ? `\nTop Tracks:\n${topTracksText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await Share.share({
        title: `Shorty Recap (${stats.periodLabel})`,
        message,
      });
    } catch {
      // User dismissed share sheet.
    }
  }, [genres, haptics, stats]);

  const handlePlayTrack = useCallback(
    async (track: Track) => {
      haptics.click();
      await playTrack(track);
    },
    [haptics, playTrack]
  );

  const slideGradients = useMemo<Array<[string, string, string]>>(
    () => [
      [hexToRgba(palette.primary, 0.5), palette.surfaceContainer, palette.background],
      [hexToRgba(palette.secondary, 0.45), '#1E1A2B', palette.background],
      [hexToRgba(palette.tertiary, 0.45), '#17232A', palette.background],
      [hexToRgba(palette.primary, 0.35), hexToRgba('#4C1D95', 0.4), palette.background],
    ],
    [palette]
  );

  const slideCount = 4;

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <LinearGradient
        colors={slideGradients[activeSlide] ?? slideGradients[0]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Story Progress Bars */}
        <View style={styles.progressRow}>
          {Array.from({ length: slideCount }).map((_, idx) => (
            <YumaPressable
              key={idx}
              onPress={() => goToSlide(idx)}
              style={[
                styles.progressBarTrack,
                { backgroundColor: hexToRgba('#FFFFFF', 0.22) },
              ]}
            >
              <View
                style={[
                  styles.progressBarFill,
                  {
                    width: idx <= activeSlide ? '100%' : '0%',
                    backgroundColor: idx === activeSlide ? palette.primary : '#FFFFFF',
                  },
                ]}
              />
            </YumaPressable>
          ))}
        </View>

        {/* Top Bar */}
        <View style={styles.topBar}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/');
            }}
            style={[styles.iconButton, { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder }]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>

          <View style={styles.topCenter}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>Your Recap</Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              {stats?.periodLabel ?? `${periodDays} Days`}
            </Text>
          </View>

          <YumaPressable
            onPress={handleShare}
            disabled={!stats}
            style={[
              styles.sharePill,
              {
                backgroundColor: hexToRgba(palette.primary, 0.2),
                borderColor: hexToRgba(palette.primary, 0.45),
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Share Recap"
          >
            <Share2 size={16} color={palette.primary} />
            <Text style={[styles.sharePillText, { color: palette.primary }]}>Share</Text>
          </YumaPressable>
        </View>

        {/* Period Toggle Chips */}
        <View style={styles.chipRow}>
          {PERIOD_OPTIONS.map((opt) => (
            <YumaChip
              key={opt.days}
              label={opt.label}
              selected={periodDays === opt.days}
              onPress={() => {
                haptics.selection();
                setPeriodDays(opt.days);
              }}
            />
          ))}
        </View>

        {loading ? (
          <View style={styles.loadingWrap}>
            <YumaArcLoader size="lg" color={palette.primary} />
            <Text style={[styles.loadingText, { color: palette.onSurfaceVariant }]}>
              Crafting your listening story...
            </Text>
          </View>
        ) : !stats || stats.totalPlays === 0 ? (
          <View style={styles.emptyWrap}>
            <YumaGlassCard style={styles.emptyCard}>
              <Headphones size={40} color={palette.primary} />
              <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                Not enough plays yet
              </Text>
              <Text style={[styles.emptyDesc, { color: palette.onSurfaceVariant }]}>
                Listen to a few tracks on Shorty and your personalized wrapped story will appear here.
              </Text>
              <YumaPressable
                onPress={() => router.replace('/')}
                style={[styles.exploreBtn, { backgroundColor: palette.primary }]}
              >
                <Text style={[styles.exploreBtnText, { color: palette.onPrimary }]}>
                  Start Listening
                </Text>
              </YumaPressable>
            </YumaGlassCard>
          </View>
        ) : (
          <ScrollView
            ref={pagerRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={handleScrollEnd}
            style={styles.pager}
          >
            {/* Slide 1: Overview */}
            <View style={[styles.slide, { width: slideWidth }]}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.slideScroll}
              >
                <View style={styles.heroBadge}>
                  <BarChart3 size={14} color={palette.primary} />
                  <Text style={[styles.heroBadgeText, { color: palette.primary }]}>
                    {stats.periodLabel} Wrapped
                  </Text>
                </View>

                <Text style={[styles.heroLabel, { color: palette.onSurfaceVariant }]}>
                  You spent
                </Text>
                <YumaRollingText
                  text={String(stats.totalListeningMinutes)}
                  style={[styles.heroNumber, { color: palette.onSurface }]}
                />
                <Text style={[styles.heroUnit, { color: palette.primary }]}>
                  minutes listening
                </Text>

                <View style={styles.statGrid}>
                  <YumaGlassCard style={styles.statTile}>
                    <TrendingUp size={20} color={palette.primary} />
                    <YumaRollingText
                      text={String(stats.totalPlays)}
                      style={[styles.statValue, { color: palette.onSurface }]}
                    />
                    <Text style={[styles.statLabel, { color: palette.onSurfaceVariant }]}>
                      Total Plays
                    </Text>
                  </YumaGlassCard>

                  <YumaGlassCard style={styles.statTile}>
                    <Disc3 size={20} color={palette.secondary} />
                    <YumaRollingText
                      text={String(stats.uniqueTracks)}
                      style={[styles.statValue, { color: palette.onSurface }]}
                    />
                    <Text style={[styles.statLabel, { color: palette.onSurfaceVariant }]}>
                      Unique Tracks
                    </Text>
                  </YumaGlassCard>

                  <YumaGlassCard style={styles.statTile}>
                    <Mic2 size={20} color={palette.tertiary} />
                    <YumaRollingText
                      text={String(stats.uniqueArtists)}
                      style={[styles.statValue, { color: palette.onSurface }]}
                    />
                    <Text style={[styles.statLabel, { color: palette.onSurfaceVariant }]}>
                      Artists Explored
                    </Text>
                  </YumaGlassCard>
                </View>

                <YumaPressable
                  onPress={() => goToSlide(1)}
                  style={[styles.nextStoryBtn, { backgroundColor: hexToRgba(palette.primary, 0.18), borderColor: hexToRgba(palette.primary, 0.4) }]}
                >
                  <Text style={[styles.nextStoryText, { color: palette.primary }]}>
                    Swipe or tap for Top 5 Tracks →
                  </Text>
                </YumaPressable>
              </ScrollView>
            </View>

            {/* Slide 2: Top 5 Tracks */}
            <View style={[styles.slide, { width: slideWidth }]}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.slideScroll}
              >
                <Text style={[styles.slideTitle, { color: palette.onSurface }]}>
                  Top 5 Tracks
                </Text>
                <Text style={[styles.slideSub, { color: palette.onSurfaceVariant }]}>
                  The songs you kept on repeat
                </Text>

                <View style={styles.rankList}>
                  {stats.topTracks.slice(0, 5).map((item, idx) => (
                    <YumaPressable
                      key={item.track.id}
                      onPress={() => void handlePlayTrack(item.track)}
                    >
                      <YumaGlassCard style={styles.rankCard}>
                        <Text style={[styles.rankIndex, { color: palette.primary }]}>
                          {idx + 1}
                        </Text>
                        {item.track.thumbnailUrl ? (
                          <Image
                            source={{ uri: item.track.thumbnailUrl }}
                            style={styles.trackThumb}
                            contentFit="cover"
                          />
                        ) : (
                          <View style={[styles.trackThumb, { backgroundColor: palette.surfaceContainerHigh, alignItems: 'center', justifyContent: 'center' }]}>
                            <Disc3 size={20} color={palette.primary} />
                          </View>
                        )}
                        <View style={styles.rankTextWrap}>
                          <Text numberOfLines={1} style={[styles.rankTitle, { color: palette.onSurface }]}>
                            {item.track.title}
                          </Text>
                          <Text numberOfLines={1} style={[styles.rankSub, { color: palette.onSurfaceVariant }]}>
                            {item.track.artist}
                          </Text>
                          <Text style={[styles.rankMeta, { color: palette.primary }]}>
                            {item.playCount} plays • {formatMinutes(item.playTimeMs)}
                          </Text>
                        </View>
                        <View style={[styles.playBadge, { backgroundColor: hexToRgba(palette.primary, 0.2) }]}>
                          <Play size={14} color={palette.primary} fill={palette.primary} />
                        </View>
                      </YumaGlassCard>
                    </YumaPressable>
                  ))}
                </View>
              </ScrollView>
            </View>

            {/* Slide 3: Top 5 Artists */}
            <View style={[styles.slide, { width: slideWidth }]}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.slideScroll}
              >
                <Text style={[styles.slideTitle, { color: palette.onSurface }]}>
                  Top 5 Artists
                </Text>
                <Text style={[styles.slideSub, { color: palette.onSurfaceVariant }]}>
                  Voices that defined your soundtrack
                </Text>

                <View style={styles.rankList}>
                  {stats.topArtists.slice(0, 5).map((item, idx) => (
                    <YumaGlassCard key={item.artist.id || item.artist.name} style={styles.rankCard}>
                      <Text style={[styles.rankIndex, { color: palette.secondary }]}>
                        {idx + 1}
                      </Text>
                      {item.artist.thumbnailUrl ? (
                        <Image
                          source={{ uri: item.artist.thumbnailUrl }}
                          style={styles.artistAvatar}
                          contentFit="cover"
                        />
                      ) : (
                        <View style={[styles.artistAvatar, { backgroundColor: hexToRgba(palette.secondary, 0.2), alignItems: 'center', justifyContent: 'center' }]}>
                          <Text style={[styles.avatarInitial, { color: palette.secondary }]}>
                            {item.artist.name.slice(0, 1).toUpperCase()}
                          </Text>
                        </View>
                      )}
                      <View style={styles.rankTextWrap}>
                        <Text numberOfLines={1} style={[styles.rankTitle, { color: palette.onSurface }]}>
                          {item.artist.name}
                        </Text>
                        <Text style={[styles.rankMeta, { color: palette.secondary }]}>
                          {item.playCount} plays • {formatMinutes(item.playTimeMs)}
                        </Text>
                      </View>
                    </YumaGlassCard>
                  ))}
                </View>
              </ScrollView>
            </View>

            {/* Slide 4: Top Genres & Albums */}
            <View style={[styles.slide, { width: slideWidth }]}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.slideScroll}
              >
                <Text style={[styles.slideTitle, { color: palette.onSurface }]}>
                  Top Genres & Aura
                </Text>
                <Text style={[styles.slideSub, { color: palette.onSurfaceVariant }]}>
                  Enriched from your most-played artists
                </Text>

                <YumaGlassCard style={styles.genreCard}>
                  {genreLoading && genres.length === 0 ? (
                    <YumaArcLoader size="sm" color={palette.primary} />
                  ) : genres.length === 0 ? (
                    <Text style={[styles.rankSub, { color: palette.onSurfaceVariant }]}>
                      Play more artists to reveal your genre palette.
                    </Text>
                  ) : (
                    <View style={styles.genreWrap}>
                      {genres.map((g, i) => (
                        <View
                          key={g.genre}
                          style={[
                            styles.genrePill,
                            {
                              backgroundColor: hexToRgba(
                                i === 0 ? palette.primary : i === 1 ? palette.secondary : palette.tertiary,
                                i === 0 ? 0.28 : 0.16
                              ),
                              borderColor: hexToRgba(
                                i === 0 ? palette.primary : palette.outline,
                                0.35
                              ),
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.genreText,
                              {
                                color: palette.onSurface,
                                fontSize: i === 0 ? 17 : i < 3 ? 14.5 : 13,
                              },
                            ]}
                          >
                            {g.genre}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </YumaGlassCard>

                {stats.topAlbums.length > 0 ? (
                  <View style={styles.rankList}>
                    <Text style={[styles.sectionMini, { color: palette.onSurface }]}>
                      Top Albums
                    </Text>
                    {stats.topAlbums.slice(0, 3).map((album) => (
                      <YumaGlassCard key={album.albumId} style={styles.rankCard}>
                        {album.thumbnailUrl ? (
                          <Image
                            source={{ uri: album.thumbnailUrl }}
                            style={styles.trackThumb}
                            contentFit="cover"
                          />
                        ) : (
                          <View style={[styles.trackThumb, { backgroundColor: palette.surfaceContainerHigh, alignItems: 'center', justifyContent: 'center' }]}>
                            <Disc3 size={20} color={palette.primary} />
                          </View>
                        )}
                        <View style={styles.rankTextWrap}>
                          <Text numberOfLines={1} style={[styles.rankTitle, { color: palette.onSurface }]}>
                            {album.title}
                          </Text>
                          <Text numberOfLines={1} style={[styles.rankSub, { color: palette.onSurfaceVariant }]}>
                            {album.artist}
                          </Text>
                          <Text style={[styles.rankMeta, { color: palette.tertiary }]}>
                            {formatMinutes(album.playTimeMs)} listened
                          </Text>
                        </View>
                      </YumaGlassCard>
                    ))}
                  </View>
                ) : null}

                <YumaPressable
                  onPress={handleShare}
                  style={[styles.shareBigBtn, { backgroundColor: palette.primary }]}
                >
                  <Share2 size={18} color={palette.onPrimary} />
                  <Text style={[styles.shareBigText, { color: palette.onPrimary }]}>
                    Share Recap
                  </Text>
                </YumaPressable>
              </ScrollView>
            </View>
          </ScrollView>
        )}
      </SafeAreaView>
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
  progressRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
  },
  progressBarTrack: {
    flex: 1,
    height: 3.5,
    borderRadius: Radius.pill,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: Radius.pill,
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
  topCenter: {
    flex: 1,
    alignItems: 'center',
  },
  topTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 17,
  },
  topSubtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
  },
  sharePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  sharePillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
  },
  chipRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  loadingText: {
    fontFamily: FontFamily.medium,
    fontSize: 14,
  },
  emptyWrap: {
    flex: 1,
    paddingHorizontal: Spacing.lg,
    justifyContent: 'center',
  },
  emptyCard: {
    padding: Spacing.xl,
    alignItems: 'center',
    gap: Spacing.md,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 20,
    textAlign: 'center',
  },
  emptyDesc: {
    fontFamily: FontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  exploreBtn: {
    paddingHorizontal: Spacing.lg,
    height: 48,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.xs,
  },
  exploreBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
  },
  pager: {
    flex: 1,
  },
  slide: {
    flex: 1,
  },
  slideScroll: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: 160,
    gap: Spacing.md,
  },
  heroBadge: {
    flexDirection: 'row',
    alignSelf: 'center',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  heroBadgeText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
  },
  heroLabel: {
    fontFamily: FontFamily.medium,
    fontSize: 16,
    textAlign: 'center',
    marginTop: Spacing.lg,
  },
  heroNumber: {
    fontFamily: FontFamily.extrabold,
    fontSize: 64,
    lineHeight: 72,
    textAlign: 'center',
    alignSelf: 'center',
  },
  heroUnit: {
    fontFamily: FontFamily.bold,
    fontSize: 20,
    textAlign: 'center',
    marginBottom: Spacing.lg,
  },
  statGrid: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  statTile: {
    flex: 1,
    padding: Spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  statValue: {
    fontFamily: FontFamily.extrabold,
    fontSize: 24,
  },
  statLabel: {
    fontFamily: FontFamily.medium,
    fontSize: 11.5,
    textAlign: 'center',
  },
  nextStoryBtn: {
    marginTop: Spacing.lg,
    height: 48,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextStoryText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
  },
  slideTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 28,
    lineHeight: 34,
  },
  slideSub: {
    fontFamily: FontFamily.regular,
    fontSize: 14,
    marginBottom: Spacing.xs,
  },
  rankList: {
    gap: Spacing.sm,
  },
  rankCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.sm + 4,
    gap: Spacing.sm + 2,
  },
  rankIndex: {
    fontFamily: FontFamily.extrabold,
    fontSize: 20,
    width: 24,
    textAlign: 'center',
  },
  trackThumb: {
    width: 52,
    height: 52,
    borderRadius: Radius.sm,
  },
  artistAvatar: {
    width: 52,
    height: 52,
    borderRadius: Radius.pill,
  },
  avatarInitial: {
    fontFamily: FontFamily.extrabold,
    fontSize: 20,
  },
  rankTextWrap: {
    flex: 1,
    gap: 2,
  },
  rankTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  rankSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
  },
  rankMeta: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
  },
  playBadge: {
    width: 34,
    height: 34,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  genreCard: {
    padding: Spacing.lg,
    minHeight: 140,
    justifyContent: 'center',
  },
  genreWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  genrePill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    borderWidth: 0.75,
  },
  genreText: {
    fontFamily: FontFamily.bold,
  },
  sectionMini: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    marginTop: Spacing.sm,
  },
  shareBigBtn: {
    height: Spacing.primaryActionHeight,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  shareBigText: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
});
