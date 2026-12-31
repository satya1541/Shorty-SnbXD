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
import { useTabletLayout } from '@/hooks/useTabletLayout';
import {
  InnerTube,
  JioSaavn,
  type InnerTubeExplorePage,
} from '@/services/api';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Artist, Playlist } from '@/types/music';

const BOTTOM_CLEARANCE = 168;
const SAAVN_TOP_CHARTS_TOKEN = 'zlJfJYVuyjpxWb5,FqsjKg__';

export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const { palette, appearance, haptics } = useTheme();
  const { isTablet, isLargeTablet, contentMaxWidth, horizontalPadding } = useTabletLayout();
  const tabletContainerStyle = isTablet
    ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const tabletPadStyle = isTablet ? { paddingHorizontal: horizontalPadding } : undefined;
  const albumCardSize = isTablet ? (isLargeTablet ? 192 : 176) : undefined;
  const artistCardSize = isTablet ? (isLargeTablet ? 168 : 152) : undefined;
  const {
    currentTrack,
    isPlaying,
    playQueueList,
    openTrackActions,
  } = useAudio();

  const [explore, setExplore] = useState<InnerTubeExplorePage | null>(null);
  const [chartsPlaylist, setChartsPlaylist] = useState<Playlist | null>(null);
  const [topArtists, setTopArtists] = useState<Artist[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [exp, ch, artists] = await Promise.all([
        InnerTube.explore(),
        JioSaavn.getFeaturedPlaylistByToken(SAAVN_TOP_CHARTS_TOKEN, 50),
        JioSaavn.getTopArtists(),
      ]);
      setExplore(exp);
      setChartsPlaylist(ch);
      setTopArtists(artists);
    } catch {
      // Keep UI responsive
    } finally {
      setLoading(false);
    }
  }, []);

  const chartSongs = chartsPlaylist?.songs ?? [];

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
          tabletContainerStyle,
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
        <View style={[styles.header, tabletPadStyle]}>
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
              Charts & new releases
            </Text>
          </View>
        </View>

        {/* New Release Albums */}
        <View style={styles.section}>
          <View style={[styles.headerInset, tabletPadStyle]}>
            <SectionHeader title="New Release Albums" />
          </View>
          {loading ? (
            <ShimmerMediaCarousel count={4} size={albumCardSize} />
          ) : explore?.newReleases && explore.newReleases.length > 0 ? (
            <FlatList
              horizontal
              data={explore.newReleases}
              keyExtractor={(item) => `nr_${item.id}`}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={({ item }) => (
                <MediaCard
                  title={item.title}
                  subtitle={item.year ? `${item.artist} • ${item.year}` : item.artist}
                  imageUrl={item.thumbnailUrl}
                  kind="album"
                  size={albumCardSize}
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

        {/* Top Charts Songs (Dynamic JioSaavn India Superhits Top 50) */}
        <View style={[styles.sectionPadded, tabletPadStyle]}>
          <SectionHeader
            title="Top Charts"
            subtitle={chartsPlaylist?.name || 'India Superhits Top 50'}
            actionLabel={chartSongs.length > 0 ? 'Play all' : undefined}
            onActionPress={
              chartSongs.length > 0
                ? () => void playQueueList(chartSongs, 0, chartsPlaylist?.name || 'Top Charts')
                : undefined
            }
          />
          {loading ? (
            <ShimmerSongRows count={6} />
          ) : chartSongs.length > 0 ? (
            <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
              {chartSongs.map((track, idx) => (
                <SongRow
                  key={`ch_${track.id}_${idx}`}
                  track={track}
                  index={idx}
                  showIndex
                  isActive={currentTrack?.id === track.id}
                  isPlaying={currentTrack?.id === track.id && isPlaying}
                  onPress={() => void playQueueList(chartSongs, idx, chartsPlaylist?.name || 'Top Charts')}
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

        {/* Top Artists (Dynamic JioSaavn Top Artists) */}
        {topArtists.length > 0 ? (
          <View style={styles.section}>
            <View style={[styles.headerInset, tabletPadStyle]}>
              <SectionHeader title="Top Artists" subtitle="Popular on JioSaavn" />
            </View>
            <FlatList
              horizontal
              data={topArtists}
              keyExtractor={(item) => `ta_${item.id}`}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={({ item }) => (
                <MediaCard
                  title={item.name}
                  subtitle="Artist"
                  imageUrl={item.thumbnailUrl}
                  kind="artist"
                  shape="round"
                  size={artistCardSize}
                  onPress={() =>
                    router.push({
                      pathname: '/artist/[id]',
                      params: { id: item.id, source: 'jiosaavn' },
                    })
                  }
                />
              )}
            />
          </View>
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
});
