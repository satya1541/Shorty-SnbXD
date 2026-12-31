import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import {
  Check,
  ChevronRight,
  LogIn,
  Play,
  UserRound,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  CommunityPlaylistCarousel,
  HeroCarousel,
  HomeAccountMenuModal,
  MediaCard,
  ShimmerHeroCard,
  ShimmerMediaCarousel,
  ShimmerSongRows,
  SongRow,
  SpeedDialGrid,
  type CommunityPlaylistCardItem,
  type HeroCarouselItem,
} from '@/components/cards';
import { RecapHomeEntryCard } from '@/components/recap/RecapHomeEntryCard';
import {
  AnimatedHomeBackground,
  RevealOnAppear,
  YumaChip,
  YumaGlassCard,
  YumaPressable,
  YumaArcLoader,
  resetRevealSeenKeys,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { songDao } from '@/db';
import { InnerTube } from '@/services/api';
import {
  loadForgottenFavorites,
  loadKeepListening,
  loadQuickPicks,
  loadSimilarRecommendations,
  loadSpeedDial,
} from '@/services/queue';
import { getSpeedDialPins, toggleSpeedDialPin } from '@/services/storage';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type {
  HomeChip,
  HomeShelf,
  HomeShelfItem,
  Playlist,
  SimilarRecommendation,
  Track,
} from '@/types/music';

const BOTTOM_CLEARANCE = 168;

// YumaPlayer HomeLayoutConfig.kt exact tokens
const SHELF_SPACING = 15;
const SHELF_HORIZONTAL_PADDING = 16;
const HOME_SECTION_SPACING = 18;

function computeCardWidth(availableWidth: number): number {
  const usable = availableWidth - SHELF_HORIZONTAL_PADDING * 2;
  return Math.max(132, Math.min(160, Math.round(usable / 2.35)));
}

function computeArtistSize(cardWidth: number): number {
  return Math.max(122, Math.min(146, Math.round(cardWidth * 0.9)));
}

function getShelfItemKey(item: HomeShelfItem, index: number): string {
  switch (item.kind) {
    case 'track':
      return `t_${item.data.id}_${index}`;
    case 'album':
      return `al_${item.data.id}_${index}`;
    case 'artist':
      return `ar_${item.data.id}_${index}`;
    case 'playlist':
      return `pl_${item.data.id}_${index}`;
  }
}

interface YumaSectionHeaderProps {
  title: string;
  label?: string | null;
  thumbnailUrl?: string | null;
  isRoundThumbnail?: boolean;
  fallbackIcon?: React.ReactNode;
  actionLabel?: string;
  onPress?: () => void;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  surfaceBg: string;
  horizontalPadding?: number;
}

/**
 * YumaPlayer HomeSectionHeader.kt parity:
 * Min height 56-64dp, optional 38dp circular/rounded-square thumbnail,
 * optional eyebrow label above bold title, optional trailing action pill / chevron.
 */
const YumaSectionHeader = React.memo(function YumaSectionHeader({
  title,
  label,
  thumbnailUrl,
  isRoundThumbnail = false,
  fallbackIcon,
  actionLabel,
  onPress,
  textColor,
  mutedColor,
  accentColor,
  surfaceBg,
  horizontalPadding,
}: YumaSectionHeaderProps) {
  const showThumb = Boolean(thumbnailUrl || fallbackIcon);

  const content = (
    <View
      style={[
        styles.yumaHeader,
        horizontalPadding != null ? { paddingHorizontal: horizontalPadding } : undefined,
      ]}
    >
      {showThumb ? (
        <View
          style={[
            styles.yumaHeaderThumb,
            {
              borderRadius: isRoundThumbnail ? 19 : 10,
              backgroundColor: surfaceBg,
            },
          ]}
        >
          {thumbnailUrl ? (
            <Image
              source={{ uri: thumbnailUrl }}
              cachePolicy="memory-disk"
              style={styles.yumaHeaderThumbImg}
              contentFit="cover"
            />
          ) : (
            fallbackIcon
          )}
        </View>
      ) : null}

      <View style={styles.yumaHeaderText}>
        {label ? (
          <Text numberOfLines={1} style={[styles.yumaHeaderLabel, { color: mutedColor }]}>
            {label}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={[styles.yumaHeaderTitle, { color: textColor }]}>
          {title}
        </Text>
      </View>

      {onPress ? (
        <View style={styles.yumaHeaderAction}>
          {actionLabel ? (
            <Text style={[styles.yumaHeaderActionText, { color: accentColor }]}>
              {actionLabel}
            </Text>
          ) : null}
          <ChevronRight size={20} color={actionLabel ? accentColor : mutedColor} />
        </View>
      ) : null}
    </View>
  );

  if (!onPress) return content;

  return (
    <YumaPressable onPress={onPress} pressedScale={0.985} accessibilityRole="button">
      {content}
    </YumaPressable>
  );
});

const SimilarRecShelfSection = React.memo(function SimilarRecShelfSection({
  rec,
  textColor,
  mutedColor,
  accentColor,
  surfaceBg,
  renderShelfItem,
  horizontalPadding,
  containerStyle,
}: {
  rec: SimilarRecommendation;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  surfaceBg: string;
  renderShelfItem: (item: HomeShelfItem, shelfTracks: Track[], showPlayOverlay?: boolean) => React.ReactNode;
  horizontalPadding?: number;
  containerStyle?: { maxWidth: number | undefined; width: '100%'; alignSelf: 'center' };
}) {
  const shelfTracks = useMemo(
    () =>
      rec.items
        .filter((i): i is { kind: 'track'; data: Track } => i.kind === 'track')
        .map((i) => i.data),
    [rec.items]
  );

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<HomeShelfItem>) =>
      renderShelfItem(item, shelfTracks) as React.ReactElement,
    [renderShelfItem, shelfTracks]
  );

  return (
    <View style={[styles.section, containerStyle]}>
      <YumaSectionHeader
        title={rec.seedTitle}
        label="Similar to"
        thumbnailUrl={rec.seedThumbnail}
        isRoundThumbnail={rec.seedType === 'artist'}
        textColor={textColor}
        mutedColor={mutedColor}
        accentColor={accentColor}
        surfaceBg={surfaceBg}
        horizontalPadding={horizontalPadding}
      />
      <FlatList
        horizontal
        data={rec.items}
        keyExtractor={getShelfItemKey}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={3}
        removeClippedSubviews={Platform.OS === 'android'}
        contentContainerStyle={[
          styles.carouselContent,
          horizontalPadding != null ? { paddingHorizontal: horizontalPadding } : undefined,
        ]}
        renderItem={renderItem}
      />
    </View>
  );
});

const RemoteHomeShelfSection = React.memo(function RemoteHomeShelfSection({
  shelf,
  shelfIdx,
  textColor,
  mutedColor,
  accentColor,
  surfaceBg,
  onPlayAll,
  renderShelfItem,
  horizontalPadding,
  containerStyle,
}: {
  shelf: HomeShelf;
  shelfIdx: number;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  surfaceBg: string;
  onPlayAll: (tracks: Track[], title: string) => void;
  renderShelfItem: (item: HomeShelfItem, shelfTracks: Track[], showPlayOverlay?: boolean) => React.ReactNode;
  horizontalPadding?: number;
  containerStyle?: { maxWidth: number | undefined; width: '100%'; alignSelf: 'center' };
}) {
  const shelfTracks = useMemo(
    () =>
      shelf.items
        .filter((i): i is { kind: 'track'; data: Track } => i.kind === 'track')
        .map((i) => i.data),
    [shelf.items]
  );

  const showPlayOverlay = useMemo(
    () => /mix|video|trending|cover|remix|long listen/i.test(shelf.title),
    [shelf.title]
  );

  const handlePlayAll = useCallback(() => {
    onPlayAll(shelfTracks, shelf.title);
  }, [onPlayAll, shelf.title, shelfTracks]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<HomeShelfItem>) =>
      renderShelfItem(item, shelfTracks, showPlayOverlay) as React.ReactElement,
    [renderShelfItem, shelfTracks, showPlayOverlay]
  );

  return (
    <RevealOnAppear revealKey={`shelf_${shelf.id}`} index={shelfIdx}>
      <View style={[styles.section, containerStyle]}>
        <YumaSectionHeader
          title={shelf.title}
          label={shelf.subtitle}
          actionLabel={shelfTracks.length > 1 ? 'Play all' : undefined}
          onPress={shelfTracks.length > 1 ? handlePlayAll : undefined}
          textColor={textColor}
          mutedColor={mutedColor}
          accentColor={accentColor}
          surfaceBg={surfaceBg}
          horizontalPadding={horizontalPadding}
        />
        <FlatList
          horizontal
          data={shelf.items}
          keyExtractor={getShelfItemKey}
          showsHorizontalScrollIndicator={false}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={3}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={[
            styles.carouselContent,
            horizontalPadding != null ? { paddingHorizontal: horizontalPadding } : undefined,
          ]}
          renderItem={renderItem}
        />
      </View>
    </RevealOnAppear>
  );
});

