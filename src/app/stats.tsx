/**
 * Dedicated Listening Stats Dashboard (`/stats`).
 * Zero background battery usage — runs a single on-demand `songDao.getRecapStats`
 * query only when opened, then renders static charts & rankings.
 */

import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Clock,
  Disc3,
  Flame,
  Headphones,
  Mic2,
  Play,
  Repeat,
  Sparkles,
  TrendingUp,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  YumaArcLoader,
  YumaChip,
  YumaGlassCard,
  YumaPressable,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { songDao } from '@/db';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { RecapStats, Track } from '@/types/music';

type PeriodDays = 30 | 90 | 365 | 0;

const PERIOD_OPTIONS: { days: PeriodDays; label: string }[] = [
  { days: 30, label: '30d' },
  { days: 90, label: '90d' },
  { days: 365, label: '1y' },
  { days: 0, label: 'All Time' },
];

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEKDAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SEGMENT_COLORS = ['#F6B0BB', '#89B4FA', '#A6E3A1', '#F9E2AF', '#CBA6F7'];

function formatDuration(ms: number): string {
  const totalMins = Math.max(0, Math.round(ms / 60_000));
  if (totalMins >= 60) {
    const hrs = Math.floor(totalMins / 60);
    const rem = totalMins % 60;
    return `${hrs}h ${rem}m`;
  }
  return `${totalMins}m`;
}

function formatHour(hour: number): string {
  if (hour === 0) return '12a';
  if (hour < 12) return `${hour}a`;
  if (hour === 12) return '12p';
  return `${hour - 12}p`;
}

