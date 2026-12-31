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
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShimmerBox, ShimmerSongRows, SongRow, formatDuration } from '@/components/cards';
import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaPressable,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { songDao } from '@/db';
import { InnerTube, JioSaavn } from '@/services/api';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Album, Track } from '@/types/music';

const BOTTOM_CLEARANCE = 168;

export default function AlbumDetailScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { isTablet, isLargeTablet, contentMaxWidth, horizontalPadding } = useTabletLayout();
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

  const heroHeight = isTablet
    ? isLargeTablet
      ? 440
      : 420
    : Math.round(Math.min(480, Math.max(390, windowWidth * 1.12)));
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
  const tabletTopNavStyle = isTablet
    ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const rawHeroUrl = album?.thumbnailUrl ?? null;
  const heroImageUrl = rawHeroUrl ? upscaleThumbnailUrl(rawHeroUrl, 1200) ?? rawHeroUrl : null;
  const stickyStart = Math.max(120, heroHeight - 210);
  const stickyEnd = Math.max(stickyStart + 60, heroHeight - 115);

  // Full-bleed hero image scroll animation (matches Artist Hero):
  // - Scroll down through tracks: calm parallax upward + subtle zoom + GPU cross-fade to pre-blurred copy
  // - Pull down / overscroll: elastic stretch-zoom pinned cleanly to the top edge
  const heroMediaStyle = useAnimatedStyle(() => {
    const y = scrollY.value;
    if (appearance.reduceMotion) {
      return { transform: [{ translateY: 0 }, { scale: 1 }] };
    }
    if (y < 0) {
      const pullScale = interpolate(y, [-180, 0], [1.22, 1], Extrapolation.CLAMP);
      return {
        transform: [{ translateY: 0 }, { scale: pullScale }],
      };
    }
    const translateY = -Math.min(y * 0.28, heroHeight * 0.35);
    const scale = interpolate(y, [0, 320], [1, 1.08], Extrapolation.CLAMP);
    return {
      transform: [{ translateY }, { scale }],
    };
  });

  // Cross-fade into pre-blurred layer on scroll (zero live blur-radius recomputation = locked 60fps).
  const heroBlurStyle = useAnimatedStyle(() => {
    const op = interpolate(scrollY.value, [10, 190], [0, 1], Extrapolation.CLAMP);
    return { opacity: op };
  });

  const heroDarkenStyle = useAnimatedStyle(() => {
    const op = interpolate(scrollY.value, [40, 320], [0, 0.72], Extrapolation.CLAMP);
    return { opacity: op };
  });

  const stickyBarBgStyle = useAnimatedStyle(() => {
    const op = interpolate(scrollY.value, [stickyStart, stickyEnd], [0, 1], Extrapolation.CLAMP);
    return { opacity: op };
  });

  const stickyTitleStyle = useAnimatedStyle(() => {
    const op = interpolate(scrollY.value, [stickyStart + 18, stickyEnd], [0, 1], Extrapolation.CLAMP);
    const ty = interpolate(scrollY.value, [stickyStart + 18, stickyEnd], [8, 0], Extrapolation.CLAMP);
    return { opacity: op, transform: [{ translateY: ty }] };
  });

  const metaLine = [
    album?.year ? String(album.year) : null,
    songs.length > 0 ? `${songs.length} tracks` : null,
    totalDurationSec > 0 ? formatDuration(totalDurationSec) : null,
  ]
    .filter(Boolean)
    .join(' • ');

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

      {/* Fixed full-bleed Album Hero image behind ScrollView (sharp -> pre-blurred GPU cross-fade) */}
      <View pointerEvents="none" style={[styles.heroBackdrop, { height: heroHeight + 40 }]}>
        <Animated.View style={[StyleSheet.absoluteFill, heroMediaStyle]}>
          {heroImageUrl ? (
            <>
              <Image
                source={{ uri: heroImageUrl }}
                cachePolicy="memory-disk"
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                contentPosition="top center"
                transition={220}
              />
              <Animated.View style={[StyleSheet.absoluteFill, heroBlurStyle]}>
                <Image
                  source={{ uri: heroImageUrl }}
                  cachePolicy="memory-disk"
                  blurRadius={Platform.OS === 'ios' ? 28 : 16}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  contentPosition="top center"
                />
              </Animated.View>
            </>
          ) : loading ? (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.background }]} />
          ) : (
            <View
              style={[
                styles.heroFallbackBg,
                { backgroundColor: palette.surfaceContainerHigh },
              ]}
            >
              <Disc3 size={88} color={hexToRgba(palette.onSurface, 0.24)} />
            </View>
          )}
        </Animated.View>

        {/* Top legibility vignette */}
        <LinearGradient
          colors={[hexToRgba('#000000', 0.45), 'transparent']}
          locations={[0, 0.3]}
          style={StyleSheet.absoluteFill}
        />

        {/* Smooth bottom dissolve into page background (keeps text legible even on white covers) */}
        <LinearGradient
          colors={[
            'transparent',
            hexToRgba(palette.background, 0.28),
            hexToRgba(palette.background, 0.64),
            hexToRgba(palette.background, 0.9),
            palette.background,
          ]}
          locations={[0.28, 0.5, 0.68, 0.84, 1]}
          style={StyleSheet.absoluteFill}
        />

        {/* Progressive scroll darken for crisp track-row contrast */}
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: palette.background },
            heroDarkenStyle,
          ]}
        />
      </View>

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={onAlbumScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingBottom: insets.bottom + BOTTOM_CLEARANCE,
        }}
      >
        {/* Full-bleed Album Hero Foreground */}
        <View style={[styles.heroForeground, { minHeight: heroHeight }]}>
          <View style={[styles.heroContent, tabletHeroContentStyle]}>
            {loading && !album ? (
              <>
                <ShimmerBox width={220} height={32} borderRadius={10} />
                <ShimmerBox width={140} height={18} borderRadius={9} style={{ marginTop: 4 }} />
                <ShimmerBox width={168} height={48} borderRadius={24} style={{ marginTop: 10 }} />
              </>
            ) : (
              <>
                <Text numberOfLines={2} style={styles.title}>
                  {album?.title ?? 'Album unavailable'}
                </Text>

                {album?.artist ? (
                  <YumaPressable
                    onPress={() => {
                      const first = album.artists?.[0];
                      if (first?.id) {
                        router.push({
                          pathname: '/artist/[id]',
                          params: {
                            id: first.id,
                            name: first.name,
                            source: first.source ?? album.source,
                          },
                        });
                      }
                    }}
                  >
                    <Text numberOfLines={1} style={styles.artist}>
                      {album.artist}
                    </Text>
                  </YumaPressable>
                ) : null}

                {metaLine ? (
                  <View style={styles.metaPill}>
                    <Text style={styles.metaPillText}>{metaLine}</Text>
                  </View>
                ) : null}
              </>
            )}

            {/* Primary Actions */}
            {songs.length > 0 ? (
              <View style={styles.actionsRow}>
                <YumaPressable
                  onPress={handleShuffle}
                  style={styles.iconActionBtn}
                  accessibilityLabel="Shuffle album"
                >
                  <Shuffle size={19} color="#FFFFFF" />
                </YumaPressable>

                <YumaPressable
                  onPress={() => void playQueueList(songs, 0, album?.title ?? 'Album')}
                  style={[styles.playBtn, { backgroundColor: palette.primary }]}
                >
                  <Play size={18} color={palette.onPrimary} fill={palette.onPrimary} />
                  <Text style={[styles.playBtnText, { color: palette.onPrimary }]}>
                    Play
                  </Text>
                </YumaPressable>

                <YumaPressable
                  onPress={handleStartMix}
                  style={styles.iconActionBtn}
                  accessibilityLabel="Start radio mix"
                >
                  <Radio size={19} color="#FFFFFF" />
                </YumaPressable>
              </View>
            ) : null}
          </View>
        </View>

        {/* Tracklist */}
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

      {/* Pinned sticky top bar (compact album title fades in once scrolled past hero) */}
      <View
        pointerEvents="box-none"
        style={[
          styles.stickyTopBar,
          { paddingTop: insets.top + Spacing.sm },
          isTablet ? { paddingHorizontal: horizontalPadding } : undefined,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: hexToRgba(palette.background, 0.88) },
            stickyBarBgStyle,
          ]}
        />
        <View style={[styles.topNavRow, tabletTopNavStyle]}>
          <YumaPressable
            onPress={() => router.back()}
            style={styles.navBtn}
            accessibilityLabel="Go back"
          >
            <ArrowLeft size={20} color="#FFFFFF" />
          </YumaPressable>

          <Animated.Text
            numberOfLines={1}
            style={[styles.stickyTitle, { color: palette.onSurface }, stickyTitleStyle]}
          >
            {album?.title ?? ''}
          </Animated.Text>

          <View style={{ width: 42 }} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  heroBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  heroFallbackBg: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroForeground: {
    justifyContent: 'flex-end',
    paddingBottom: Spacing.lg,
  },
  stickyTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    elevation: 20,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  topNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  stickyTitle: {
    flex: 1,
    fontFamily: FontFamily.bold,
    fontSize: 17,
    textAlign: 'center',
  },
  navBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(0,0,0,0.42)',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroContent: {
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 30,
    lineHeight: 36,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.5,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  artist: {
    fontFamily: FontFamily.semibold,
    fontSize: 15,
    color: 'rgba(255,255,255,0.9)',
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  metaPill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  metaPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    marginTop: Spacing.xs + 2,
  },
  playBtn: {
    height: 48,
    paddingHorizontal: Spacing.xl + 4,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  playBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: 15.5,
  },
  iconActionBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.18)',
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
