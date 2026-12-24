import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  Disc3,
  Play,
  Radio,
  Shuffle,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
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
import { songDao } from '@/db';
import { InnerTube, JioSaavn } from '@/services/api';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Album, Track } from '@/types/music';

const BOTTOM_CLEARANCE = 168;

export default function AlbumDetailScreen() {
  const insets = useSafeAreaInsets();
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

  const [album, setAlbum] = useState<Album | null>(null);
  const [loading, setLoading] = useState(true);
  const scrollY = useSharedValue(0);
  const onAlbumScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const loadAlbum = useCallback(async () => {
    const albumId = typeof id === 'string' ? id : '';
    if (!albumId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      let loaded: Album | null = null;
      if (source === 'jiosaavn') {
        loaded = await JioSaavn.getAlbumDetails(albumId);
      } else if (source === 'local') {
        const stored = await songDao.getAlbumById(albumId);
        if (stored) {
          const allLocal = await songDao.localSongs();
          loaded = {
            ...stored,
            songs: allLocal.filter((t) => t.albumId === albumId || t.albumName === stored.title),
          };
        }
      } else {
        loaded = await InnerTube.album(albumId);
        if (!loaded) {
          loaded = await JioSaavn.getAlbumDetails(albumId);
        }
      }

      if (!loaded) {
        loaded = await songDao.getAlbumById(albumId);
      }
      setAlbum(loaded);
    } catch {
      const fallback = await songDao.getAlbumById(albumId).catch(() => null);
      setAlbum(fallback);
    } finally {
      setLoading(false);
    }
  }, [id, source]);

  useEffect(() => {
    void loadAlbum();
  }, [loadAlbum]);

  const songs = useMemo<Track[]>(() => album?.songs ?? [], [album]);

  const totalDurationSec = useMemo(
    () => songs.reduce((sum, s) => sum + (s.durationSec || 0), 0),
    [songs]
  );

  const handleShuffle = useCallback(() => {
    if (songs.length === 0) return;
    haptics.light();
    const shuffled = songs.slice().sort(() => Math.random() - 0.5);
    void playQueueList(shuffled, 0, album?.title ?? 'Album');
  }, [haptics, songs, playQueueList, album?.title]);

  const handleStartMix = useCallback(() => {
    if (songs.length === 0) return;
    haptics.light();
    if (source === 'local' && album?.id) {
      void playLocalMix(album.id, album.title ?? 'Album Mix');
    } else {
      void startRadio(songs[0]);
    }
  }, [haptics, songs, source, album?.id, album?.title, playLocalMix, startRadio]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={onAlbumScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingBottom: insets.bottom + BOTTOM_CLEARANCE,
        }}
      >
        {/* Morphing Album Hero (YumaMorphingHeader.kt parity) */}
        <YumaMorphingHeader
          imageUrl={album?.thumbnailUrl}
          scrollY={scrollY}
          type="album"
          loading={loading && !album}
        >
          <View style={[styles.topNav, { paddingTop: insets.top + Spacing.sm, position: 'absolute', top: 0, left: 0, right: 0 }]}>
            <YumaPressable
              onPress={() => router.back()}
              style={[
                styles.backBtn,
                {
                  backgroundColor: hexToRgba(palette.background, 0.56),
                  borderColor: palette.glassBorder,
                },
              ]}
              accessibilityLabel="Go back"
            >
              <ArrowLeft size={20} color={palette.onSurface} />
            </YumaPressable>
          </View>

          <View style={styles.heroContent}>
            {loading && !album ? (
              <>
                <ShimmerBox width={180} height={180} borderRadius={Radius.md + 4} />
                <ShimmerBox width={220} height={26} borderRadius={10} style={{ marginTop: 6 }} />
                <ShimmerBox width={140} height={14} borderRadius={7} />
                <ShimmerBox width={132} height={42} borderRadius={21} style={{ marginTop: 8 }} />
              </>
            ) : (
              <>
                <View
                  style={[
                    styles.coverWrap,
                    {
                      backgroundColor: palette.surfaceContainerHigh,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  {album?.thumbnailUrl ? (
                    <Image
                      source={{ uri: album.thumbnailUrl }}
                      style={styles.coverImg}
                      contentFit="cover"
                    />
                  ) : (
                    <Disc3 size={56} color={palette.onSurfaceVariant} />
                  )}
                </View>

                <Text style={[styles.title, { color: palette.onSurface }]}>
                  {album?.title ?? 'Album unavailable'}
                </Text>

                {album?.artist ? (
                  <YumaPressable
                    onPress={() => {
                      const first = album.artists?.[0];
                      if (first?.id) {
                        router.push({
                          pathname: '/artist/[id]',
                          params: { id: first.id, source: first.source ?? album.source },
                        });
                      }
                    }}
                  >
                    <Text style={[styles.artist, { color: palette.primary }]}>
                      {album.artist}
                    </Text>
                  </YumaPressable>
                ) : null}

                <Text style={[styles.meta, { color: palette.onSurfaceVariant }]}>
                  {[
                    album?.year ? String(album.year) : null,
                    songs.length > 0 ? `${songs.length} tracks` : null,
                    totalDurationSec > 0 ? formatDuration(totalDurationSec) : null,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </Text>
              </>
            )}

            {/* Primary Actions */}
            {songs.length > 0 ? (
              <View style={styles.actionsRow}>
                <YumaPressable
                  onPress={() => void playQueueList(songs, 0, album?.title ?? 'Album')}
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
                  accessibilityLabel="Shuffle album"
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
                  accessibilityLabel="Start radio mix"
                >
                  <Radio size={19} color={palette.primary} />
                </YumaPressable>
              </View>
            ) : null}
          </View>
        </YumaMorphingHeader>

        {/* Tracklist */}
        <View style={styles.body}>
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
                  onPress={() => void playQueueList(songs, idx, album?.title ?? 'Album')}
                  onMenuPress={openTrackActions}
                />
              ))}
            </YumaGlassCard>
          ) : (
            <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
              <Text style={[styles.emptyText, { color: palette.onSurfaceVariant }]}>
                No tracks could be loaded for this album right now.
              </Text>
            </YumaGlassCard>
          )}
        </View>
      </Animated.ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  heroWrap: {
    paddingBottom: Spacing.lg,
  },
  topNav: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  backBtn: {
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
    width: 210,
    height: 210,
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
  artist: {
    fontFamily: FontFamily.semibold,
    fontSize: 15,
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
