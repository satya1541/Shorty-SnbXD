import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  Download,
  ListMusic,
  Play,
  Radio,
  Shuffle,
  Trash2,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShimmerBox, ShimmerSongRows, SongRow, formatDuration } from '@/components/cards';
import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaMorphingHeader,
  YumaPressable,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { songDao } from '@/db';
import { InnerTube, JioSaavn } from '@/services/api';
import { sharePlaylistExport } from '@/services/media';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Playlist, Track } from '@/types/music';

const BOTTOM_CLEARANCE = 168;

export default function PlaylistDetailScreen() {
  const insets = useSafeAreaInsets();
  const { isTablet, isLargeTablet, contentMaxWidth, horizontalPadding } = useTabletLayout();
  const tabletBodyStyle = isTablet
    ? {
        maxWidth: contentMaxWidth,
        width: '100%' as const,
        alignSelf: 'center' as const,
        paddingHorizontal: horizontalPadding,
      }
    : undefined;
  const tabletHeroContentStyle = isTablet
    ? { maxWidth: 680, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const tabletCoverSize = isTablet ? (isLargeTablet ? 220 : 204) : undefined;
  const tabletTopNavStyle = isTablet
    ? {
        maxWidth: contentMaxWidth,
        width: '100%' as const,
        alignSelf: 'center' as const,
        paddingHorizontal: horizontalPadding,
      }
    : undefined;
  const { id, source } = useLocalSearchParams<{ id?: string; source?: string }>();
  const { palette, appearance, haptics } = useTheme();
  const {
    currentTrack,
    isPlaying,
    playQueueList,
    playLocalMix,
    startRadio,
    openTrackActions,
  } = useAudio();

  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [loading, setLoading] = useState(true);
  const scrollY = useSharedValue(0);
  const onPlaylistScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const loadPlaylist = useCallback(async () => {
    const playlistId = typeof id === 'string' ? id : '';
    if (!playlistId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      let loaded: Playlist | null = null;
      if (source === 'custom' || source === 'local' || playlistId.startsWith('pl_')) {
        loaded = await songDao.getPlaylistWithSongs(playlistId);
      } else if (source === 'jiosaavn') {
        loaded = await JioSaavn.getPlaylistDetails(playlistId);
      } else {
        loaded = await InnerTube.playlist(playlistId);
        if (!loaded) {
          loaded = await songDao.getPlaylistWithSongs(playlistId);
        }
        if (!loaded) {
          loaded = await JioSaavn.getPlaylistDetails(playlistId);
        }
      }
      setPlaylist(loaded);
    } catch {
      const fallback = await songDao.getPlaylistWithSongs(playlistId).catch(() => null);
      setPlaylist(fallback);
    } finally {
      setLoading(false);
    }
  }, [id, source]);

  useEffect(() => {
    void loadPlaylist();
  }, [loadPlaylist]);

  const songs = useMemo<Track[]>(() => playlist?.songs ?? [], [playlist]);
  const isCustom = Boolean(playlist?.isLocal || playlist?.source === 'custom');

  const totalDurationSec = useMemo(
    () => songs.reduce((sum, s) => sum + (s.durationSec || 0), 0),
    [songs]
  );

  const handleShuffle = useCallback(() => {
    if (songs.length === 0) return;
    haptics.light();
    const shuffled = songs.slice().sort(() => Math.random() - 0.5);
    void playQueueList(shuffled, 0, playlist?.name ?? 'Playlist');
  }, [haptics, songs, playQueueList, playlist?.name]);

  const handleStartMix = useCallback(() => {
    if (songs.length === 0) return;
    haptics.light();
    if (isCustom && playlist?.id) {
      void playLocalMix(playlist.id, playlist.name ?? 'Local Mix');
    } else {
      void startRadio(songs[0]);
    }
  }, [haptics, songs, isCustom, playlist?.id, playlist?.name, playLocalMix, startRadio]);

  const handleExport = useCallback(() => {
    if (!playlist) return;
    haptics.light();
    Alert.alert('Export Playlist', `Choose a format for "${playlist.name}"`, [
      {
        text: 'M3U8 Playlist',
        onPress: () => {
          void sharePlaylistExport(playlist, 'm3u');
        },
      },
      {
        text: 'JSON Backup',
        onPress: () => {
          void sharePlaylistExport(playlist, 'json');
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [playlist, haptics]);

  const handleDeletePlaylist = useCallback(() => {
    if (!playlist || !isCustom) return;
    Alert.alert(
      'Delete Playlist',
      `Delete "${playlist.name}"? Your songs stay in your library.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await songDao.deletePlaylist(playlist.id);
            router.back();
          },
        },
      ]
    );
  }, [playlist, isCustom]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={onPlaylistScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingBottom: insets.bottom + BOTTOM_CLEARANCE,
        }}
      >
        {/* Morphing Playlist Hero (YumaMorphingHeader.kt parity) */}
        <View style={styles.heroWrap}>
          <View pointerEvents="none" style={styles.heroBackdrop}>
            <YumaMorphingHeader
              imageUrl={playlist?.thumbnailUrl}
              scrollY={scrollY}
              type="playlist"
              loading={loading && !playlist}
            />
          </View>

          <View
            style={[
              styles.heroContent,
              tabletHeroContentStyle,
              { paddingTop: insets.top + 68 },
            ]}
          >
            {loading && !playlist ? (
              <>
                <ShimmerBox
                  width={tabletCoverSize ?? 180}
                  height={tabletCoverSize ?? 180}
                  borderRadius={Radius.md + 4}
                />
                <ShimmerBox width={220} height={26} borderRadius={10} style={{ marginTop: 6 }} />
                <ShimmerBox width={140} height={14} borderRadius={7} />
                <ShimmerBox width={132} height={42} borderRadius={21} style={{ marginTop: 8 }} />
              </>
            ) : (
              <>
                <View
                  style={[
                    styles.coverWrap,
                    tabletCoverSize
                      ? { width: tabletCoverSize, height: tabletCoverSize }
                      : undefined,
                    {
                      backgroundColor: palette.surfaceContainerHigh,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  {playlist?.thumbnailUrl ?? songs[0]?.thumbnailUrl ? (
                    <Image
                      source={{ uri: (playlist?.thumbnailUrl ?? songs[0]?.thumbnailUrl) ?? undefined }}
                      style={styles.coverImg}
                      contentFit="cover"
                    />
                  ) : (
                    <ListMusic size={56} color={palette.onSurfaceVariant} />
                  )}
                </View>

                <Text style={[styles.title, { color: palette.onSurface }]}>
                  {playlist?.name ?? 'Playlist unavailable'}
                </Text>

                {playlist?.description ? (
                  <Text
                    numberOfLines={2}
                    style={[styles.desc, { color: palette.onSurfaceVariant }]}
                  >
                    {playlist.description}
                  </Text>
                ) : null}

                <Text style={[styles.meta, { color: palette.onSurfaceVariant }]}>
                  {[
                    playlist?.author ?? (isCustom ? 'Custom Playlist' : null),
                    songs.length > 0 ? `${songs.length} tracks` : null,
                    totalDurationSec > 0 ? formatDuration(totalDurationSec) : null,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </Text>
              </>
            )}

            {songs.length > 0 ? (
              <View style={styles.actionsRow}>
                <YumaPressable
                  onPress={() => void playQueueList(songs, 0, playlist?.name ?? 'Playlist')}
                  style={[styles.playBtn, { backgroundColor: palette.primary }]}
                >
                  <Play size={18} color={palette.onPrimary} fill={palette.onPrimary} />
                  <Text style={[styles.playBtnText, { color: palette.onPrimary }]}>
                    Play All
                  </Text>
                </YumaPressable>

                <YumaPressable
                  onPress={handleShuffle}
                  style={[
                    styles.iconActionBtn,
                    {
                      backgroundColor: palette.glassBackground,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                  accessibilityLabel="Shuffle playlist"
                >
                  <Shuffle size={19} color={palette.onSurface} />
                </YumaPressable>

                <YumaPressable
                  onPress={handleStartMix}
                  style={[
                    styles.iconActionBtn,
                    {
                      backgroundColor: palette.glassBackground,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                  accessibilityLabel={isCustom ? 'Start local mix' : 'Start playlist radio'}
                >
                  <Radio size={19} color={palette.primary} />
                </YumaPressable>
              </View>
            ) : null}
          </View>
        </View>

        <View style={[styles.body, tabletBodyStyle]}>
          <SectionHeader title="Tracks" />
          {loading ? (
            <ShimmerSongRows count={6} />
          ) : songs.length > 0 ? (
            <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
              {songs.map((track, idx) => (
                <SongRow
                  key={`${track.id}_${idx}`}
                  track={track}
                  index={idx}
                  showIndex
                  isActive={currentTrack?.id === track.id}
                  isPlaying={currentTrack?.id === track.id && isPlaying}
                  onPress={() => void playQueueList(songs, idx, playlist?.name ?? 'Playlist')}
                  onMenuPress={openTrackActions}
                />
              ))}
            </YumaGlassCard>
          ) : (
            <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
              <Text style={[styles.emptyText, { color: palette.onSurfaceVariant }]}>
                This playlist is empty. Add songs from the track options menu (⋮).
              </Text>
            </YumaGlassCard>
          )}
        </View>
      </Animated.ScrollView>

      {/* Pinned top navigation overlay so back/actions stay accessible on scroll */}
      <View
        pointerEvents="box-none"
        style={[
          styles.topNav,
          tabletTopNavStyle,
          { paddingTop: insets.top + Spacing.sm },
        ]}
      >
        <YumaPressable
          onPress={() => router.back()}
          style={[
            styles.navBtn,
            {
              backgroundColor: hexToRgba(palette.background, 0.56),
              borderColor: palette.glassBorder,
            },
          ]}
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={palette.onSurface} />
        </YumaPressable>

        <View style={styles.topRightActions}>
          {playlist && songs.length > 0 ? (
            <YumaPressable
              onPress={handleExport}
              style={[
                styles.navBtn,
                {
                  backgroundColor: hexToRgba(palette.background, 0.56),
                  borderColor: palette.glassBorder,
                },
              ]}
              accessibilityLabel="Export playlist"
            >
              <Download size={18} color={palette.onSurface} />
            </YumaPressable>
          ) : null}

          {isCustom ? (
            <YumaPressable
              onPress={handleDeletePlaylist}
              style={[
                styles.navBtn,
                {
                  backgroundColor: hexToRgba(palette.error, 0.16),
                  borderColor: hexToRgba(palette.error, 0.36),
                },
              ]}
              accessibilityLabel="Delete playlist"
            >
              <Trash2 size={18} color={palette.error} />
            </YumaPressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  heroWrap: {
    position: 'relative',
    minHeight: 340,
    paddingBottom: Spacing.lg,
  },
  heroBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  topNav: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  topRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  navBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroContent: {
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  coverWrap: {
    width: 180,
    height: 180,
    borderRadius: Radius.sheetList,
    borderWidth: 0.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  coverImg: {
    width: '100%',
    height: '100%',
  },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 24,
    lineHeight: 30,
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  desc: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  meta: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 2,
    marginTop: Spacing.sm,
  },
  playBtn: {
    height: 48,
    paddingHorizontal: Spacing.lg + 4,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  playBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  iconActionBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm + 2,
  },
  listCard: {
    padding: Spacing.xs + 2,
  },
  emptyCard: {
    padding: Spacing.lg,
  },
  emptyText: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    textAlign: 'center',
  },
});
