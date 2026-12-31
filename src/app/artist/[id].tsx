import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  Ban,
  Check,
  Play,
  Radio,
  Shuffle,
  UserRound,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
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

import { MediaCard, ShimmerBox, ShimmerSongRows, SongRow } from '@/components/cards';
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
import type { Artist, Track } from '@/types/music';

const BOTTOM_CLEARANCE = 168;

function hasArtistContent(a: Artist | null): boolean {
  if (!a) return false;
  return (
    (a.topSongs?.length ?? 0) > 0 ||
    (a.albums?.length ?? 0) > 0 ||
    (a.singles?.length ?? 0) > 0
  );
}

function normArtistName(raw?: string | null): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export default function ArtistDetailScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { isTablet, isLargeTablet, contentMaxWidth, horizontalPadding } = useTabletLayout();
  const { id, name, source } = useLocalSearchParams<{
    id?: string;
    name?: string;
    source?: string;
  }>();
  const { palette, appearance, haptics } = useTheme();
  const {
    currentTrack,
    isPlaying,
    playQueueList,
    startRadio,
    openTrackActions,
  } = useAudio();

  const [artist, setArtist] = useState<Artist | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const scrollY = useSharedValue(0);
  const onArtistScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const loadArtist = useCallback(async () => {
    const artistId = typeof id === 'string' ? id : '';
    const routeName = typeof name === 'string' ? name.trim() : '';
    if (!artistId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [isBlockedNow, loaded] = await Promise.all([
        songDao.isArtistBlocked(artistId),
        (async (): Promise<Artist | null> => {
          let primary: Artist | null = null;
          if (source === 'jiosaavn') {
            primary = await JioSaavn.getArtistDetails(artistId);
            if (!hasArtistContent(primary)) {
              const ytTry = await InnerTube.artist(artistId).catch(() => null);
              if (hasArtistContent(ytTry)) return ytTry;
              if (!primary && ytTry) primary = ytTry;
            }
          } else {
            primary = await InnerTube.artist(artistId).catch(() => null);
            if (!hasArtistContent(primary)) {
              const saavnTry = await JioSaavn.getArtistDetails(artistId).catch(() => null);
              if (hasArtistContent(saavnTry)) return saavnTry;
              if (!primary && saavnTry) primary = saavnTry;
            }
          }

          if (hasArtistContent(primary)) return primary;

          // Fallback by artist name when song credit browseIds point to empty/Topic channels.
          const fallbackName =
            routeName ||
            (primary?.name && primary.name !== 'Unknown Artist' ? primary.name : '');
          if (!fallbackName) return primary;

          const key = normArtistName(fallbackName);
          const ytSearch = await InnerTube.search(fallbackName, 'artists').catch(() => null);
          const ytHits = ytSearch?.artists ?? [];
          const ytMatch =
            ytHits.find((a) => normArtistName(a.name) === key && a.id !== artistId) ??
            ytHits.find((a) => a.id !== artistId) ??
            null;
          if (ytMatch?.id) {
            const resolvedYt = await InnerTube.artist(ytMatch.id).catch(() => null);
            if (hasArtistContent(resolvedYt)) return resolvedYt;
          }

          const saavnHits = await JioSaavn.searchArtists(fallbackName, 3).catch(() => []);
          const saavnMatch =
            saavnHits.find((a) => normArtistName(a.name) === key && a.id !== artistId) ??
            saavnHits.find((a) => a.id !== artistId) ??
            null;
          if (saavnMatch?.id) {
            const resolvedSaavn = await JioSaavn.getArtistDetails(saavnMatch.id).catch(() => null);
            if (hasArtistContent(resolvedSaavn)) return resolvedSaavn;
          }

          return primary;
        })(),
      ]);
      setBlocked(isBlockedNow);
      if (loaded) {
        setArtist(loaded);
      } else {
        const ref = await songDao.getArtistById(artistId);
        if (ref) {
          setArtist({
            id: ref.id,
            name: ref.name,
            thumbnailUrl: ref.thumbnailUrl,
            source: ref.source ?? 'youtube',
          });
        } else if (routeName) {
          setArtist({
            id: artistId,
            name: routeName,
            source: source === 'jiosaavn' ? 'jiosaavn' : 'youtube',
          });
        }
      }
    } catch {
      const ref = await songDao.getArtistById(artistId).catch(() => null);
      if (ref) {
        setArtist({
          id: ref.id,
          name: ref.name,
          thumbnailUrl: ref.thumbnailUrl,
          source: ref.source ?? 'youtube',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [id, name, source]);

  useEffect(() => {
    void loadArtist();
  }, [loadArtist]);

  const topSongs = useMemo<Track[]>(() => artist?.topSongs ?? [], [artist]);
  const heroHeight = isTablet
    ? isLargeTablet
      ? 460
      : 430
    : Math.round(Math.min(480, Math.max(390, windowWidth * 1.12)));
  const tabletContainerStyle = isTablet
    ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const tabletPadStyle = isTablet ? { paddingHorizontal: horizontalPadding } : undefined;
  const tabletHeroContentStyle = isTablet
    ? { maxWidth: 680, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const albumCardSize = isTablet ? (isLargeTablet ? 188 : 172) : undefined;
  const relatedArtistSize = isTablet ? (isLargeTablet ? 164 : 150) : undefined;
  const rawHeroUrl = artist?.bannerUrl ?? artist?.thumbnailUrl ?? null;
  const heroImageUrl = rawHeroUrl ? upscaleThumbnailUrl(rawHeroUrl, 1200) ?? rawHeroUrl : null;
  const stickyStart = Math.max(120, heroHeight - 210);
  const stickyEnd = Math.max(stickyStart + 60, heroHeight - 115);

  // Full-bleed hero image scroll animation (artist hero.mp4 parity):
  // - Scroll down through songs: calm parallax upward + subtle zoom + GPU cross-fade to pre-blurred copy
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

  const handleToggleBlock = useCallback(async () => {
    if (!artist) return;
    haptics.medium();
    if (blocked) {
      await songDao.unblockArtist(artist.id);
      setBlocked(false);
    } else {
      await songDao.blockArtist({
        id: artist.id,
        name: artist.name,
        thumbnailUrl: artist.thumbnailUrl,
        source: artist.source,
      });
      setBlocked(true);
    }
  }, [artist, blocked, haptics]);

  const handleShuffle = useCallback(() => {
    if (topSongs.length === 0) return;
    haptics.light();
    const shuffled = topSongs.slice().sort(() => Math.random() - 0.5);
    void playQueueList(shuffled, 0, artist?.name ?? 'Artist');
  }, [haptics, topSongs, playQueueList, artist?.name]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      {/* Fixed full-bleed Artist Hero image behind ScrollView (sharp -> pre-blurred GPU cross-fade) */}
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
              <UserRound size={88} color={hexToRgba(palette.onSurface, 0.24)} />
            </View>
          )}
        </Animated.View>

        {/* Top legibility vignette */}
        <LinearGradient
          colors={[hexToRgba('#000000', 0.45), 'transparent']}
          locations={[0, 0.3]}
          style={StyleSheet.absoluteFill}
        />

        {/* Smooth bottom dissolve into page background */}
        <LinearGradient
          colors={[
            'transparent',
            hexToRgba(palette.background, 0.16),
            hexToRgba(palette.background, 0.52),
            hexToRgba(palette.background, 0.86),
            palette.background,
          ]}
          locations={[0.42, 0.62, 0.78, 0.91, 1]}
          style={StyleSheet.absoluteFill}
        />

        {/* Progressive scroll darken for crisp song-row contrast */}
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
        onScroll={onArtistScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingBottom: insets.bottom + BOTTOM_CLEARANCE,
        }}
      >
        {/* Full-bleed Artist Hero Foreground */}
        <View style={[styles.heroForeground, { minHeight: heroHeight }]}>
          <View style={[styles.heroContent, tabletHeroContentStyle]}>
            {loading && !artist ? (
              <>
                <ShimmerBox width={220} height={32} borderRadius={10} />
                <ShimmerBox width={112} height={22} borderRadius={11} style={{ marginTop: 4 }} />
                <ShimmerBox width={168} height={48} borderRadius={24} style={{ marginTop: 10 }} />
              </>
            ) : (
              <>
                <Text numberOfLines={2} style={styles.title}>
                  {artist?.name ?? 'Artist unavailable'}
                </Text>

                {artist?.subscriberCount ? (
                  <View style={styles.metaPill}>
                    <Text style={styles.metaPillText}>{artist.subscriberCount}</Text>
                  </View>
                ) : null}
              </>
            )}

            {topSongs.length > 0 ? (
              <View style={styles.actionsRow}>
                <YumaPressable
                  onPress={handleShuffle}
                  style={styles.iconActionBtn}
                  accessibilityLabel="Shuffle top songs"
                >
                  <Shuffle size={19} color="#FFFFFF" />
                </YumaPressable>

                <YumaPressable
                  onPress={() => void playQueueList(topSongs, 0, artist?.name ?? 'Artist')}
                  style={[styles.playBtn, { backgroundColor: palette.primary }]}
                >
                  <Play size={18} color={palette.onPrimary} fill={palette.onPrimary} />
                  <Text style={[styles.playBtnText, { color: palette.onPrimary }]}>
                    Play
                  </Text>
                </YumaPressable>

                <YumaPressable
                  onPress={() => void startRadio(topSongs[0])}
                  style={styles.iconActionBtn}
                  accessibilityLabel="Start artist radio"
                >
                  <Radio size={19} color="#FFFFFF" />
                </YumaPressable>
              </View>
            ) : null}
          </View>
        </View>

        <View style={[styles.sections, tabletContainerStyle]}>
          {/* Top Songs */}
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <SectionHeader title="Top Songs" />
            {loading ? (
              <ShimmerSongRows count={5} />
            ) : topSongs.length > 0 ? (
              <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                {topSongs.slice(0, 12).map((track, idx) => (
                  <SongRow
                    key={`${track.id}_${idx}`}
                    track={track}
                    index={idx}
                    showIndex
                    isActive={currentTrack?.id === track.id}
                    isPlaying={currentTrack?.id === track.id && isPlaying}
                    onPress={() => void playQueueList(topSongs, idx, artist?.name ?? 'Artist')}
                    onMenuPress={openTrackActions}
                  />
                ))}
              </YumaGlassCard>
            ) : (
              <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                <Text style={[styles.emptyText, { color: palette.onSurfaceVariant }]}>
                  No songs found for this artist.
                </Text>
              </YumaGlassCard>
            )}
          </View>

          {/* Albums */}
          {artist?.albums && artist.albums.length > 0 ? (
            <View style={styles.section}>
              <View style={[styles.headerInset, tabletPadStyle]}>
                <SectionHeader title="Albums" />
              </View>
              <FlatList
                horizontal
                data={artist.albums}
                keyExtractor={(item) => `alb_${item.id}`}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
                renderItem={({ item }) => (
                  <MediaCard
                    title={item.title}
                    subtitle={item.year ? String(item.year) : 'Album'}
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
            </View>
          ) : null}

          {/* Singles */}
          {artist?.singles && artist.singles.length > 0 ? (
            <View style={styles.section}>
              <View style={[styles.headerInset, tabletPadStyle]}>
                <SectionHeader title="Singles & EPs" />
              </View>
              <FlatList
                horizontal
                data={artist.singles}
                keyExtractor={(item) => `sng_${item.id}`}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
                renderItem={({ item }) => (
                  <MediaCard
                    title={item.title}
                    subtitle={item.year ? String(item.year) : 'Single'}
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
            </View>
          ) : null}

          {/* Related Artists */}
          {artist?.relatedArtists && artist.relatedArtists.length > 0 ? (
            <View style={styles.section}>
              <View style={[styles.headerInset, tabletPadStyle]}>
                <SectionHeader title="Fans Also Like" />
              </View>
              <FlatList
                horizontal
                data={artist.relatedArtists}
                keyExtractor={(item) => `rel_${item.id}`}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
                renderItem={({ item }) => (
                  <MediaCard
                    title={item.name}
                    subtitle="Artist"
                    imageUrl={item.thumbnailUrl}
                    kind="artist"
                    shape="round"
                    size={relatedArtistSize}
                    onPress={() =>
                      router.push({
                        pathname: '/artist/[id]',
                        params: { id: item.id, source: item.source ?? artist.source },
                      })
                    }
                  />
                )}
              />
            </View>
          ) : null}

          {/* Bio */}
          {(() => {
            const bio = artist?.description?.trim();
            if (!bio || bio === '[]' || bio === '{}') return null;
            return (
              <View style={[styles.sectionPadded, tabletPadStyle]}>
                <SectionHeader title="About" />
                <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.bioCard}>
                  <Text style={[styles.bioText, { color: palette.onSurfaceVariant }]}>
                    {bio}
                  </Text>
                </YumaGlassCard>
              </View>
            );
          })()}
        </View>
      </Animated.ScrollView>

      {/* Pinned sticky top bar (compact artist title fades in once scrolled past hero) */}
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
        <View style={[styles.topNavRow, tabletContainerStyle]}>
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
            {artist?.name ?? ''}
          </Animated.Text>

          {artist ? (
            <YumaPressable
              onPress={() => void handleToggleBlock()}
              style={[
                styles.blockBtn,
                blocked
                  ? {
                      backgroundColor: hexToRgba(palette.error, 0.24),
                      borderColor: hexToRgba(palette.error, 0.5),
                    }
                  : null,
              ]}
            >
              {blocked ? (
                <Check size={15} color={palette.error} />
              ) : (
                <Ban size={15} color="#FFFFFF" />
              )}
              <Text
                style={[
                  styles.blockText,
                  { color: blocked ? palette.error : '#FFFFFF' },
                ]}
              >
                {blocked ? 'Blocked' : 'Block'}
              </Text>
            </YumaPressable>
          ) : (
            <View style={{ width: 42 }} />
          )}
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
  blockBtn: {
    height: 38,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(0,0,0,0.42)',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.16)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  blockText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  heroContent: {
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 32,
    lineHeight: 38,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.6,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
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
  sections: {
    gap: Spacing.lg,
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
  },
  emptyText: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    textAlign: 'center',
  },
  bioCard: {
    padding: Spacing.md,
  },
  bioText: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    lineHeight: 20,
  },
});