export default function StatsScreen() {
  const { palette, haptics } = useTheme();
  const { playTrack } = useAudio();
  const { isTablet, contentMaxWidth } = useTabletLayout();
  const tabletContainerStyle = isTablet
    ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
    : null;

  const [periodDays, setPeriodDays] = useState<PeriodDays>(30);
  const [stats, setStats] = useState<RecapStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    songDao
      .getRecapStats(periodDays)
      .then((data) => {
        if (active) setStats(data);
      })
      .catch(() => {
        if (active) setStats(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [periodDays]);

  const handlePlay = useCallback(
    async (track: Track) => {
      haptics.click();
      await playTrack(track);
    },
    [haptics, playTrack]
  );

  const weekdayData = useMemo(() => {
    const raw = stats?.weekdayMs;
    const values = raw && raw.length === 7 ? raw : [0, 0, 0, 0, 0, 0, 0];
    const max = Math.max(1, ...values);
    let peakIdx = 0;
    for (let i = 1; i < values.length; i += 1) {
      if (values[i] > values[peakIdx]) peakIdx = i;
    }
    return { values, max, peakIdx };
  }, [stats]);

  const hourlyData = useMemo(() => {
    const raw = stats?.hourlyMs;
    const values = raw && raw.length === 24 ? raw : Array(24).fill(0);
    const max = Math.max(1, ...values);
    let peakHour = 0;
    for (let i = 1; i < values.length; i += 1) {
      if (values[i] > values[peakHour]) peakHour = i;
    }
    return { values, max, peakHour };
  }, [stats]);

  const artistShare = useMemo(() => {
    const top = stats?.topArtists.slice(0, 5) ?? [];
    const totalMs = Math.max(1, top.reduce((sum, item) => sum + item.playTimeMs, 0));
    return top.map((item, idx) => ({
      key: `${item.artist.id || item.artist.name}_${idx}`,
      name: item.artist.name,
      playTimeMs: item.playTimeMs,
      playCount: item.playCount,
      pct: Math.round((item.playTimeMs / totalMs) * 100),
      color: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
    }));
  }, [stats?.topArtists]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <LinearGradient
        colors={[hexToRgba(palette.primary, 0.22), palette.background, palette.background]}
        locations={[0, 0.35, 1]}
        style={StyleSheet.absoluteFill}
      />

      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Header */}
        <View style={[styles.header, tabletContainerStyle]}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/');
            }}
            style={[
              styles.iconBtn,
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

          <View style={styles.headerCenter}>
            <Text style={[styles.headerTitle, { color: palette.onSurface }]}>Listening Stats</Text>
            <Text style={[styles.headerSub, { color: palette.onSurfaceVariant }]}>
              {stats?.periodLabel ?? 'On-demand · 0% background load'}
            </Text>
          </View>

          <YumaPressable
            onPress={() => {
              haptics.click();
              router.push('/recap');
            }}
            style={[
              styles.recapPill,
              {
                backgroundColor: hexToRgba(palette.primary, 0.18),
                borderColor: hexToRgba(palette.primary, 0.42),
              },
            ]}
          >
            <Sparkles size={14} color={palette.primary} />
            <Text style={[styles.recapPillText, { color: palette.primary }]}>Story</Text>
          </YumaPressable>
        </View>

        {/* Period Selector */}
        <View style={[styles.chipsRow, tabletContainerStyle]}>
          {PERIOD_OPTIONS.map((opt) => (
            <YumaChip
              key={opt.days}
              label={opt.label}
              selected={periodDays === opt.days}
              onPress={() => {
                haptics.selection();
                if (opt.days !== periodDays) {
                  setLoading(true);
                  setPeriodDays(opt.days);
                }
              }}
            />
          ))}
        </View>

        {loading ? (
          <View style={[styles.centerState, tabletContainerStyle]}>
            <YumaArcLoader size="lg" color={palette.primary} />
          </View>
        ) : !stats || stats.totalPlays === 0 ? (
          <View style={[styles.centerState, tabletContainerStyle]}>
            <YumaGlassCard style={styles.emptyCard}>
              <Headphones size={36} color={palette.primary} />
              <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                No listening data yet
              </Text>
              <Text style={[styles.emptyDesc, { color: palette.onSurfaceVariant }]}>
                Play a few tracks on Shorty and your activity charts will appear here.
              </Text>
            </YumaGlassCard>
          </View>
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.scrollContent, tabletContainerStyle]}
          >
            {/* Summary Grid */}
            <View style={[styles.kpiGrid, isTablet && styles.kpiGridTablet]}>
              <YumaGlassCard style={[styles.kpiTile, isTablet && styles.kpiTileTablet]}>
                <Clock size={18} color={palette.primary} />
                <Text style={[styles.kpiVal, { color: palette.onSurface }]}>
                  {stats.totalListeningMinutes.toLocaleString()}
                </Text>
                <Text style={[styles.kpiLbl, { color: palette.onSurfaceVariant }]}>Minutes</Text>
              </YumaGlassCard>
              <YumaGlassCard style={[styles.kpiTile, isTablet && styles.kpiTileTablet]}>
                <TrendingUp size={18} color={palette.secondary} />
                <Text style={[styles.kpiVal, { color: palette.onSurface }]}>
                  {stats.totalPlays.toLocaleString()}
                </Text>
                <Text style={[styles.kpiLbl, { color: palette.onSurfaceVariant }]}>Plays</Text>
              </YumaGlassCard>
              <YumaGlassCard style={[styles.kpiTile, isTablet && styles.kpiTileTablet]}>
                <Disc3 size={18} color={palette.tertiary} />
                <Text style={[styles.kpiVal, { color: palette.onSurface }]}>
                  {stats.uniqueTracks.toLocaleString()}
                </Text>
                <Text style={[styles.kpiLbl, { color: palette.onSurfaceVariant }]}>Tracks</Text>
              </YumaGlassCard>
              <YumaGlassCard style={[styles.kpiTile, isTablet && styles.kpiTileTablet]}>
                <Flame size={18} color="#FB923C" />
                <Text style={[styles.kpiVal, { color: palette.onSurface }]}>
                  {stats.longestStreakDays ?? 0}d
                </Text>
                <Text style={[styles.kpiLbl, { color: palette.onSurfaceVariant }]}>Streak</Text>
              </YumaGlassCard>
            </View>

            {/* Segmented Artist Share */}
            {artistShare.length > 0 ? (
              <YumaGlassCard style={styles.sectionCard}>
                <View style={styles.sectionHeaderRow}>
                  <Mic2 size={16} color={palette.primary} />
                  <Text style={[styles.sectionTitle, { color: palette.onSurface }]}>
                    Artist Share
                  </Text>
                </View>

                <View style={styles.segmentTrack}>
                  {artistShare.map((item) => (
                    <View
                      key={item.key}
                      style={{
                        flex: Math.max(0.05, item.playTimeMs),
                        backgroundColor: item.color,
                        height: '100%',
                      }}
                    />
                  ))}
                </View>

                <View style={styles.legendList}>
                  {artistShare.map((item) => (
                    <View key={item.key} style={styles.legendRow}>
                      <View style={[styles.legendDot, { backgroundColor: item.color }]} />
                      <Text
                        numberOfLines={1}
                        style={[styles.legendName, { color: palette.onSurface }]}
                      >
                        {item.name}
                      </Text>
                      <Text style={[styles.legendMeta, { color: palette.onSurfaceVariant }]}>
                        {item.pct}% · {formatDuration(item.playTimeMs)}
                      </Text>
                    </View>
                  ))}
                </View>
              </YumaGlassCard>
            ) : null}

            {/* Weekday Activity & 24-Hour Listening Rhythm */}
            <View style={isTablet ? styles.chartsRowTablet : styles.chartsStack}>
              <YumaGlassCard style={[styles.sectionCard, isTablet && styles.chartCardTablet]}>
                <View style={styles.sectionHeaderBetween}>
                  <Text style={[styles.sectionTitle, { color: palette.onSurface }]}>
                    Weekly Activity
                  </Text>
                  <Text style={[styles.sectionHint, { color: palette.primary }]}>
                    Peak: {WEEKDAY_FULL[weekdayData.peakIdx]}
                  </Text>
                </View>
                <View style={styles.barRow}>
                  {weekdayData.values.map((ms, idx) => {
                    const pct = Math.max(0.06, ms / weekdayData.max);
                    const isPeak = idx === weekdayData.peakIdx && ms > 0;
                    return (
                      <View key={idx} style={styles.barCol}>
                        <View style={styles.barTrack}>
                          <View
                            style={[
                              styles.barFill,
                              {
                                height: `${Math.round(pct * 100)}%`,
                                backgroundColor: isPeak
                                  ? palette.primary
                                  : hexToRgba(palette.onSurface, 0.25),
                              },
                            ]}
                          />
                        </View>
                        <Text
                          style={[
                            styles.barLabel,
                            { color: isPeak ? palette.primary : palette.onSurfaceVariant },
                          ]}
                        >
                          {WEEKDAYS[idx]}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </YumaGlassCard>

              <YumaGlassCard style={[styles.sectionCard, isTablet && styles.chartCardTablet]}>
                <View style={styles.sectionHeaderBetween}>
                  <Text style={[styles.sectionTitle, { color: palette.onSurface }]}>
                    Daily Rhythm
                  </Text>
                  <Text style={[styles.sectionHint, { color: palette.secondary }]}>
                    Peak: {formatHour(hourlyData.peakHour)}
                  </Text>
                </View>
                <View style={styles.hourBarRow}>
                  {hourlyData.values.map((ms, h) => {
                    const pct = Math.max(0.08, ms / hourlyData.max);
                    const isPeak = h === hourlyData.peakHour && ms > 0;
                    return (
                      <View
                        key={h}
                        style={[
                          styles.hourBar,
                          {
                            height: `${Math.round(pct * 100)}%`,
                            backgroundColor: isPeak
                              ? palette.secondary
                              : hexToRgba(palette.onSurface, 0.22),
                          },
                        ]}
                      />
                    );
                  })}
                </View>
                <View style={styles.hourLabelsRow}>
                  <Text style={[styles.hourLabel, { color: palette.onSurfaceVariant }]}>12a</Text>
                  <Text style={[styles.hourLabel, { color: palette.onSurfaceVariant }]}>6a</Text>
                  <Text style={[styles.hourLabel, { color: palette.onSurfaceVariant }]}>12p</Text>
                  <Text style={[styles.hourLabel, { color: palette.onSurfaceVariant }]}>6p</Text>
                  <Text style={[styles.hourLabel, { color: palette.onSurfaceVariant }]}>11p</Text>
                </View>
              </YumaGlassCard>
            </View>

            {/* Repeat Highlight */}
            {stats.repeatTrack ? (
              <YumaPressable onPress={() => void handlePlay(stats.repeatTrack!.track)}>
                <YumaGlassCard style={styles.repeatCard}>
                  <Repeat size={20} color={palette.primary} />
                  <View style={styles.repeatCopy}>
                    <Text style={[styles.repeatLabel, { color: palette.primary }]}>
                      BIGGEST REPEAT DAY · {stats.repeatTrack.plays} PLAYS
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.rankTitle, { color: palette.onSurface }]}
                    >
                      {stats.repeatTrack.track.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.rankSub, { color: palette.onSurfaceVariant }]}
                    >
                      {stats.repeatTrack.track.artist}
                    </Text>
                  </View>
                </YumaGlassCard>
              </YumaPressable>
            ) : null}

            {/* Top Tracks */}
            <View style={styles.listSection}>
              <Text style={[styles.listHeading, { color: palette.onSurface }]}>Top Tracks</Text>
              {stats.topTracks.slice(0, 10).map((item, idx) => (
                <YumaPressable key={item.track.id} onPress={() => void handlePlay(item.track)}>
                  <YumaGlassCard style={styles.rankCard}>
                    <Text style={[styles.rankNum, { color: palette.primary }]}>{idx + 1}</Text>
                    {item.track.thumbnailUrl ? (
                      <Image
                        source={{ uri: item.track.thumbnailUrl }}
                        recyclingKey={item.track.id}
                        cachePolicy="memory-disk"
                        style={styles.thumb}
                        contentFit="cover"
                      />
                    ) : (
                      <View
                        style={[
                          styles.thumb,
                          {
                            backgroundColor: palette.surfaceContainerHigh,
                            alignItems: 'center',
                            justifyContent: 'center',
                          },
                        ]}
                      >
                        <Disc3 size={18} color={palette.primary} />
                      </View>
                    )}
                    <View style={styles.rankCopy}>
                      <Text
                        numberOfLines={1}
                        style={[styles.rankTitle, { color: palette.onSurface }]}
                      >
                        {item.track.title}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.rankSub, { color: palette.onSurfaceVariant }]}
                      >
                        {item.track.artist} · {item.playCount} plays · {formatDuration(item.playTimeMs)}
                      </Text>
                    </View>
                    <Play size={15} color={palette.primary} fill={palette.primary} />
                  </YumaGlassCard>
                </YumaPressable>
              ))}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
  },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: Radius.sm,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 17,
  },
  headerSub: {
    fontFamily: FontFamily.regular,
    fontSize: 11.5,
  },
  recapPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  recapPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
  },
  chipsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  centerState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
  },
  emptyCard: {
    padding: Spacing.xl,
    alignItems: 'center',
    gap: Spacing.sm,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
  },
  emptyDesc: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    textAlign: 'center',
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: 120,
    gap: Spacing.md,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  kpiGridTablet: {
    flexWrap: 'nowrap',
  },
  kpiTile: {
    width: '48.5%',
    padding: Spacing.md,
    alignItems: 'center',
    gap: 4,
  },
  kpiTileTablet: {
    width: undefined,
    flex: 1,
  },
  chartsStack: {
    gap: Spacing.md,
  },
  chartsRowTablet: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  chartCardTablet: {
    flex: 1,
  },
  kpiVal: {
    fontFamily: FontFamily.extrabold,
    fontSize: 22,
  },
  kpiLbl: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
  },
  sectionCard: {
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionHeaderBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  sectionHint: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  segmentTrack: {
    flexDirection: 'row',
    height: 12,
    borderRadius: Radius.pill,
    overflow: 'hidden',
    gap: 2,
  },
  legendList: {
    gap: 6,
    marginTop: 4,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  legendName: {
    flex: 1,
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  legendMeta: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 96,
    gap: 8,
    paddingTop: 6,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    height: '100%',
  },
  barTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  barFill: {
    width: '68%',
    borderRadius: 6,
    minHeight: 6,
  },
  barLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
  },
  hourBarRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 76,
    gap: 3,
    paddingTop: 6,
  },
  hourBar: {
    flex: 1,
    borderRadius: 3,
    minHeight: 4,
  },
  hourLabelsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  hourLabel: {
    fontFamily: FontFamily.medium,
    fontSize: 10.5,
  },
  repeatCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    gap: 12,
  },
  repeatCopy: {
    flex: 1,
    gap: 2,
  },
  repeatLabel: {
    fontFamily: FontFamily.bold,
    fontSize: 10.5,
    letterSpacing: 0.8,
  },
  listSection: {
    gap: Spacing.sm,
  },
  listHeading: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    marginTop: 4,
  },
  rankCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    gap: 10,
  },
  rankNum: {
    fontFamily: FontFamily.extrabold,
    fontSize: 16,
    width: 24,
    textAlign: 'center',
  },
  thumb: {
    width: 46,
    height: 46,
    borderRadius: Radius.sm,
  },
  rankCopy: {
    flex: 1,
    gap: 1,
  },
  rankTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
  },
  rankSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
  },
});
