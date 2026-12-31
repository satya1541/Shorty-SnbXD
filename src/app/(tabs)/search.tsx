import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowUpLeft,
  Clock,
  Globe,
  MoreVertical,
  Music2,
  Search as SearchIcon,
  Trash2,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  MOOD_CARD_HEIGHT,
  MediaCard,
  MoodGenreCard,
  ShimmerBox,
  ShimmerSongRows,
  SongRow,
} from '@/components/cards';
import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaChip,
  YumaGlassCard,
  YumaPressable,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';
import { songDao, type SearchHistoryRow } from '@/db';
import {
  InnerTube,
  JioSaavn,
  batchFetchVotes,
  computeRydDemotionPenalty,
  defaultFlacRegistry,
  type InnerTubeMoodGenreItem,
} from '@/services/api';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Album, ArtistRef, MusicSource, Playlist, Track } from '@/types/music';

const BOTTOM_CLEARANCE = 168;

const SHORTY_BRAND_ICON = require('../../../assets/images/home-header-icon.png');

type SearchTypeFilter = 'all' | 'songs' | 'videos' | 'albums' | 'artists' | 'playlists';

const ENGINE_OPTIONS: Array<{ id: MusicSource; label: string }> = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'jiosaavn', label: 'JioSaavn' },
  { id: 'flac', label: 'FLAC' },
  { id: 'local', label: 'Local' },
];

const TYPE_OPTIONS: Array<{ id: SearchTypeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'songs', label: 'Songs' },
  { id: 'videos', label: 'Videos' },
  { id: 'albums', label: 'Albums' },
  { id: 'artists', label: 'Artists' },
  { id: 'playlists', label: 'Playlists' },
];

const FALLBACK_MOODS: InnerTubeMoodGenreItem[] = [
  { title: 'Pop', stripeColor: '#A855C7', browseId: '', params: '' },
  { title: '1980s', stripeColor: '#58A55C', browseId: '', params: '' },
  { title: 'Classical', stripeColor: '#6B7280', browseId: '', params: '' },
  { title: 'Gaming', stripeColor: '#7C3AED', browseId: '', params: '' },
  { title: 'Hindustani classical', stripeColor: '#C056B3', browseId: '', params: '' },
  { title: 'Indian pop', stripeColor: '#63A355', browseId: '', params: '' },
  { title: 'Indian indie', stripeColor: '#5F9F5F', browseId: '', params: '' },
  { title: 'Commute', stripeColor: '#B5891D', browseId: '', params: '' },
  { title: 'Sleep', stripeColor: '#6B4FC7', browseId: '', params: '' },
  { title: 'Workout', stripeColor: '#D4732A', browseId: '', params: '' },
  { title: 'Romance', stripeColor: '#C84B5B', browseId: '', params: '' },
  { title: 'Dance & electronic', stripeColor: '#2C8FA3', browseId: '', params: '' },
  { title: 'R&B & soul', stripeColor: '#5B4FB8', browseId: '', params: '' },
  { title: 'Desi hip-hop', stripeColor: '#8E6F2D', browseId: '', params: '' },
  { title: 'Chill', stripeColor: '#4C8E82', browseId: '', params: '' },
];

