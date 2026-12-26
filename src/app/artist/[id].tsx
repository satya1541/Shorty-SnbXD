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
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MediaCard, ShimmerBox, ShimmerSongRows, SongRow } from '@/components/cards';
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

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={onArtistScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingBottom: insets.bottom + BOTTOM_CLEARANCE,
        }}
      >
        {/* Morphing Artist Hero (YumaMorphingHeader.kt parity) */}
        <YumaMorphingHeader
          imageUrl={artist?.bannerUrl ?? artist?.thumbnailUrl}
          scrollY={scrollY}
          type="artist"
          loading={loading && !artist}
        >
          <View style={[styles.topNav, { paddingTop: insets.top + Spacing.sm, position: 'absolute', top: 0, left: 0, right: 0 }]}>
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

            {artist ? (
              <YumaPressable
                onPress={() => void handleToggleBlock()}
                style={[
                  styles.blockBtn,
                  {
                    backgroundColor: blocked
                      ? hexToRgba(palette.error, 0.22)
                      : hexToRgba(palette.background, 0.56),
                    borderColor: blocked
                      ? hexToRgba(palette.error, 0.48)
                      : palette.glassBorder,
                  },
                ]}
              >
                {blocked ? (
                  <Check size={15} color={palette.error} />
                ) : (
                  <Ban size={15} color={palette.onSurface} />
                )}
                <Text
                  style={[
                    styles.blockText,
                    { color: blocked ? palette.error : palette.onSurface },
                  ]}
                >
                  {blocked ? 'Blocked' : 'Block'}
                </Text>
              </YumaPressable>
            ) : null}
          </View>

          <View style={styles.heroContent}>
            {loading && !artist ? (
              <>
                <ShimmerBox width={156} height={156} borderRadius={78} />
                <ShimmerBox width={210} height={28} borderRadius={10} style={{ marginTop: 6 }} />
                <ShimmerBox width={118} height={14} borderRadius={7} />
                <ShimmerBox width={128} height={42} borderRadius={21} style={{ marginTop: 8 }} />
              </>
            ) : (
              <>
                <View
                  style={[
                    styles.avatarWrap,
                    {
                      backgroundColor: palette.surfaceContainerHigh,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  {artist?.thumbnailUrl ? (
                    <Image
                      source={{ uri: artist.thumbnailUrl }}
                      style={styles.avatarImg}
                      contentFit="cover"
                    />
                  ) : (
                    <UserRound size={58} color={palette.onSurfaceVariant} />
                  )}
                </View>

                <Text style={[styles.title, { color: palette.onSurface }]}>
                  {artist?.name ?? 'Artist unavailable'}
                </Text>

                {artist?.subscriberCount ? (
                  <Text style={[styles.meta, { color: palette.onSurfaceVariant }]}>
                    {artist.subscriberCount}
                  </Text>
                ) : null}
              </>
            )}

            {topSongs.length > 0 ? (
              <View style={styles.actionsRow}>
                <YumaPressable
                  onPress={() => void playQueueList(topSongs, 0, artist?.name ?? 'Artist')}
                  style={[styles.playBtn, { backgroundColor: palette.primary }]}
                >
                  <Play size={18} color={palette.onPrimary} fill={palette.onPrimary} />
                  <Text style={[styles.playBtnText, { color: palette.onPrimary }]}>
                    Play Top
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
                  accessibilityLabel="Shuffle top songs"
                >
                  <Shuffle size={19} color={palette.onSurface} />
                </YumaPressable>

                <YumaPressable
                  onPress={() => void startRadio(topSongs[0])}
                  style={[
                    styles.iconActionBtn,
                    {
                      backgroundColor: palette.glassBackground,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                  accessibilityLabel="Start artist radio"
                >
                  <Radio size={19} color={palette.primary} />
                </YumaPressable>
              </View>
            ) : null}
          </View>
        </YumaMorphingHeader>

        <View style={styles.sections}>
          {/* Top Songs */}
          <View style={styles.sectionPadded}>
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
              <View style={styles.headerInset}>
                <SectionHeader title="Albums" />
              </View>
              <FlatList
                horizontal
                data={artist.albums}
                keyExtractor={(item) => `alb_${item.id}`}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.carouselContent}
                renderItem={({ item }) => (
                  <MediaCard
                    title={item.title}
                    subtitle={item.year ? String(item.year) : 'Album'}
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
            </View>
          ) : null}

          {/* Singles */}
          {artist?.singles && artist.singles.length > 0 ? (
            <View style={styles.section}>
              <View style={styles.headerInset}>
                <SectionHeader title="Singles & EPs" />
              </View>
              <FlatList
                horizontal
                data={artist.singles}
                keyExtractor={(item) => `sng_${item.id}`}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.carouselContent}
                renderItem={({ item }) => (
                  <MediaCard
                    title={item.title}
                    subtitle={item.year ? String(item.year) : 'Single'}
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
            </View>
          ) : null}

          {/* Related Artists */}
          {artist?.relatedArtists && artist.relatedArtists.length > 0 ? (
            <View style={styles.section}>
              <View style={styles.headerInset}>
                <SectionHeader title="Fans Also Like" />
              </View>
              <FlatList
                horizontal
                data={artist.relatedArtists}
                keyExtractor={(item) => `rel_${item.id}`}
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
              <View style={styles.sectionPadded}>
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  navBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockBtn: {
    height: 38,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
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
  avatarWrap: {
    width: 172,
    height: 172,
    borderRadius: 86,
    borderWidth: 0.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 26,
    lineHeight: 32,
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  meta: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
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