const SHORTY_BRAND_ICON = require('../../../assets/images/home-header-icon.png');

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { isTablet, isLargeTablet, contentMaxWidth, horizontalPadding } = useTabletLayout();
  const { palette, appearance, haptics } = useTheme();
  const { activeAccount, isSignedIn } = useAuth();
  const {
    currentTrack,
    isPlaying,
    playbackSettings,
    playTrack,
    playQueueList,
    openTrackActions,
  } = useAudio();

  const cardWidth = useMemo(
    () => (isTablet ? (isLargeTablet ? 196 : 180) : computeCardWidth(width)),
    [isLargeTablet, isTablet, width]
  );
  const artistSize = useMemo(
    () => (isTablet ? (isLargeTablet ? 168 : 154) : computeArtistSize(cardWidth)),
    [cardWidth, isLargeTablet, isTablet]
  );
  const tabletContainerStyle = useMemo(
    () =>
      isTablet
        ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
        : undefined,
    [contentMaxWidth, isTablet]
  );
  const tabletPadStyle = isTablet ? { paddingHorizontal: horizontalPadding } : undefined;
  const tabletHPad = isTablet ? horizontalPadding : undefined;
  const forgottenColumnWidth = useMemo(() => {
    const candidate = width * 0.475 >= 320 ? width * 0.475 : width * 0.88;
    return Math.round(Math.min(420, Math.max(268, candidate)));
  }, [width]);

  const [refreshing, setRefreshing] = useState(false);
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [accountMenuVisible, setAccountMenuVisible] = useState(false);
  const scrollY = useSharedValue(0);

  const onHomeScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const brandOpacityStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 90], [1, 0], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [0, 90], [0, -8], Extrapolation.CLAMP) }],
  }));

  const greetingOpacityStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [50, 140], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.value, [50, 140], [8, 0], Extrapolation.CLAMP) }],
  }));

  const [chips, setChips] = useState<HomeChip[]>([]);
  const [selectedChipParams, setSelectedChipParams] = useState<string | null>(null);
  const [speedDialItems, setSpeedDialItems] = useState<HomeShelfItem[]>([]);
  const [quickPicks, setQuickPicks] = useState<Track[]>([]);
  const [keepListening, setKeepListening] = useState<HomeShelfItem[]>([]);
  const [forgottenFavorites, setForgottenFavorites] = useState<Track[]>([]);
  const [similarRecs, setSimilarRecs] = useState<SimilarRecommendation[]>([]);
  const [accountPlaylists, setAccountPlaylists] = useState<Playlist[]>([]);
  const [remoteShelves, setRemoteShelves] = useState<HomeShelf[]>([]);
  const [continuation, setContinuation] = useState<string | null>(null);

  const loadLocalSections = useCallback(async () => {
    try {
      const [pins, picks, keep, forgotten] = await Promise.all([
        getSpeedDialPins(),
        loadQuickPicks(appearance.quickPicksMode, songDao),
        loadKeepListening(songDao),
        loadForgottenFavorites(songDao),
      ]);
      const dial = await loadSpeedDial(pins, songDao);
      setSpeedDialItems(dial);
      setQuickPicks(picks ?? []);
      setKeepListening(keep);
      setForgottenFavorites(forgotten);
    } catch {
      // Keep UI responsive if DB has not been seeded yet
    } finally {
      setLoadingLocal(false);
    }

    // Load "Similar to..." asynchronously so local rows appear fast
    try {
      const recs = await loadSimilarRecommendations(
        songDao,
        {
          fetchArtist: (id) => InnerTube.artist(id),
          fetchNext: (endpoint, cont, follow) => InnerTube.next(endpoint, cont, follow),
          fetchRelated: (endpoint) => InnerTube.related(endpoint),
        },
        {
          hideExplicit: playbackSettings.hideExplicit,
          hideVideo: playbackSettings.hideVideo,
        }
      );
      setSimilarRecs(recs);
    } catch {
      // Ignore transient network errors
    }
  }, [appearance.quickPicksMode, playbackSettings.hideExplicit, playbackSettings.hideVideo]);

  const loadAccountPlaylists = useCallback(async () => {
    if (!isSignedIn) {
      setAccountPlaylists([]);
      return;
    }
    try {
      const playlists = await InnerTube.libraryPlaylists();
      setAccountPlaylists(playlists);
    } catch {
      // Gracefully keep empty on network error
    }
  }, [isSignedIn]);

  const loadRemoteFeed = useCallback(async (params?: string | null) => {
    setLoadingFeed(true);
    try {
      const page = await InnerTube.home(params ?? undefined);
      if (!params && page.chips.length > 0) {
        setChips(page.chips);
      }
      setRemoteShelves(page.shelves);
      setContinuation(page.continuation ?? null);
    } catch {
      // Gracefully keep existing shelves on error
    } finally {
      setLoadingFeed(false);
    }
  }, []);

  const handleLoadMore = useCallback(async () => {
    if (!continuation || loadingMore || loadingFeed) return;
    setLoadingMore(true);
    try {
      const page = await InnerTube.home(undefined, continuation);
      setRemoteShelves((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const next = page.shelves.filter((s) => !seen.has(s.id));
        return next.length > 0 ? [...prev, ...next] : prev;
      });
      setContinuation(page.continuation ?? null);
    } catch {
      // Ignore transient pagination errors
    } finally {
      setLoadingMore(false);
    }
  }, [continuation, loadingFeed, loadingMore]);

  useEffect(() => {
    void loadLocalSections();
  }, [loadLocalSections]);

  useEffect(() => {
    void loadRemoteFeed(null);
  }, [loadRemoteFeed]);

  useEffect(() => {
    void loadAccountPlaylists();
  }, [loadAccountPlaylists]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    haptics.light();
    resetRevealSeenKeys();
    await Promise.all([
      loadLocalSections(),
      loadRemoteFeed(selectedChipParams),
      loadAccountPlaylists(),
    ]);
    setRefreshing(false);
  }, [haptics, loadAccountPlaylists, loadLocalSections, loadRemoteFeed, selectedChipParams]);

  const handleChipPress = useCallback(
    (chip: HomeChip) => {
      haptics.segmentTick();
      const nextParams = selectedChipParams === chip.params ? null : chip.params;
      setSelectedChipParams(nextParams);
      void loadRemoteFeed(nextParams);
    },
    [haptics, selectedChipParams, loadRemoteFeed]
  );

  const handleOpenShelfItem = useCallback(
    (item: HomeShelfItem, contextTracks?: Track[]) => {
      if (item.kind === 'track') {
        if (contextTracks && contextTracks.length > 1) {
          const idx = contextTracks.findIndex((t) => t.id === item.data.id);
          void playQueueList(contextTracks, Math.max(0, idx));
        } else {
          void playTrack(item.data);
        }
        return;
      }
      if (item.kind === 'album') {
        router.push({
          pathname: '/album/[id]',
          params: { id: item.data.browseId ?? item.data.id, source: item.data.source },
        });
        return;
      }
      if (item.kind === 'artist') {
        router.push({
          pathname: '/artist/[id]',
          params: { id: item.data.id, source: item.data.source ?? 'youtube' },
        });
        return;
      }
      if (item.kind === 'playlist') {
        router.push({
          pathname: '/playlist/[id]',
          params: { id: item.data.browseId ?? item.data.id, source: item.data.source },
        });
      }
    },
    [playQueueList, playTrack]
  );

  const handleSpeedDialLongPress = useCallback(
    async (item: HomeShelfItem) => {
      haptics.longPress();
      const pinType = item.kind === 'track' ? 'song' : item.kind;
      await toggleSpeedDialPin({ id: item.data.id, type: pinType });
      const nextPins = await getSpeedDialPins();
      const nextDial = await loadSpeedDial(nextPins, songDao);
      setSpeedDialItems(nextDial);
    },
    [haptics]
  );

  const handleSpeedDialRandom = useCallback(() => {
    const songs = speedDialItems
      .filter((i): i is { kind: 'track'; data: Track } => i.kind === 'track')
      .map((i) => i.data);
    if (songs.length === 0) return;
    haptics.medium();
    const randomIdx = Math.floor(Math.random() * songs.length);
    void playQueueList(songs, randomIdx, 'Speed Dial');
  }, [haptics, playQueueList, speedDialItems]);

  const handleToggleLike = useCallback(
    async (track: Track) => {
      haptics.light();
      const liked = await songDao.toggleLike(track);
      setQuickPicks((prev) => prev.map((t) => (t.id === track.id ? { ...t, liked } : t)));
      setForgottenFavorites((prev) =>
        prev.map((t) => (t.id === track.id ? { ...t, liked } : t))
      );
    },
    [haptics]
  );

  // Build rich YumaPlayer HeroCarouselModel.kt style hero cards
  const heroSource = useMemo(() => {
    const entries: Array<{ hero: HeroCarouselItem; raw: HomeShelfItem }> = [];
    const seen = new Set<string>();

    const push = (raw: HomeShelfItem, eyebrow: string, subtitle?: string | null) => {
      const id = raw.data.id;
      if (seen.has(id)) return;
      seen.add(id);

      if (raw.kind === 'track') {
        entries.push({
          hero: {
            id: `hero_${id}`,
            eyebrow,
            title: raw.data.title,
            subtitle: subtitle ?? raw.data.artist,
            imageUrl: raw.data.thumbnailUrl,
            isPlayingThis: isPlaying && currentTrack?.id === raw.data.id,
          },
          raw,
        });
      } else if (raw.kind === 'album') {
        entries.push({
          hero: {
            id: `hero_${id}`,
            eyebrow,
            title: raw.data.title,
            subtitle: subtitle ?? raw.data.artist,
            imageUrl: raw.data.thumbnailUrl,
            isViewAction: true,
          },
          raw,
        });
      } else if (raw.kind === 'playlist') {
        entries.push({
          hero: {
            id: `hero_${id}`,
            eyebrow,
            title: raw.data.name,
            subtitle: subtitle ?? raw.data.author ?? eyebrow,
            imageUrl: raw.data.thumbnailUrl,
            isViewAction: true,
          },
          raw,
        });
      }
    };

    if (isSignedIn) {
      if (keepListening[0]) push(keepListening[0], 'Continue');
      if (quickPicks[0]) push({ kind: 'track', data: quickPicks[0] }, 'Discover');
      if (keepListening[1]) push(keepListening[1], 'On repeat');
      if (forgottenFavorites[0]) {
        push({ kind: 'track', data: forgottenFavorites[0] }, 'Back in rotation');
      }
      if (accountPlaylists[0]) {
        push({ kind: 'playlist', data: accountPlaylists[0] }, 'From your playlists');
      }
    }

    if (entries.length < 5) {
      const heroShelf =
        remoteShelves.find((s) => s.layout === 'hero' && s.items.length > 0) ??
        remoteShelves.find((s) => s.items.length >= 3);
      if (heroShelf) {
        for (const item of heroShelf.items.slice(0, 6)) {
          if (entries.length >= 7) break;
          push(item, heroShelf.title);
        }
      } else {
        for (const track of quickPicks.slice(0, 5)) {
          if (entries.length >= 7) break;
          push({ kind: 'track', data: track }, 'Quick Pick');
        }
      }
    }

    return entries;
  }, [accountPlaylists, currentTrack?.id, forgottenFavorites, isPlaying, isSignedIn, keepListening, quickPicks, remoteShelves]);

  const handleHeroAction = useCallback(
    (heroItem: HeroCarouselItem) => {
      const found = heroSource.find((entry) => entry.hero.id === heroItem.id);
      if (found) handleOpenShelfItem(found.raw);
    },
    [heroSource, handleOpenShelfItem]
  );

  const handleHeroLongPress = useCallback(
    (heroItem: HeroCarouselItem) => {
      const found = heroSource.find((entry) => entry.hero.id === heroItem.id);
      if (found && found.raw.kind === 'track') {
        openTrackActions(found.raw.data);
      }
    },
    [heroSource, openTrackActions]
  );

  // Extract a Community / Featured playlist shelf for YumaPlayer's fanned 3-cover collage carousel
  const communityShelf = useMemo(() => {
    return remoteShelves.find((shelf) => {
      const playlists = shelf.items.filter((i) => i.kind === 'playlist');
      return playlists.length >= 2 && /community|featured|curated|mix|mood|for you/i.test(shelf.title);
    });
  }, [remoteShelves]);

  const communityCards = useMemo<CommunityPlaylistCardItem[]>(() => {
    if (!communityShelf) return [];
    const playlists = communityShelf.items
      .filter((i): i is { kind: 'playlist'; data: Playlist } => i.kind === 'playlist')
      .slice(0, 8);
    const fallbackThumbs = communityShelf.items
      .map((i) => (i.kind === 'track' || i.kind === 'album' || i.kind === 'playlist' ? i.data.thumbnailUrl : null))
      .filter((u): u is string => Boolean(u));

    return playlists.map((p, idx) => ({
      id: p.data.browseId ?? p.data.id,
      title: p.data.name,
      subtitle: p.data.author ?? communityShelf.title,
      thumbnails: [
        p.data.thumbnailUrl,
        fallbackThumbs[(idx + 1) % Math.max(1, fallbackThumbs.length)] ?? p.data.thumbnailUrl,
        fallbackThumbs[(idx + 2) % Math.max(1, fallbackThumbs.length)] ?? p.data.thumbnailUrl,
      ],
    }));
  }, [communityShelf]);

  const filteredRemoteShelves = useMemo(() => {
    if (!communityShelf) return remoteShelves;
    return remoteShelves.filter((s) => s.id !== communityShelf.id);
  }, [communityShelf, remoteShelves]);

  // Deduplicated Quick Picks + columns of up to 4 rows (matching YumaPlayer QuickPicksListContent.kt)
  const distinctQuickPicks = useMemo(() => {
    const seen = new Set<string>();
    return quickPicks.filter((t) => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  }, [quickPicks]);

  const quickPicksColumns = useMemo(() => {
    if (distinctQuickPicks.length === 0) return [];
    const cols: Track[][] = [];
    for (let i = 0; i < distinctQuickPicks.length; i += 4) {
      cols.push(distinctQuickPicks.slice(i, i + 4));
    }
    return cols;
  }, [distinctQuickPicks]);

  const quickPicksColumnWidth = useMemo(() => {
    const candidate = width * 0.475 >= 320 ? width * 0.475 : width * 0.9;
    return Math.round(Math.min(440, Math.max(276, candidate)));
  }, [width]);

  // Chunk Forgotten Favorites into columns of up to 4 rows (matching HomeListenSections.kt)
  const forgottenColumns = useMemo(() => {
    if (forgottenFavorites.length === 0) return [];
    const rowsPerCol = Math.min(4, forgottenFavorites.length);
    const cols: Track[][] = [];
    for (let i = 0; i < forgottenFavorites.length; i += rowsPerCol) {
      cols.push(forgottenFavorites.slice(i, i + rowsPerCol));
    }
    return cols;
  }, [forgottenFavorites]);

  const renderShelfItem = useCallback(
    (item: HomeShelfItem, shelfTracks: Track[], showPlayOverlay = false) => {
      if (item.kind === 'track') {
        return (
          <MediaCard
            title={item.data.title}
            subtitle={item.data.artist}
            imageUrl={item.data.thumbnailUrl}
            kind="track"
            size={cardWidth}
            showPlayOverlay={showPlayOverlay}
            badgeText={item.data.source === 'flac' ? 'FLAC' : undefined}
            onPress={() => handleOpenShelfItem(item, shelfTracks)}
            onLongPress={() => openTrackActions(item.data)}
          />
        );
      }
      if (item.kind === 'album') {
        return (
          <MediaCard
            title={item.data.title}
            subtitle={item.data.year ? `${item.data.artist} • ${item.data.year}` : item.data.artist}
            imageUrl={item.data.thumbnailUrl}
            kind="album"
            size={cardWidth}
            showPlayOverlay={showPlayOverlay}
            onPress={() => handleOpenShelfItem(item)}
          />
        );
      }
      if (item.kind === 'artist') {
        return (
          <MediaCard
            title={item.data.name}
            subtitle="Artist"
            imageUrl={item.data.thumbnailUrl}
            kind="artist"
            shape="round"
            size={artistSize}
            onPress={() => handleOpenShelfItem(item)}
          />
        );
      }
      return (
        <MediaCard
          title={item.data.name}
          subtitle={item.data.author ?? 'Playlist'}
          imageUrl={item.data.thumbnailUrl}
          kind="playlist"
          size={cardWidth}
          showPlayOverlay={showPlayOverlay}
          onPress={() => handleOpenShelfItem(item)}
        />
      );
    },
    [artistSize, cardWidth, handleOpenShelfItem, openTrackActions]
  );

  const handlePlayShelfAll = useCallback(
    (tracks: Track[], title: string) => {
      void playQueueList(tracks, 0, title);
    },
    [playQueueList]
  );

  const keepListeningTracks = useMemo(
    () =>
      keepListening
        .filter((i): i is { kind: 'track'; data: Track } => i.kind === 'track')
        .map((i) => i.data),
    [keepListening]
  );

  const quickPicksCardWidth = useMemo(
    () => Math.min(380, Math.max(256, width - 48)),
    [width]
  );

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
      if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 420) {
        void handleLoadMore();
      }
    },
    [handleLoadMore]
  );

  const quickPicksCardKeyExtractor = useCallback(
    (t: Track, idx: number) => `qp_card_${t.id}_${idx}`,
    []
  );

  const getQuickPicksCardLayout = useCallback(
    (_data: ArrayLike<Track> | null | undefined, index: number) => ({
      length: quickPicksCardWidth + 12,
      offset: (quickPicksCardWidth + 12) * index,
      index,
    }),
    [quickPicksCardWidth]
  );

  const renderQuickPicksCardItem = useCallback(
    ({ item: track, index }: ListRenderItemInfo<Track>) => (
      <YumaPressable
        onPress={() => void playQueueList(distinctQuickPicks, index, 'Quick Picks')}
        onLongPress={() => openTrackActions(track)}
        pressedScale={0.96}
        style={[
          styles.quickPicksBigCard,
          {
            width: quickPicksCardWidth,
            borderColor: hexToRgba(palette.outlineVariant, 0.55),
            backgroundColor: palette.surfaceContainerHigh,
          },
        ]}
      >
        {track.thumbnailUrl ? (
          <Image
            source={{ uri: track.thumbnailUrl }}
            recyclingKey={track.id}
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
        ) : null}
        <LinearGradient
          colors={['transparent', 'rgba(0,0,0,0.12)', 'rgba(0,0,0,0.86)']}
          locations={[0, 0.48, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.quickPicksBigCopy}>
          <Text numberOfLines={2} style={styles.quickPicksBigTitle}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.quickPicksBigArtist}>
            {track.artist}
          </Text>
        </View>
      </YumaPressable>
    ),
    [distinctQuickPicks, openTrackActions, palette.outlineVariant, palette.surfaceContainerHigh, playQueueList, quickPicksCardWidth]
  );

  const quickPicksColKeyExtractor = useCallback((_: Track[], idx: number) => `qp_col_${idx}`, []);

  const getQuickPicksColLayout = useCallback(
    (_data: ArrayLike<Track[]> | null | undefined, index: number) => ({
      length: quickPicksColumnWidth + 8,
      offset: (quickPicksColumnWidth + 8) * index,
      index,
    }),
    [quickPicksColumnWidth]
  );

  const renderQuickPicksColItem = useCallback(
    ({ item: colTracks, index: colIdx }: ListRenderItemInfo<Track[]>) => (
      <View style={[styles.quickPicksCol, { width: quickPicksColumnWidth }]}>
        {colTracks.map((track, rowIdx) => {
          const globalIdx = colIdx * 4 + rowIdx;
          return (
            <SongRow
              key={`${track.id}_${globalIdx}`}
              track={track}
              isActive={currentTrack?.id === track.id}
              isPlaying={currentTrack?.id === track.id && isPlaying}
              showDuration={false}
              showLikeButton={false}
              onPress={() => void playQueueList(distinctQuickPicks, globalIdx, 'Quick Picks')}
              onLikePress={handleToggleLike}
              onMenuPress={openTrackActions}
            />
          );
        })}
      </View>
    ),
    [currentTrack?.id, distinctQuickPicks, handleToggleLike, isPlaying, openTrackActions, playQueueList, quickPicksColumnWidth]
  );

  const renderKeepListeningItem = useCallback(
    ({ item }: ListRenderItemInfo<HomeShelfItem>) =>
      renderShelfItem(item, keepListeningTracks) as React.ReactElement,
    [keepListeningTracks, renderShelfItem]
  );

  const accountPlaylistKeyExtractor = useCallback(
    (p: Playlist, idx: number) => `acct_pl_${p.id}_${idx}`,
    []
  );

  const renderAccountPlaylistItem = useCallback(
    ({ item }: ListRenderItemInfo<Playlist>) => (
      <MediaCard
        title={item.name}
        subtitle={item.author ?? 'Playlist'}
        imageUrl={item.thumbnailUrl}
        kind="playlist"
        size={cardWidth}
        onPress={() =>
          router.push({
            pathname: '/playlist/[id]',
            params: { id: item.browseId ?? item.id, source: item.source },
          })
        }
      />
    ),
    [cardWidth]
  );

  const forgottenColKeyExtractor = useCallback((_: Track[], idx: number) => `ff_col_${idx}`, []);

  const getForgottenColLayout = useCallback(
    (_data: ArrayLike<Track[]> | null | undefined, index: number) => ({
      length: forgottenColumnWidth + 12,
      offset: (forgottenColumnWidth + 12) * index,
      index,
    }),
    [forgottenColumnWidth]
  );

  const renderForgottenColItem = useCallback(
    ({ item: colTracks, index: colIdx }: ListRenderItemInfo<Track[]>) => (
      <View style={[styles.forgottenCol, { width: forgottenColumnWidth }]}>
        {colTracks.map((track, rowIdx) => {
          const globalIdx = colIdx * Math.min(4, forgottenFavorites.length) + rowIdx;
          return (
            <SongRow
              key={track.id}
              track={track}
              isActive={currentTrack?.id === track.id}
              isPlaying={currentTrack?.id === track.id && isPlaying}
              showDuration={false}
              onPress={() =>
                void playQueueList(forgottenFavorites, globalIdx, 'Forgotten Favorites')
              }
              onMenuPress={openTrackActions}
            />
          );
        })}
      </View>
    ),
    [currentTrack?.id, forgottenColumnWidth, forgottenFavorites, isPlaying, openTrackActions, playQueueList]
  );

  const greetingText = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const isFilterActive = selectedChipParams !== null;
  const hasEdgeHero = !isFilterActive && heroSource.length > 0;
  const heroItems = useMemo(() => heroSource.map((e) => e.hero), [heroSource]);
  const topBarTextColor = hasEdgeHero ? '#FFFFFF' : palette.onSurface;
  const topBarIconBg = hasEdgeHero ? 'rgba(0,0,0,0.34)' : palette.glassBackground;
  const topBarIconBorder = hasEdgeHero ? 'rgba(255,255,255,0.22)' : palette.glassBorder;

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={onHomeScroll}
        scrollEventThrottle={16}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: hasEdgeHero ? 0 : insets.top + Spacing.sm,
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
        {/* Full-bleed Hero OR Top Bar above content */}
        {hasEdgeHero ? (
          <View style={styles.heroEdgeWrapper}>
            <HeroCarousel
              items={heroItems}
              scrollY={scrollY}
              onItemPress={handleHeroAction}
              onPlayPress={handleHeroAction}
              onItemLongPress={handleHeroLongPress}
            />
            {/* Minimal YumaPlayer Top Bar (video 00:03–00:10): ♪ Shorty ↔ Good morning + Avatar */}
            <View
              style={[
                styles.topBarOverlay,
                tabletContainerStyle,
                tabletPadStyle,
                { paddingTop: insets.top + Spacing.xs + 4 },
              ]}
            >
              <View style={styles.brandMorphBox}>
                <Animated.View style={[styles.brandInline, brandOpacityStyle]}>
                  <Image
                    source={SHORTY_BRAND_ICON}
                    style={styles.brandIcon}
                    contentFit="contain"
                  />
                  <Text style={[styles.brandWordmark, { color: topBarTextColor }]}>Shorty</Text>
                </Animated.View>
                <Animated.View style={[styles.brandInlineAbsolute, greetingOpacityStyle]}>
                  <Text numberOfLines={1} style={[styles.brandTitle, { color: topBarTextColor }]}>
                    {activeAccount
                      ? `${greetingText}, ${activeAccount.name.split(' ')[0]}`
                      : greetingText}
                  </Text>
                </Animated.View>
              </View>

              <YumaPressable
                onPress={() => {
                  haptics.light();
                  setAccountMenuVisible(true);
                }}
                style={styles.avatarTouch}
                accessibilityRole="button"
                accessibilityLabel={activeAccount ? 'Open account menu' : 'Sign in or open menu'}
              >
                <View
                  style={[
                    styles.avatarCircle,
                    {
                      backgroundColor: activeAccount
                        ? hexToRgba(palette.primary, 0.28)
                        : topBarIconBg,
                      borderColor: activeAccount
                        ? hexToRgba(palette.primary, 0.72)
                        : topBarIconBorder,
                    },
                  ]}
                >
                  {activeAccount?.avatarUrl ? (
                    <Image
                      source={{ uri: activeAccount.avatarUrl }}
                      cachePolicy="memory-disk"
                      style={styles.avatarImg}
                      contentFit="cover"
                    />
                  ) : activeAccount?.name ? (
                    <Text style={[styles.avatarInitial, { color: topBarTextColor }]}>
                      {activeAccount.name.charAt(0).toUpperCase()}
                    </Text>
                  ) : (
                    <UserRound size={18} color={topBarTextColor} />
                  )}
                </View>
              </YumaPressable>
            </View>

            {/* Seamless feather dissolve into animated Home background */}
            <LinearGradient
              pointerEvents="none"
              colors={[
                palette.background,
                hexToRgba(palette.background, 0.78),
                hexToRgba(palette.background, 0.36),
                hexToRgba(palette.background, 0.08),
                'transparent',
              ]}
              locations={[0, 0.28, 0.58, 0.82, 1]}
              style={styles.heroBottomFeather}
            />
          </View>
        ) : (
          <View style={[styles.topBar, tabletContainerStyle, tabletPadStyle]}>
            <View style={styles.brandInline}>
              <Image
                source={SHORTY_BRAND_ICON}
                style={styles.brandIcon}
                contentFit="contain"
              />
              <Text style={[styles.brandWordmark, { color: topBarTextColor }]}>Shorty</Text>
            </View>

            <YumaPressable
              onPress={() => {
                haptics.light();
                setAccountMenuVisible(true);
              }}
              style={styles.avatarTouch}
              accessibilityRole="button"
              accessibilityLabel={activeAccount ? 'Open account menu' : 'Sign in or open menu'}
            >
              <View
                style={[
                  styles.avatarCircle,
                  {
                    backgroundColor: palette.surfaceContainerHigh,
                    borderColor: activeAccount
                      ? hexToRgba(palette.primary, 0.55)
                      : hexToRgba(palette.outlineVariant, 0.45),
                  },
                ]}
              >
                {activeAccount?.avatarUrl ? (
                  <Image
                    source={{ uri: activeAccount.avatarUrl }}
                    cachePolicy="memory-disk"
                    style={styles.avatarImg}
                    contentFit="cover"
                  />
                ) : activeAccount?.name ? (
                  <Text style={[styles.avatarInitial, { color: palette.onSurface }]}>
                    {activeAccount.name.charAt(0).toUpperCase()}
                  </Text>
                ) : (
                  <UserRound
                    size={18}
                    color={activeAccount ? palette.primary : palette.onSurface}
                  />
                )}
              </View>
            </YumaPressable>
          </View>
        )}

        {/* Loading shimmer when hero has not loaded yet */}
        {loadingFeed && !isFilterActive && heroSource.length === 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <ShimmerHeroCard />
          </View>
        ) : null}

        {/* Category / Mood Filter Chips (respects showHomeCategoryChips toggle) */}
        {appearance.showHomeCategoryChips && chips.length > 0 ? (
          <View style={[styles.chipsOuterWrap, tabletContainerStyle, tabletPadStyle]}>
            <View
              style={[
                styles.chipsGlassBar,
                {
                  backgroundColor: palette.glassBackground,
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsRow}
              >
                {chips.map((chip) => {
                  const selected = selectedChipParams === chip.params;
                  return (
                    <YumaPressable
                      key={`${chip.title}_${chip.params}`}
                      onPress={() => handleChipPress(chip)}
                      pressedScale={0.94}
                      style={[
                        styles.yumaChipPill,
                        {
                          backgroundColor: selected
                            ? palette.primary
                            : hexToRgba(palette.glassBorder, 0.14),
                        },
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      {selected ? (
                        <Check size={14} color={palette.onPrimary} strokeWidth={2.8} />
                      ) : null}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.yumaChipText,
                          {
                            color: selected ? palette.onPrimary : palette.onSurface,
                            fontFamily: selected ? FontFamily.bold : FontFamily.medium,
                          },
                        ]}
                      >
                        {chip.title}
                      </Text>
                    </YumaPressable>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        ) : null}

        {/* Logged-out Guest Sign-In Banner (ONLY shown when NOT signed in) */}
        {!isSignedIn && !isFilterActive ? (
          <View style={[styles.sectionPadded, tabletContainerStyle, tabletPadStyle]}>
            <YumaGlassCard borderRadius={22} style={styles.signInBanner}>
              <LinearGradient
                colors={[
                  hexToRgba(palette.primary, 0.16),
                  hexToRgba(palette.surfaceContainerHigh, 0.4),
                ]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.signInLeft}>
                <View
                  style={[
                    styles.signInIcon,
                    { backgroundColor: hexToRgba(palette.primary, 0.18) },
                  ]}
                >
                  <LogIn size={18} color={palette.primary} />
                </View>
                <View style={styles.signInCopy}>
                  <Text style={[styles.signInTitle, { color: palette.onSurface }]}>
                    Sign in to YouTube Music
                  </Text>
                  <Text style={[styles.signInSub, { color: palette.onSurfaceVariant }]}>
                    Sync playlists, liked songs & personalized picks
                  </Text>
                </View>
              </View>
              <YumaPressable
                onPress={() => router.push('/login')}
                pressedScale={0.94}
                style={[styles.signInBtn, { backgroundColor: palette.primary }]}
                accessibilityRole="button"
                accessibilityLabel="Sign in"
              >
                <Text style={[styles.signInBtnText, { color: palette.onPrimary }]}>
                  Sign in
                </Text>
              </YumaPressable>
            </YumaGlassCard>
          </View>
        ) : null}

        {/* Compact Recap Story Entry Card */}
        {!isFilterActive ? (
          <View style={tabletContainerStyle}>
            <RecapHomeEntryCard />
          </View>
        ) : null}

        {/* Speed Dial (YumaPlayer SpeedDialSection.kt surface card + 3x3 paged grid) */}
        {!isFilterActive && speedDialItems.length > 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <YumaSectionHeader
              title="Speed dial"
              label="Pinned favorites"
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              horizontalPadding={tabletHPad}
            />
            <View style={[styles.sectionPadded, tabletPadStyle]}>
              <SpeedDialGrid
                items={speedDialItems}
                onItemPress={(item) => handleOpenShelfItem(item)}
                onItemLongPress={handleSpeedDialLongPress}
                onRandomPress={handleSpeedDialRandom}
              />
            </View>
          </View>
        ) : null}

        {/* Quick Picks (CARD mode — YumaPlayer QuickPicksCardContent.kt centered card pager) */}
        {!isFilterActive &&
        appearance.quickPicksMode !== 'dont_show' &&
        appearance.quickPicksDisplayMode === 'card' &&
        distinctQuickPicks.length > 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <View style={[styles.quickPicksHeader, tabletPadStyle]}>
              <Text
                numberOfLines={1}
                style={[styles.quickPicksTitle, { color: palette.onSurface }]}
              >
                {appearance.quickPicksMode === 'last_listen'
                  ? 'Based on last listen'
                  : 'Quick picks'}
              </Text>
              <YumaPressable
                onPress={() => void playQueueList(distinctQuickPicks, 0, 'Quick Picks')}
                pressedScale={0.95}
                style={[
                  styles.playAllPill,
                  {
                    backgroundColor: palette.surfaceContainerHigh,
                    borderColor: hexToRgba(palette.outlineVariant, 0.45),
                  },
                ]}
              >
                <Play size={15} color={palette.onSurface} fill={palette.onSurface} />
                <Text style={[styles.playAllPillText, { color: palette.onSurface }]}>
                  Play all
                </Text>
              </YumaPressable>
            </View>
            <FlatList
              horizontal
              data={distinctQuickPicks}
              keyExtractor={quickPicksCardKeyExtractor}
              getItemLayout={getQuickPicksCardLayout}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={3}
              maxToRenderPerBatch={3}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              snapToInterval={quickPicksCardWidth + 12}
              decelerationRate="fast"
              contentContainerStyle={[styles.quickPicksCardScroll, tabletPadStyle]}
              renderItem={renderQuickPicksCardItem}
            />
          </View>
        ) : null}

        {/* Quick Picks (LIST mode only — Carousel mode uses the full-bleed Hero above just like the video) */}
        {!isFilterActive &&
        appearance.quickPicksMode !== 'dont_show' &&
        appearance.quickPicksDisplayMode === 'list' ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <View style={[styles.quickPicksHeader, tabletPadStyle]}>
              <Text
                numberOfLines={1}
                style={[styles.quickPicksTitle, { color: palette.onSurface }]}
              >
                {appearance.quickPicksMode === 'last_listen'
                  ? 'Based on last listen'
                  : 'Quick picks'}
              </Text>
              {distinctQuickPicks.length > 0 ? (
                <YumaPressable
                  onPress={() => void playQueueList(distinctQuickPicks, 0, 'Quick Picks')}
                  pressedScale={0.95}
                  style={[
                    styles.playAllPill,
                    {
                      backgroundColor: palette.surfaceContainerHigh,
                      borderColor: hexToRgba(palette.outlineVariant, 0.45),
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Play all quick picks"
                >
                  <Play
                    size={15}
                    color={palette.onSurface}
                    fill={palette.onSurface}
                  />
                  <Text
                    style={[styles.playAllPillText, { color: palette.onSurface }]}
                  >
                    Play all
                  </Text>
                </YumaPressable>
              ) : null}
            </View>

            {loadingLocal ? (
              <View style={[styles.sectionPadded, tabletPadStyle]}>
                <ShimmerSongRows count={4} />
              </View>
            ) : quickPicksColumns.length > 0 ? (
              <FlatList
                horizontal
                data={quickPicksColumns}
                keyExtractor={quickPicksColKeyExtractor}
                getItemLayout={getQuickPicksColLayout}
                showsHorizontalScrollIndicator={false}
                initialNumToRender={2}
                maxToRenderPerBatch={2}
                windowSize={3}
                removeClippedSubviews={Platform.OS === 'android'}
                snapToInterval={quickPicksColumnWidth + 8}
                decelerationRate="fast"
                contentContainerStyle={[styles.quickPicksScroll, tabletPadStyle]}
                renderItem={renderQuickPicksColItem}
              />
            ) : (
              <View style={[styles.sectionPadded, tabletPadStyle]}>
                <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                  <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                    Start playing to tune Quick Picks
                  </Text>
                  <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                    Explore trending tracks or search YouTube Music, JioSaavn, and FLAC sources.
                  </Text>
                  <View style={styles.emptyActions}>
                    <YumaChip
                      label="Explore Charts"
                      selected
                      onPress={() => router.push('/explore')}
                    />
                    <YumaChip
                      label="Search Music"
                      selected={false}
                      onPress={() => router.push('/(tabs)/search')}
                    />
                  </View>
                </YumaGlassCard>
              </View>
            )}
          </View>
        ) : null}

        {/* Keep Listening (14d songs/albums/artists) */}
        {!isFilterActive && keepListening.length > 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <YumaSectionHeader
              title="Keep listening"
              label="Last 14 days"
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              horizontalPadding={tabletHPad}
            />
            <FlatList
              horizontal
              data={keepListening}
              keyExtractor={getShelfItemKey}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={renderKeepListeningItem}
            />
          </View>
        ) : null}

        {/* Community / Featured Playlists (Fanned 3-cover collage carousel) */}
        {!isFilterActive && communityShelf && communityCards.length > 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <YumaSectionHeader
              title={communityShelf.title}
              label="Featured playlists"
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              horizontalPadding={tabletHPad}
            />
            <CommunityPlaylistCarousel
              items={communityCards}
              onOpen={(card) =>
                router.push({
                  pathname: '/playlist/[id]',
                  params: { id: card.id, source: 'youtube' },
                })
              }
              onPlay={(card) =>
                router.push({
                  pathname: '/playlist/[id]',
                  params: { id: card.id, source: 'youtube' },
                })
              }
            />
          </View>
        ) : null}

        {/* Account Playlists (YumaPlayer HomeAccountSections.kt - ONLY when signed in) */}
        {!isFilterActive && isSignedIn && accountPlaylists.length > 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <YumaSectionHeader
              title={activeAccount?.name || 'Account'}
              label="Your YouTube playlists"
              thumbnailUrl={activeAccount?.avatarUrl}
              isRoundThumbnail
              fallbackIcon={<UserRound size={18} color={palette.primary} />}
              onPress={() => router.push('/(tabs)/library')}
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              horizontalPadding={tabletHPad}
            />
            <FlatList
              horizontal
              data={accountPlaylists}
              keyExtractor={accountPlaylistKeyExtractor}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={renderAccountPlaylistItem}
            />
          </View>
        ) : null}

        {/* Forgotten Favorites (Horizontal snapping track grid, up to 4 rows per column) */}
        {!isFilterActive && forgottenColumns.length > 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <YumaSectionHeader
              title="Forgotten favorites"
              label="Revisit tracks you loved"
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              horizontalPadding={tabletHPad}
            />
            <FlatList
              horizontal
              data={forgottenColumns}
              keyExtractor={forgottenColKeyExtractor}
              getItemLayout={getForgottenColLayout}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={2}
              maxToRenderPerBatch={2}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              snapToInterval={forgottenColumnWidth + 12}
              decelerationRate="fast"
              contentContainerStyle={[styles.forgottenScroll, tabletPadStyle]}
              renderItem={renderForgottenColItem}
            />
          </View>
        ) : null}

        {/* Similar To / Because You Listen To (YumaPlayer SimilarRecommendationsTitle) */}
        {!isFilterActive &&
          similarRecs.map((rec) => (
            <SimilarRecShelfSection
              key={`sim_${rec.seedType}_${rec.seedId}`}
              rec={rec}
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              renderShelfItem={renderShelfItem}
              horizontalPadding={tabletHPad}
              containerStyle={tabletContainerStyle}
            />
          ))}

        {/* YouTube Music Home Feed Shelves */}
        {loadingFeed && filteredRemoteShelves.length === 0 ? (
          <View style={[styles.section, tabletContainerStyle]}>
            <YumaSectionHeader
              title="Discover"
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              horizontalPadding={tabletHPad}
            />
            <ShimmerMediaCarousel count={4} size={cardWidth} />
          </View>
        ) : (
          filteredRemoteShelves.map((shelf, shelfIdx) => (
            <RemoteHomeShelfSection
              key={shelf.id}
              shelf={shelf}
              shelfIdx={shelfIdx}
              textColor={palette.onSurface}
              mutedColor={palette.onSurfaceVariant}
              accentColor={palette.primary}
              surfaceBg={palette.surfaceContainerHigh}
              onPlayAll={handlePlayShelfAll}
              renderShelfItem={renderShelfItem}
              horizontalPadding={tabletHPad}
              containerStyle={tabletContainerStyle}
            />
          ))
        )}

        {/* Pagination Loading More Footer (HomeScreenLowerSections.kt) */}
        {loadingMore ? (
          <View style={styles.loadingMore}>
            <YumaArcLoader size="sm" color={palette.primary} />
          </View>
        ) : null}
      </Animated.ScrollView>

      {/* YumaPlayer TopBar Account Dropdown Menu */}
      <HomeAccountMenuModal
        visible={accountMenuVisible}
        account={activeAccount}
        onClose={() => setAccountMenuVisible(false)}
        onNavigateProfile={() => router.push('/login')}
        onNavigateLibrary={() => router.push('/(tabs)/library')}
        onNavigateExplore={() => router.push('/explore')}
        onNavigateRecap={() => router.push('/recap')}
        onNavigateSettings={() => router.push('/settings')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    gap: HOME_SECTION_SPACING,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
  },
  heroEdgeWrapper: {
    width: '100%',
    position: 'relative',
    overflow: 'visible',
  },
  heroBottomFeather: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -96,
    height: 96,
  },
  topBarOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
  },
  brandInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandIcon: {
    width: 30,
    height: 30,
  },
  brandInlineAbsolute: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandMorphBox: {
    flex: 1,
    justifyContent: 'center',
    minHeight: 36,
    marginRight: 12,
  },
  avatarInitial: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  brandBlock: {
    flex: 1,
  },
  brandTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 30,
    lineHeight: 35,
    letterSpacing: -0.7,
  },
  brandWordmark: {
    fontFamily: FontFamily.doto,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: 0.4,
  },
  greeting: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    lineHeight: 17,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
  },
  iconAction: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarTouch: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  chipsOuterWrap: {
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
  },
  chipsGlassBar: {
    borderRadius: 24,
    borderWidth: 0.5,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  chipsRow: {
    gap: 8,
    alignItems: 'center',
  },
  yumaChipPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: Radius.pill,
  },
  yumaChipText: {
    fontSize: 13.5,
    lineHeight: 17,
  },
  section: {
    gap: 6,
  },
  sectionPadded: {
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
  },
  yumaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 54,
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
    paddingVertical: 6,
  },
  yumaHeaderThumb: {
    width: 38,
    height: 38,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  yumaHeaderThumbImg: {
    width: '100%',
    height: '100%',
  },
  yumaHeaderText: {
    flex: 1,
    justifyContent: 'center',
  },
  yumaHeaderLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 0.2,
  },
  yumaHeaderTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 20,
    lineHeight: 25,
    letterSpacing: -0.3,
  },
  yumaHeaderAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  yumaHeaderActionText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
    lineHeight: 17,
  },
  carouselContent: {
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
    gap: SHELF_SPACING,
  },
  rowsCard: {
    padding: Spacing.xs + 2,
  },
  emptyCard: {
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
  },
  emptySub: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  emptyActions: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  signInBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
    overflow: 'hidden',
  },
  signInLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  signInIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signInCopy: {
    flex: 1,
    gap: 1,
  },
  signInTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
    lineHeight: 18,
  },
  signInSub: {
    fontFamily: FontFamily.regular,
    fontSize: 11.5,
    lineHeight: 15,
  },
  signInBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.pill,
  },
  signInBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: 12.5,
    lineHeight: 16,
  },
  quickPicksHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
    paddingVertical: 8,
    gap: 12,
  },
  quickPicksTitle: {
    flex: 1,
    fontFamily: FontFamily.bold,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.35,
  },
  playAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  playAllPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
    lineHeight: 17,
  },
  quickPicksScroll: {
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
    gap: 8,
  },
  quickPicksCol: {
    gap: 2,
  },
  quickPicksCardScroll: {
    paddingHorizontal: 24,
    gap: 12,
  },
  quickPicksBigCard: {
    height: 300,
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  quickPicksBigCopy: {
    padding: 20,
    gap: 2,
  },
  quickPicksBigTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 21,
    lineHeight: 26,
    color: '#FFFFFF',
  },
  quickPicksBigArtist: {
    fontFamily: FontFamily.medium,
    fontSize: 15,
    color: 'rgba(255,255,255,0.8)',
  },
  forgottenScroll: {
    paddingHorizontal: SHELF_HORIZONTAL_PADDING,
    gap: 12,
  },
  forgottenCol: {
    gap: 2,
  },
  loadingMore: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
  },
});