function fmtDur(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

interface SearchResultsState {
  songs: Track[];
  videos: Track[];
  albums: Album[];
  artists: ArtistRef[];
  playlists: Playlist[];
}

const EMPTY_RESULTS: SearchResultsState = {
  songs: [],
  videos: [],
  albums: [],
  artists: [],
  playlists: [],
};

const MoodExploreSection = React.memo(function MoodExploreSection({
  loadingMoods,
  moodItems,
  textColor,
  onMoodPress,
  isTablet,
  moodCardWidth,
}: {
  loadingMoods: boolean;
  moodItems: InnerTubeMoodGenreItem[];
  textColor: string;
  onMoodPress: (mood: InnerTubeMoodGenreItem) => void;
  isTablet?: boolean;
  moodCardWidth?: number;
}) {
  const list = moodItems.length > 0 ? moodItems : FALLBACK_MOODS;
  const itemWrapStyle =
    isTablet && moodCardWidth ? { width: moodCardWidth } : undefined;
  return (
    <>
      <Text style={[styles.exploreHeading, { color: textColor }]}>
        Mood & Genres
      </Text>
      <View style={[styles.moodStack, isTablet ? styles.moodGridTablet : undefined]}>
        {loadingMoods && moodItems.length === 0
          ? Array.from({ length: 8 }).map((_, idx) => (
              <View key={`mood_shim_${idx}`} style={itemWrapStyle}>
                <ShimmerBox
                  width="100%"
                  height={MOOD_CARD_HEIGHT}
                  borderRadius={24}
                />
              </View>
            ))
          : list.map((mood, idx) => (
              <View
                key={`${mood.title}_${mood.browseId}_${idx}`}
                style={itemWrapStyle}
              >
                <MoodGenreCard
                  title={mood.title}
                  stripeColor={
                    mood.stripeColor ??
                    FALLBACK_MOODS[idx % FALLBACK_MOODS.length].stripeColor
                  }
                  browseId={mood.browseId || undefined}
                  params={mood.params || undefined}
                  onPress={() => onMoodPress(mood)}
                />
              </View>
            ))}
      </View>
    </>
  );
});

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const { palette, appearance, haptics } = useTheme();
  const { isTablet, isLargeTablet, contentMaxWidth, horizontalPadding, width } = useTabletLayout();
  const tabletContainerStyle = isTablet
    ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const tabletPadStyle = isTablet ? { paddingHorizontal: horizontalPadding } : undefined;
  const moodCols = isLargeTablet ? 3 : 2;
  const moodCardWidth = isTablet
    ? Math.floor(
        (Math.min(width, contentMaxWidth ?? width) -
          horizontalPadding * 2 -
          12 * (moodCols - 1)) /
          moodCols
      )
    : undefined;
  const tabletCardSize = isTablet ? (isLargeTablet ? 184 : 168) : undefined;
  const tabletArtistSize = isTablet ? (isLargeTablet ? 156 : 140) : undefined;
  const {
    currentTrack,
    isPlaying,
    audioLab,
    playTrack,
    openTrackActions,
  } = useAudio();

  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [engine, setEngine] = useState<MusicSource>('youtube');
  const [typeFilter, setTypeFilter] = useState<SearchTypeFilter>('all');
  const [browseTab, setBrowseTab] = useState<'explore' | 'suggestions'>('explore');
  const [suggestionTracks, setSuggestionTracks] = useState<Track[]>([]);
  const [suggestionArtists, setSuggestionArtists] = useState<ArtistRef[]>([]);
  const [suggestionAlbums, setSuggestionAlbums] = useState<Album[]>([]);
  const [moodItems, setMoodItems] = useState<InnerTubeMoodGenreItem[]>([]);
  const [loadingMoods, setLoadingMoods] = useState(true);

  const [history, setHistory] = useState<SearchHistoryRow[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [results, setResults] = useState<SearchResultsState>(EMPTY_RESULTS);
  const [rydPenalties, setRydPenalties] = useState<Record<string, number>>({});
  const [flacReadyIds, setFlacReadyIds] = useState<Record<string, boolean>>({});
  const [isSearching, setIsSearching] = useState(false);

  const searchSeqRef = useRef(0);
  const suggestSeqRef = useRef(0);
  const suggestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const items = await songDao.getSearchHistory(20);
      setHistory(items);
    } catch {
      // Ignore if DB not ready
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      songDao.allSongs(),
      songDao.mostPlayedArtists(0, 14),
      songDao.mostPlayedAlbums(0, 14),
    ])
      .then(([rows, arts, albs]) => {
        if (!mounted) return;
        setSuggestionTracks(rows.slice(0, 10));
        setSuggestionArtists(arts);
        setSuggestionAlbums(albs);
      })
      .catch(() => {});

    // Load live YouTube Music Mood & Genres (with real stripeColors & browseIds)
    InnerTube.explore()
      .then((page) => {
        if (!mounted) return;
        const flat: InnerTubeMoodGenreItem[] = [];
        const seen = new Set<string>();
        for (const group of page.moodsAndGenres ?? []) {
          for (const item of group.items ?? []) {
            if (!item.title || seen.has(item.title.toLowerCase())) continue;
            seen.add(item.title.toLowerCase());
            flat.push(item);
          }
        }
        setMoodItems(flat.length > 0 ? flat : FALLBACK_MOODS);
      })
      .catch(() => {
        if (mounted) setMoodItems(FALLBACK_MOODS);
      })
      .finally(() => {
        if (mounted) setLoadingMoods(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Live autocomplete while typing (with sequence guard so stale responses never reappear after submit)
  useEffect(() => {
    if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
    const seq = ++suggestSeqRef.current;
    const trimmed = query.trim();
    if (!trimmed || engine === 'local' || trimmed === submittedQuery) {
      setSuggestions([]);
      return;
    }

    suggestTimerRef.current = setTimeout(async () => {
      try {
        let rawList: string[];
        if (engine === 'jiosaavn') {
          const auto = await JioSaavn.autocomplete(trimmed);
          rawList = [
            ...auto.songs.slice(0, 5).map((s) => s.title),
            ...auto.artists.slice(0, 3).map((a) => a.name),
          ];
        } else {
          rawList = await InnerTube.getSearchSuggestions(trimmed);
        }
        if (seq !== suggestSeqRef.current) return;
        const seen = new Set<string>();
        const deduped: string[] = [];
        for (const item of rawList) {
          const cleaned = item.trim();
          const key = cleaned.toLowerCase();
          if (!cleaned || seen.has(key)) continue;
          seen.add(key);
          deduped.push(cleaned);
          if (deduped.length >= 8) break;
        }
        setSuggestions(deduped);
      } catch {
        if (seq === suggestSeqRef.current) {
          setSuggestions([]);
        }
      }
    }, 240);

    return () => {
      suggestSeqRef.current += 1;
      if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
    };
  }, [query, engine, submittedQuery]);

  const executeSearch = useCallback(
    async (rawQuery: string, targetEngine: MusicSource, targetFilter: SearchTypeFilter) => {
      // Immediately cancel any pending or in-flight autocomplete request
      suggestSeqRef.current += 1;
      if (suggestTimerRef.current) {
        clearTimeout(suggestTimerRef.current);
        suggestTimerRef.current = null;
      }

      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setSuggestions([]);
        setResults(EMPTY_RESULTS);
        setSubmittedQuery('');
        return;
      }

      const seq = ++searchSeqRef.current;
      setSubmittedQuery(trimmed);
      setSuggestions([]);
      setIsSearching(true);
      setRydPenalties({});
      setFlacReadyIds({});

      void songDao.addSearchQuery(trimmed).then(() => loadHistory());

      try {
        if (targetEngine === 'local') {
          const localTracks = await songDao.localSongs();
          const lower = trimmed.toLowerCase();
          const matched = localTracks.filter(
            (t) =>
              t.title.toLowerCase().includes(lower) ||
              t.artist.toLowerCase().includes(lower) ||
              (t.albumName ?? '').toLowerCase().includes(lower)
          );
          if (seq === searchSeqRef.current) {
            setResults({ ...EMPTY_RESULTS, songs: matched });
          }
          return;
        }

        const searchStartAt = Date.now();
        if (targetEngine === 'jiosaavn') {
          const [songs, albums, artists, playlists] = await Promise.all([
            targetFilter === 'all' || targetFilter === 'songs'
              ? JioSaavn.searchSongs(trimmed, 25)
              : Promise.resolve([]),
            targetFilter === 'all' || targetFilter === 'albums'
              ? JioSaavn.searchAlbums(trimmed, 12)
              : Promise.resolve([]),
            targetFilter === 'all' || targetFilter === 'artists'
              ? JioSaavn.searchArtists(trimmed, 12)
              : Promise.resolve([]),
            targetFilter === 'all' || targetFilter === 'playlists'
              ? JioSaavn.searchPlaylists(trimmed, 12)
              : Promise.resolve([]),
          ]);
          logPlaybackDebug(
            'SEARCH',
            `jiosaavn "${trimmed}" -> ${songs.length}s ${albums.length}a (${Date.now() - searchStartAt}ms)`,
            `filter=${targetFilter}`,
            { elapsedMs: Date.now() - searchStartAt, songs: songs.length }
          );
          if (seq === searchSeqRef.current) {
            setResults({ songs, videos: [], albums, artists, playlists });
          }
          return;
        }

        if (targetEngine === 'flac') {
          // Search catalog via InnerTube + JioSaavn and tag tracks as FLAC candidates
          const [ytRes, saavnSongs] = await Promise.all([
            InnerTube.search(trimmed, 'songs'),
            JioSaavn.searchSongs(trimmed, 12),
          ]);
          const seen = new Set<string>();
          const combined: Track[] = [];
          for (const t of [...ytRes.songs, ...saavnSongs]) {
            const key = `${t.title.toLowerCase()}_${t.artist.toLowerCase().split(',')[0]}`;
            if (seen.has(key)) continue;
            seen.add(key);
            combined.push({ ...t, source: 'flac' });
          }
          if (seq === searchSeqRef.current) {
            setResults({ ...EMPTY_RESULTS, songs: combined.slice(0, 25) });
            // Probe top 3 candidates gently against configured FLAC registry
            void Promise.all(
              combined.slice(0, 3).map(async (track) => {
                const hit = await defaultFlacRegistry.resolve(track, {
                  monochromeUrl: audioLab.monochromeUrl,
                  timeoutMs: 7_000,
                });
                if (hit?.url && seq === searchSeqRef.current) {
                  setFlacReadyIds((prev) => ({ ...prev, [track.id]: true }));
                }
              })
            );
          }
          return;
        }

        // Default: YouTube InnerTube
        const filterParam =
          targetFilter === 'all' ? undefined : targetFilter;
        const yt = await InnerTube.search(trimmed, filterParam);
        if (seq !== searchSeqRef.current) return;

        // RYD quality check on YouTube songs & videos
        const checkIds = [...yt.songs, ...yt.videos]
          .slice(0, 12)
          .map((t) => t.youtubeId ?? t.id);

        setResults({
          songs: yt.songs,
          videos: yt.videos,
          albums: yt.albums,
          artists: yt.artists,
          playlists: yt.playlists,
        });
        logPlaybackDebug(
          'SEARCH',
          `youtube "${trimmed}" -> ${yt.songs.length}s ${yt.videos.length}v ${yt.albums.length}a (${Date.now() - searchStartAt}ms)`,
          `filter=${targetFilter}`,
          { elapsedMs: Date.now() - searchStartAt, songs: yt.songs.length, videos: yt.videos.length }
        );

        if (checkIds.length > 0) {
          void batchFetchVotes(checkIds, { maxItems: 12 }).then((votesMap) => {
            if (seq !== searchSeqRef.current) return;
            const penalties: Record<string, number> = {};
            votesMap.forEach((votes, id) => {
              const p = computeRydDemotionPenalty(votes);
              if (p > 0) penalties[id] = p;
            });
            setRydPenalties(penalties);
          });
        }
      } catch (err) {
        logPlaybackDebug(
          'ERROR',
          `search failed "${trimmed}" (${targetEngine})`,
          err instanceof Error ? err.message : String(err)
        );
        if (seq === searchSeqRef.current) {
          setResults(EMPTY_RESULTS);
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    },
    [audioLab, loadHistory]
  );

  const handleEngineChange = useCallback(
    (nextEngine: MusicSource) => {
      haptics.segmentTick();
      setEngine(nextEngine);
      if (submittedQuery) {
        void executeSearch(submittedQuery, nextEngine, typeFilter);
      }
    },
    [haptics, submittedQuery, typeFilter, executeSearch]
  );

  const handleTypeChange = useCallback(
    (nextType: SearchTypeFilter) => {
      haptics.segmentTick();
      setTypeFilter(nextType);
      if (submittedQuery) {
        void executeSearch(submittedQuery, engine, nextType);
      }
    },
    [haptics, submittedQuery, engine, executeSearch]
  );

  const handleClear = useCallback(() => {
    lastRouteQueryRef.current = '';
    setQuery('');
    setSubmittedQuery('');
    setSuggestions([]);
    setResults(EMPTY_RESULTS);
  }, []);

  const handleRemoveHistory = useCallback(
    async (text: string) => {
      haptics.light();
      await songDao.removeSearchQuery(text);
      void loadHistory();
    },
    [haptics, loadHistory]
  );

  const handleClearHistory = useCallback(async () => {
    haptics.medium();
    await songDao.clearSearchHistory();
    setHistory([]);
  }, [haptics]);

  const handlePlaySingleTrack = useCallback(
    (track: Track) => {
      void playTrack(track);
    },
    [playTrack]
  );

  const handleMoodPress = useCallback(
    (mood: InnerTubeMoodGenreItem) => {
      haptics.click();
      const q = `${mood.title} music`;
      setQuery(q);
      setSuggestions([]);
      void executeSearch(q, engine, 'all');
    },
    [engine, executeSearch, haptics]
  );

  // Consume incoming `?q=` route param (e.g. from Explore Moods & Genres tiles).
  const { q: routeQuery } = useLocalSearchParams<{ q?: string }>();
  const lastRouteQueryRef = useRef<string>('');
  useEffect(() => {
    const incoming = typeof routeQuery === 'string' ? routeQuery.trim() : '';
    if (!incoming || incoming === lastRouteQueryRef.current) return;
    lastRouteQueryRef.current = incoming;
    const q = `${incoming} music`;
    setQuery(q);
    setSuggestions([]);
    void executeSearch(q, engine, 'all');
  }, [engine, executeSearch, routeQuery]);

  const sugArtistKeyExtractor = useCallback((item: ArtistRef) => `sug_ar_${item.id}`, []);
  const renderSugArtistItem = useCallback(
    ({ item }: ListRenderItemInfo<ArtistRef>) => (
      <MediaCard
        title={item.name}
        subtitle="Artist"
        imageUrl={item.thumbnailUrl}
        kind="artist"
        shape="round"
        size={tabletArtistSize ?? 124}
        onPress={() =>
          router.push({
            pathname: '/artist/[id]',
            params: { id: item.id, source: item.source ?? 'youtube' },
          })
        }
      />
    ),
    [tabletArtistSize]
  );

  const sugAlbumKeyExtractor = useCallback((item: Album) => `sug_al_${item.id}`, []);
  const renderSugAlbumItem = useCallback(
    ({ item }: ListRenderItemInfo<Album>) => (
      <MediaCard
        title={item.title}
        subtitle={item.artist}
        imageUrl={item.thumbnailUrl}
        kind="album"
        size={tabletCardSize ?? 146}
        showPlayOverlay
        onPress={() =>
          router.push({
            pathname: '/album/[id]',
            params: { id: item.browseId ?? item.id, source: item.source },
          })
        }
      />
    ),
    [tabletCardSize]
  );

  const resArtistKeyExtractor = useCallback((item: ArtistRef) => `ar_${item.id}`, []);
  const renderResArtistItem = useCallback(
    ({ item }: ListRenderItemInfo<ArtistRef>) => (
      <MediaCard
        title={item.name}
        subtitle="Artist"
        imageUrl={item.thumbnailUrl}
        kind="artist"
        shape="round"
        size={tabletArtistSize}
        onPress={() =>
          router.push({
            pathname: '/artist/[id]',
            params: { id: item.id, source: item.source ?? engine },
          })
        }
      />
    ),
    [engine, tabletArtistSize]
  );

  const resAlbumKeyExtractor = useCallback((item: Album) => `al_${item.id}`, []);
  const renderResAlbumItem = useCallback(
    ({ item }: ListRenderItemInfo<Album>) => (
      <MediaCard
        title={item.title}
        subtitle={item.year ? `${item.artist} • ${item.year}` : item.artist}
        imageUrl={item.thumbnailUrl}
        kind="album"
        size={tabletCardSize}
        onPress={() =>
          router.push({
            pathname: '/album/[id]',
            params: { id: item.browseId ?? item.id, source: item.source },
          })
        }
      />
    ),
    [tabletCardSize]
  );

  const resPlaylistKeyExtractor = useCallback((item: Playlist) => `pl_${item.id}`, []);
  const renderResPlaylistItem = useCallback(
    ({ item }: ListRenderItemInfo<Playlist>) => (
      <MediaCard
        title={item.name}
        subtitle={item.author ?? 'Playlist'}
        imageUrl={item.thumbnailUrl}
        kind="playlist"
        size={tabletCardSize}
        onPress={() =>
          router.push({
            pathname: '/playlist/[id]',
            params: { id: item.browseId ?? item.id, source: item.source },
          })
        }
      />
    ),
    [tabletCardSize]
  );

  // Demote flagged low-quality YouTube tracks smoothly
  const sortedSongs = useMemo(() => {
    if (Object.keys(rydPenalties).length === 0) return results.songs;
    return results.songs
      .slice()
      .sort((a, b) => (rydPenalties[a.id] ?? 0) - (rydPenalties[b.id] ?? 0));
  }, [results.songs, rydPenalties]);

  const sortedVideos = useMemo(() => {
    if (Object.keys(rydPenalties).length === 0) return results.videos;
    return results.videos
      .slice()
      .sort((a, b) => (rydPenalties[a.id] ?? 0) - (rydPenalties[b.id] ?? 0));
  }, [results.videos, rydPenalties]);

  const hasResults =
    sortedSongs.length > 0 ||
    sortedVideos.length > 0 ||
    results.albums.length > 0 ||
    results.artists.length > 0 ||
    results.playlists.length > 0;

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      <View
        style={[
          styles.stickyHeader,
          tabletContainerStyle,
          tabletPadStyle,
          { paddingTop: insets.top + Spacing.sm },
        ]}
      >
        {/* Minimal YumaPlayer Brand Top Bar (video 00:46) */}
        <View style={styles.brandRow}>
          <View style={styles.brandLeft}>
            <Image
              source={SHORTY_BRAND_ICON}
              style={styles.brandIcon}
              contentFit="contain"
            />
            <Text style={[styles.brandText, { color: palette.onSurface }]}>Shorty</Text>
          </View>
          <Text style={[styles.engineTag, { color: palette.primary }]}>
            {ENGINE_OPTIONS.find((e) => e.id === engine)?.label ?? 'YouTube'}
          </Text>
        </View>

        {/* Rounded Search Bar with Globe Engine Switcher (video 00:46) */}
        <YumaGlassCard borderRadius={Radius.pill} style={styles.searchBar}>
          <SearchIcon size={18} color={palette.onSurfaceVariant} />
          <TextInput
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              if (!text.trim()) {
                setSubmittedQuery('');
                setResults(EMPTY_RESULTS);
              }
            }}
            onSubmitEditing={() => void executeSearch(query, engine, typeFilter)}
            placeholder={`Search ${engine === 'jiosaavn' ? 'JioSaavn' : engine === 'flac' ? 'Lossless FLAC' : engine === 'local' ? 'Local Files' : 'YouTube Music'}`}
            placeholderTextColor={palette.onSurfaceVariant}
            returnKeyType="search"
            autoCorrect={false}
            style={[styles.input, { color: palette.onSurface }]}
          />
          {query.length > 0 ? (
            <YumaPressable
              onPress={handleClear}
              hitSlop={8}
              style={styles.barIconBtn}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <X size={18} color={palette.onSurfaceVariant} />
            </YumaPressable>
          ) : (
            <YumaPressable
              onPress={() => {
                const idx = ENGINE_OPTIONS.findIndex((o) => o.id === engine);
                handleEngineChange(ENGINE_OPTIONS[(idx + 1) % ENGINE_OPTIONS.length].id);
              }}
              hitSlop={6}
              style={[
                styles.globeBtn,
                { backgroundColor: hexToRgba(palette.onSurface, 0.08) },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Switch search engine"
            >
              <Globe size={17} color={palette.onSurface} />
            </YumaPressable>
          )}
        </YumaGlassCard>

        {/* Explore | Suggestions Segmented Tabs when not showing results (video 00:46, 01:25) */}
        {!submittedQuery && suggestions.length === 0 ? (
          <View style={styles.browseTabsRow}>
            {(['explore', 'suggestions'] as const).map((tab) => {
              const active = browseTab === tab;
              return (
                <YumaPressable
                  key={tab}
                  onPress={() => {
                    haptics.segmentTick();
                    setBrowseTab(tab);
                  }}
                  style={styles.browseTabBtn}
                >
                  <Text
                    style={[
                      styles.browseTabLabel,
                      {
                        color: active ? palette.onSurface : palette.onSurfaceVariant,
                        fontFamily: active ? FontFamily.bold : FontFamily.medium,
                      },
                    ]}
                  >
                    {tab === 'explore' ? 'Explore' : 'Suggestions'}
                  </Text>
                  <View
                    style={[
                      styles.browseTabUnderline,
                      {
                        backgroundColor: active ? palette.primary : 'transparent',
                      },
                    ]}
                  />
                </YumaPressable>
              );
            })}
          </View>
        ) : null}

        {/* Type Filter Chips when viewing search results */}
        {submittedQuery && engine !== 'local' && engine !== 'flac' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {TYPE_OPTIONS.map((opt) => (
              <YumaChip
                key={opt.id}
                label={opt.label}
                selected={typeFilter === opt.id}
                onPress={() => handleTypeChange(opt.id)}
              />
            ))}
          </ScrollView>
        ) : null}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.body,
          tabletContainerStyle,
          { paddingBottom: insets.bottom + BOTTOM_CLEARANCE },
        ]}
      >
        {/* Live Autocomplete (OnlineSearchSuggestions.kt parity: 40×40 icon box + fill arrow) */}
        {suggestions.length > 0 && query.trim() !== submittedQuery ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <Text style={[styles.suggestHeader, { color: palette.onSurfaceVariant }]}>
              Suggestions
            </Text>
            <View style={styles.suggestStack}>
              {suggestions.map((item, idx) => {
                const isFirst = idx === 0;
                const isLast = idx === suggestions.length - 1;
                return (
                  <YumaPressable
                    key={item}
                    onPress={() => {
                      setQuery(item);
                      void executeSearch(item, engine, typeFilter);
                    }}
                    style={[
                      styles.onlineSuggestRow,
                      {
                        backgroundColor: palette.surfaceContainer,
                        borderTopLeftRadius: isFirst ? 20 : 6,
                        borderTopRightRadius: isFirst ? 20 : 6,
                        borderBottomLeftRadius: isLast ? 20 : 6,
                        borderBottomRightRadius: isLast ? 20 : 6,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.suggestIconBox,
                        { backgroundColor: palette.surfaceContainerHighest },
                      ]}
                    >
                      <SearchIcon size={18} color={palette.onSurfaceVariant} />
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.suggestText, { color: palette.onSurface }]}
                    >
                      {item}
                    </Text>
                    <YumaPressable
                      onPress={() => setQuery(item)}
                      hitSlop={8}
                      style={styles.barIconBtn}
                      accessibilityLabel={`Fill ${item}`}
                    >
                      <ArrowUpLeft size={17} color={palette.onSurfaceVariant} />
                    </YumaPressable>
                  </YumaPressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Browse Tabs when idle: Explore (REAL YumaPlayer Mood & Genres cards) | Suggestions */}
        {!submittedQuery && suggestions.length === 0 ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            {browseTab === 'explore' ? (
              <MoodExploreSection
                loadingMoods={loadingMoods}
                moodItems={moodItems}
                textColor={palette.onSurface}
                onMoodPress={handleMoodPress}
                isTablet={isTablet}
                moodCardWidth={moodCardWidth}
              />
            ) : (
              <>
                <SectionHeader title="Unique Songs" />
                {suggestionTracks.length > 0 ? (
                  <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                    {suggestionTracks.map((track, idx) => (
                      <YumaPressable
                        key={`sug_${track.id}`}
                        onPress={() => void playTrack(track)}
                        style={styles.rankedRow}
                      >
                        <Text style={[styles.rankNum, { color: palette.onSurfaceVariant }]}>
                          {idx + 1}
                        </Text>
                        <View style={styles.rankedMeta}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.rankedTitle,
                              {
                                color:
                                  currentTrack?.id === track.id
                                    ? palette.primary
                                    : palette.onSurface,
                              },
                            ]}
                          >
                            {track.title}
                          </Text>
                          <View style={styles.rankedSubLine}>
                            <Text
                              numberOfLines={1}
                              style={[styles.rankedArtist, { color: palette.onSurfaceVariant }]}
                            >
                              {track.artist}
                            </Text>
                            {track.durationSec > 0 ? (
                              <Text
                                style={[
                                  styles.rankDurPill,
                                  {
                                    color: palette.onSurfaceVariant,
                                    backgroundColor: hexToRgba(palette.onSurface, 0.08),
                                  },
                                ]}
                              >
                                {fmtDur(track.durationSec)}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        <YumaPressable
                          onPress={() => openTrackActions(track)}
                          hitSlop={8}
                          style={styles.barIconBtn}
                        >
                          <MoreVertical size={17} color={palette.onSurfaceVariant} />
                        </YumaPressable>
                      </YumaPressable>
                    ))}
                  </YumaGlassCard>
                ) : null}

                {suggestionArtists.length > 0 ? (
                  <View style={styles.section}>
                    <SectionHeader title="Unique Artists" />
                    <FlatList
                      horizontal
                      data={suggestionArtists}
                      keyExtractor={sugArtistKeyExtractor}
                      showsHorizontalScrollIndicator={false}
                      initialNumToRender={4}
                      maxToRenderPerBatch={4}
                      windowSize={3}
                      removeClippedSubviews={Platform.OS === 'android'}
                      contentContainerStyle={styles.suggestionCarouselContent}
                      renderItem={renderSugArtistItem}
                    />
                  </View>
                ) : null}

                {suggestionAlbums.length > 0 ? (
                  <View style={styles.section}>
                    <SectionHeader title="Top Albums" />
                    <FlatList
                      horizontal
                      data={suggestionAlbums}
                      keyExtractor={sugAlbumKeyExtractor}
                      showsHorizontalScrollIndicator={false}
                      initialNumToRender={4}
                      maxToRenderPerBatch={4}
                      windowSize={3}
                      removeClippedSubviews={Platform.OS === 'android'}
                      contentContainerStyle={styles.suggestionCarouselContent}
                      renderItem={renderSugAlbumItem}
                    />
                  </View>
                ) : null}

                {history.length > 0 ? (
                  <>
                    <SectionHeader
                      title="Recent Searches"
                      actionLabel="Clear"
                      onActionPress={() => void handleClearHistory()}
                    />
                    <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.listCard}>
                      {history.map((item) => (
                        <View key={item.query} style={styles.historyRow}>
                          <YumaPressable
                            onPress={() => {
                              setQuery(item.query);
                              void executeSearch(item.query, engine, typeFilter);
                            }}
                            style={styles.historyTap}
                          >
                            <Clock size={16} color={palette.onSurfaceVariant} />
                            <Text
                              numberOfLines={1}
                              style={[styles.suggestText, { color: palette.onSurface }]}
                            >
                              {item.query}
                            </Text>
                          </YumaPressable>
                          <YumaPressable
                            onPress={() => void handleRemoveHistory(item.query)}
                            hitSlop={8}
                            style={styles.barIconBtn}
                            accessibilityLabel={`Remove ${item.query}`}
                          >
                            <Trash2 size={15} color={palette.onSurfaceVariant} />
                          </YumaPressable>
                        </View>
                      ))}
                    </YumaGlassCard>
                  </>
                ) : suggestionTracks.length === 0 ? (
                  <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                    <SearchIcon size={22} color={palette.primary} />
                    <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                      Multi-engine discovery
                    </Text>
                    <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                      Search across YouTube Music, JioSaavn 320k, Lossless FLAC relays, or your local library.
                    </Text>
                  </YumaGlassCard>
                ) : null}
              </>
            )}
          </View>
        ) : null}

        {/* Featured Top Result Hero Card (video 01:08–01:11) */}
        {!isSearching && submittedQuery && sortedSongs.length > 0 ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <SectionHeader title="Top Results" />
            <YumaPressable
              onPress={() => void playTrack(sortedSongs[0])}
              pressedScale={0.97}
              style={[
                styles.topResultCard,
                isTablet ? { height: 210 } : undefined,
                {
                  backgroundColor: palette.surfaceContainer,
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              {sortedSongs[0].thumbnailUrl ? (
                <Image
                  source={{
                    uri:
                      upscaleThumbnailUrl(sortedSongs[0].thumbnailUrl, 1200) ??
                      sortedSongs[0].thumbnailUrl,
                  }}
                  recyclingKey={sortedSongs[0].id}
                  cachePolicy="memory-disk"
                  style={styles.topResultImg}
                  contentFit="cover"
                />
              ) : (
                <View
                  style={[
                    styles.topResultImg,
                    styles.topResultFallback,
                    { backgroundColor: palette.surfaceContainerHigh },
                  ]}
                >
                  <Music2 size={44} color={palette.onSurfaceVariant} />
                </View>
              )}
              <LinearGradient
                colors={['transparent', 'rgba(0,0,0,0.45)', 'rgba(0,0,0,0.9)']}
                locations={[0.25, 0.65, 1]}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.topResultOverlay}>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={styles.topResultTitle}>
                    {sortedSongs[0].title}
                  </Text>
                  <Text numberOfLines={1} style={styles.topResultSub}>
                    {sortedSongs[0].artist}
                    {sortedSongs[0].durationSec > 0
                      ? ` • ${fmtDur(sortedSongs[0].durationSec)}`
                      : ''}
                  </Text>
                </View>
                <YumaPressable
                  onPress={() => openTrackActions(sortedSongs[0])}
                  hitSlop={8}
                  style={styles.barIconBtn}
                >
                  <MoreVertical size={19} color="#FFFFFF" />
                </YumaPressable>
              </View>
            </YumaPressable>
          </View>
        ) : null}

        {/* Loading Shimmer */}
        {isSearching ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <ShimmerSongRows count={6} />
          </View>
        ) : null}

        {/* Empty Results */}
        {!isSearching && submittedQuery && !hasResults ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
              <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                No matches found
              </Text>
              <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                Try another keyword or switch search engine above.
              </Text>
            </YumaGlassCard>
          </View>
        ) : null}

        {/* Songs */}
        {!isSearching && sortedSongs.length > 0 ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <SectionHeader
              title={engine === 'flac' ? 'FLAC Candidates' : 'Songs'}
              subtitle={
                engine === 'flac'
                  ? `${Object.keys(flacReadyIds).length} verified lossless`
                  : undefined
              }
            />
            <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
              {sortedSongs.map((track) => (
                <View key={`${track.source}_${track.id}`}>
                  <SongRow
                    track={track}
                    isActive={currentTrack?.id === track.id}
                    isPlaying={currentTrack?.id === track.id && isPlaying}
                    onPress={handlePlaySingleTrack}
                    onMenuPress={openTrackActions}
                  />
                  {rydPenalties[track.id] > 0.2 ? (
                    <Text style={[styles.rydNote, { color: palette.error }]}>
                      Lower community rating (demoted via Return YouTube Dislike)
                    </Text>
                  ) : null}
                </View>
              ))}
            </YumaGlassCard>
          </View>
        ) : null}

        {/* Videos */}
        {!isSearching && sortedVideos.length > 0 ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <SectionHeader title="Videos" />
            <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
              {sortedVideos.map((track) => (
                <SongRow
                  key={`vid_${track.id}`}
                  track={track}
                  isActive={currentTrack?.id === track.id}
                  isPlaying={currentTrack?.id === track.id && isPlaying}
                  onPress={handlePlaySingleTrack}
                  onMenuPress={openTrackActions}
                />
              ))}
            </YumaGlassCard>
          </View>
        ) : null}

        {/* Artists */}
        {!isSearching && results.artists.length > 0 ? (
          <View style={styles.section}>
            <View style={[styles.headerInset, tabletPadStyle]}>
              <SectionHeader title="Artists" />
            </View>
            <FlatList
              horizontal
              data={results.artists}
              keyExtractor={resArtistKeyExtractor}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={renderResArtistItem}
            />
          </View>
        ) : null}

        {/* Albums */}
        {!isSearching && results.albums.length > 0 ? (
          <View style={styles.section}>
            <View style={[styles.headerInset, tabletPadStyle]}>
              <SectionHeader title="Albums" />
            </View>
            <FlatList
              horizontal
              data={results.albums}
              keyExtractor={resAlbumKeyExtractor}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={renderResAlbumItem}
            />
          </View>
        ) : null}

        {/* Playlists */}
        {!isSearching && results.playlists.length > 0 ? (
          <View style={styles.section}>
            <View style={[styles.headerInset, tabletPadStyle]}>
              <SectionHeader title="Playlists" />
            </View>
            <FlatList
              horizontal
              data={results.playlists}
              keyExtractor={resPlaylistKeyExtractor}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={[styles.carouselContent, tabletPadStyle]}
              renderItem={renderResPlaylistItem}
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
  stickyHeader: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
    gap: Spacing.sm + 2,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.xs + 2,
    gap: Spacing.sm,
  },
  input: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: 15,
    paddingVertical: 0,
  },
  barIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipRow: {
    gap: Spacing.sm,
    paddingRight: Spacing.md,
  },
  body: {
    gap: Spacing.lg,
    paddingTop: Spacing.xs,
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
  suggestionCarouselContent: {
    gap: 14,
    paddingRight: 16,
  },
  listCard: {
    padding: Spacing.xs + 2,
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: Spacing.sm + 4,
  },
  suggestText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: 14.5,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: Spacing.sm + 4,
    paddingRight: Spacing.xs,
  },
  historyTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
    paddingVertical: Spacing.sm + 4,
  },
  emptyCard: {
    padding: Spacing.lg,
    gap: Spacing.xs + 2,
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
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  brandLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandIcon: {
    width: 26,
    height: 26,
  },
  brandText: {
    fontFamily: FontFamily.extrabold,
    fontSize: 22,
    letterSpacing: -0.4,
  },
  engineTag: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  globeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  browseTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 0.5,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  browseTabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 8,
    gap: 8,
  },
  browseTabLabel: {
    fontSize: 14,
  },
  browseTabUnderline: {
    height: 2.5,
    width: 48,
    borderRadius: 2,
  },
  exploreHeading: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
    marginBottom: 2,
  },
  suggestHeader: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
    letterSpacing: 0.3,
    paddingHorizontal: 4,
  },
  suggestStack: {
    gap: 3,
  },
  onlineSuggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    paddingLeft: 12,
    paddingRight: 6,
    gap: 12,
  },
  suggestIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moodStack: {
    gap: 12,
  },
  moodGridTablet: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  moodCard: {
    height: 76,
    borderRadius: 18,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 18,
    paddingRight: 10,
  },
  moodCardTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16.5,
    color: '#FFFFFF',
    flex: 1,
  },
  moodArtStub: {
    width: 58,
    height: 58,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 12,
  },
  rankNum: {
    width: 24,
    textAlign: 'center',
    fontFamily: FontFamily.bold,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  rankedMeta: {
    flex: 1,
    gap: 2,
  },
  rankedTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  rankedSubLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rankedArtist: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    flexShrink: 1,
  },
  rankDurPill: {
    fontFamily: FontFamily.medium,
    fontSize: 10.5,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
    fontVariant: ['tabular-nums'],
  },
  topResultCard: {
    height: 158,
    borderRadius: 22,
    borderWidth: 0.5,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'flex-end',
  },
  topResultImg: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  topResultFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  topResultOverlay: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: 14,
    gap: 8,
  },
  topResultTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 19,
    color: '#FFFFFF',
  },
  topResultSub: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    color: 'rgba(255,255,255,0.82)',
    marginTop: 2,
  },
  rydNote: {
    fontFamily: FontFamily.medium,
    fontSize: 11,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.xs,
  },
});
