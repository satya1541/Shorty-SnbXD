import { router } from 'expo-router';
import { ArrowLeft, TrendingUp } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  MediaCard,
  ShimmerMediaCarousel,
  ShimmerSongRows,
  SongRow,
} from '@/components/cards';
import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaPressable,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import {
  InnerTube,
  type InnerTubeChartsPage,
  type InnerTubeExplorePage,
} from '@/services/api';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

const BOTTOM_CLEARANCE = 168;

export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const { palette, appearance, haptics } = useTheme();
  const {
    currentTrack,
    isPlaying,
    playQueueList,
    openTrackActions,
  } = useAudio();

  const [explore, setExplore] = useState<InnerTubeExplorePage | null>(null);
  const [charts, setCharts] = useState<InnerTubeChartsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [exp, ch] = await Promise.all([
        InnerTube.explore(),
        InnerTube.charts('US'),
      ]);
      setExplore(exp);
      setCharts(ch);
    } catch {
      // Keep UI responsive
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    haptics.light();
    await loadData();
    setRefreshing(false);
  }, [haptics, loadData]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + Spacing.sm,
            paddingBottom: insets.bottom + BOTTOM_CLEARANCE,
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <YumaPressable
            onPress={() => router.back()}
            style={[
              styles.backBtn,
              {
                backgroundColor: palette.glassBackground,
                borderColor: palette.glassBorder,
              },
            ]}
            accessibilityLabel="Go back"
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.headerText}>
            <Text style={[styles.screenTitle, { color: palette.onSurface }]}>Explore</Text>
            <Text style={[styles.screenSub, { color: palette.onSurfaceVariant }]}>
              Charts, new releases & moods
            </Text>
          </View>
        </View>

        {/* New Release Albums */}
        <View style={styles.section}>
          <View style={styles.headerInset}>
            <SectionHeader title="New Release Albums" />
          </View>
          {loading ? (
            <ShimmerMediaCarousel count={4} />
          ) : explore?.newReleases && explore.newReleases.length > 0 ? (
            <FlatList
              horizontal
              data={explore.newReleases}
              keyExtractor={(item) => `nr_${item.id}`}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.carouselContent}
              renderItem={({ item }) => (
                <MediaCard
                  title={item.title}
                  subtitle={item.year ? `${item.artist} • ${item.year}` : item.artist}
                  imageUrl={item.thumbnailUrl}
                  kind="album"
                  onPress={() =>
                    router.push({
                      pathname: '/album/[id]',
                      params: { id: item.browseId ?? item.id, source: item.source },
                    })
                  }
                />
              )}
            />
          ) : null}
        </View>

        {/* Top Charts Songs */}
        <View style={styles.sectionPadded}>
          <SectionHeader
            title="Top Charts"
            subtitle="Trending tracks"
            actionLabel={charts?.songs && charts.songs.length > 0 ? 'Play all' : undefined}
            onActionPress={
              charts?.songs && charts.songs.length > 0
                ? () => void playQueueList(charts.songs, 0, 'Top Charts')
                : undefined
            }
          />
          {loading ? (
            <ShimmerSongRows count={6} />
          ) : charts?.songs && charts.songs.length > 0 ? (
            <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
              {charts.songs.slice(0, 15).map((track, idx) => (
                <SongRow
                  key={`ch_${track.id}_${idx}`}
                  track={track}
                  index={idx}
                  showIndex
                  isActive={currentTrack?.id === track.id}
                  isPlaying={currentTrack?.id === track.id && isPlaying}
                  onPress={() => void playQueueList(charts.songs, idx, 'Top Charts')}
                  onMenuPress={openTrackActions}
                />
              ))}
            </YumaGlassCard>
          ) : (
            <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
              <TrendingUp size={20} color={palette.primary} />
              <Text style={[styles.emptyText, { color: palette.onSurfaceVariant }]}>
                Charts are temporarily unavailable. Pull to retry.
              </Text>
            </YumaGlassCard>
          )}
        </View>

        {/* Top Artists from Charts */}
        {charts?.artists && charts.artists.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.headerInset}>
              <SectionHeader title="Top Artists" />
            </View>
            <FlatList
              horizontal
              data={charts.artists}
              keyExtractor={(item) => `ca_${item.id}`}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.carouselContent}
              renderItem={({ item }) => (
                <MediaCard
                  title={item.name}
                  subtitle="Artist"
                  imageUrl={item.thumbnailUrl}
                  kind="artist"
                  shape="round"
                  onPress={() =>
                    router.push({
                      pathname: '/artist/[id]',
                      params: { id: item.id, source: item.source ?? 'youtube' },
                    })
                  }
                />
              )}
            />
          </View>
        ) : null}

        {/* Moods & Genres */}
        {explore?.moodsAndGenres && explore.moodsAndGenres.length > 0 ? (
          explore.moodsAndGenres.map((group) => (
            <View key={group.title} style={styles.sectionPadded}>
              <SectionHeader title={group.title} />
              <View style={styles.moodGrid}>
                {group.items.map((item) => {
                  const stripe = item.stripeColor ?? palette.primary;
                  return (
                    <YumaPressable
                      key={`${item.browseId}_${item.params}_${item.title}`}
                      onPress={() => {
                        router.push({
                          pathname: '/playlist/[id]',
                          params: { id: item.browseId, source: 'youtube' },
                        });
                      }}
                      style={[
                        styles.moodTile,
                        {
                          backgroundColor: palette.glassBackground,
                          borderColor: palette.glassBorder,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.moodStripe,
                          { backgroundColor: hexToRgba(stripe, 0.9) },
                        ]}
                      />
                      <Text
                        numberOfLines={2}
                        style={[styles.moodLabel, { color: palette.onSurface }]}
                      >
                        {item.title}
                      </Text>
                    </YumaPressable>
                  );
                })}
              </View>
            </View>
          ))
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    gap: Spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    paddingHorizontal: Spacing.md,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  screenTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 28,
    lineHeight: 33,
    letterSpacing: -0.6,
  },
  screenSub: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
  },
  section: {
    gap: Spacing.sm + 2,
  },
  sectionPadded: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm + 2,
  },
  headerInset: {
    paddingHorizontal: Spacing.md,
  },
  carouselContent: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm + 4,
  },
  listCard: {
    padding: Spacing.xs + 2,
  },
  emptyCard: {
    padding: Spacing.lg,
    alignItems: 'center',
    gap: Spacing.sm,
  },
  emptyText: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    textAlign: 'center',
  },
  moodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  moodTile: {
    width: '48%',
    minHeight: 54,
    borderRadius: Radius.md,
    borderWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    paddingRight: Spacing.sm,
    gap: Spacing.sm + 2,
  },
  moodStripe: {
    width: 5,
    alignSelf: 'stretch',
  },
  moodLabel: {
    flex: 1,
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
    lineHeight: 18,
  },
});
