import { router } from 'expo-router';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Heart,
  History,
  Import,
  LayoutGrid,
  List,
  ListMusic,
  Play,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MediaCard, SongRow } from '@/components/cards';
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
import { songDao, type HistoryEntry } from '@/db';
import { InnerTube, JioSaavn } from '@/services/api';
import {
  deleteOfflineDownload,
  exportOfflineTrackToSaf,
  groupTracksByFolder,
  listOfflineDownloads,
  pickLocalAudioFiles,
  scanLocalAudioTracks,
  type OfflineDownloadEntry,
} from '@/services/media';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, GlassAlphas, GlassBorderThickness, Radius, Spacing } from '@/theme/tokens';
import type { Album, ArtistRef, Playlist, Track } from '@/types/music';

const BOTTOM_CLEARANCE = 168;

type LibraryTab = 'library' | 'playlists' | 'artists' | 'albums' | 'local' | 'downloads';

const TABS: Array<{ id: LibraryTab; label: string }> = [
  { id: 'library', label: 'Library' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
  { id: 'albums', label: 'Albums' },
  { id: 'local', label: 'Local' },
  { id: 'downloads', label: 'Downloads' },
];

export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const { palette, appearance, haptics } = useTheme();
  const {
    isTablet,
    isLargeTablet,
    contentMaxWidth,
    modalMaxWidth,
    horizontalPadding,
    numColumns,
    width,
  } = useTabletLayout();
  const tabletContainerStyle = isTablet
    ? { maxWidth: contentMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
    : undefined;
  const tabletPadStyle = isTablet ? { paddingHorizontal: horizontalPadding } : undefined;
  const tabletInnerWidth = Math.min(width, contentMaxWidth ?? width) - horizontalPadding * 2;
  const tabletCardSize = isTablet
    ? Math.floor((tabletInnerWidth - Spacing.md * (numColumns - 1)) / numColumns)
    : 162;
  const artistCols = isLargeTablet ? 6 : 5;
  const tabletArtistSize = isTablet
    ? Math.floor((tabletInnerWidth - Spacing.md * (artistCols - 1)) / artistCols)
    : 104;
  const {
    currentTrack,
    isPlaying,
    playTrack,
    playQueueList,
    openTrackActions,
  } = useAudio();

  const [activeTab, setActiveTab] = useState<LibraryTab>('library');
  const [albumViewMode, setAlbumViewMode] = useState<'grid' | 'list'>('grid');
  const [refreshing, setRefreshing] = useState(false);

  // Data state
  const [liked, setLiked] = useState<Track[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [savedSongs, setSavedSongs] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [artists, setArtists] = useState<ArtistRef[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);

  // Local scanner state
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [groupByFolder, setGroupByFolder] = useState(false);
  const [isScanningLocal, setIsScanningLocal] = useState(false);
  const [localMessage, setLocalMessage] = useState<string | null>(null);

  // Offline downloads state
  const [downloads, setDownloads] = useState<OfflineDownloadEntry[]>([]);
  const attemptedArtistAvatarsRef = useRef<Set<string>>(new Set());

  // Create playlist modal
  const [createVisible, setCreateVisible] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const loadAllData = useCallback(async () => {
    try {
      const [
        likedRows,
        histRows,
        allRows,
        playlistRows,
        localRows,
        topArtistRows,
        topAlbumRows,
        offlineRows,
      ] = await Promise.all([
        songDao.likedSongs(),
        songDao.getHistory(30),
        songDao.allSongs(),
        songDao.getPlaylists(),
        songDao.localSongs(),
        songDao.mostPlayedArtists(0, 40),
        songDao.mostPlayedAlbums(0, 40),
        listOfflineDownloads(),
      ]);

      setLiked(likedRows);
      setHistory(histRows);
      setSavedSongs(allRows.filter((s) => s.inLibrary || s.liked).slice(0, 50));
      setPlaylists(playlistRows);
      setLocalTracks(localRows);
      setArtists(topArtistRows);
      setAlbums(topAlbumRows);
      setDownloads(offlineRows);
    } catch {
      // Keep screen responsive
    }
  }, []);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  // Lazily backfill missing artist photos once per artist and persist to SQLite.
  useEffect(() => {
    if (activeTab !== 'artists' || artists.length === 0) return;
    const missing = artists
      .filter((a) => !a.thumbnailUrl && !attemptedArtistAvatarsRef.current.has(a.id))
      .slice(0, 24);
    if (missing.length === 0) return;

    let cancelled = false;
    const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

    void (async () => {
      for (let i = 0; i < missing.length; i += 3) {
        if (cancelled) return;
        const batch = missing.slice(i, i + 3);
        const updates = await Promise.all(
          batch.map(async (artist) => {
            attemptedArtistAvatarsRef.current.add(artist.id);
            const targetKey = normalize(artist.name);
            try {
              let thumb: string | null = null;
              let resolvedSource = artist.source ?? 'youtube';

              if (resolvedSource === 'jiosaavn') {
                const hits = await JioSaavn.searchArtists(artist.name, 3).catch(() => []);
                const exact = hits.find((h) => normalize(h.name) === targetKey) ?? hits[0] ?? null;
                thumb = exact?.thumbnailUrl ?? null;
              }
              if (!thumb) {
                const ytRes = await InnerTube.search(artist.name, 'artists').catch(() => null);
                const hits = ytRes?.artists ?? [];
                const exact = hits.find((h) => normalize(h.name) === targetKey) ?? hits[0] ?? null;
                if (exact?.thumbnailUrl) {
                  thumb = exact.thumbnailUrl;
                  resolvedSource = 'youtube';
                }
              }
              if (!thumb && resolvedSource !== 'jiosaavn') {
                const hits = await JioSaavn.searchArtists(artist.name, 3).catch(() => []);
                const exact = hits.find((h) => normalize(h.name) === targetKey) ?? hits[0] ?? null;
                if (exact?.thumbnailUrl) {
                  thumb = exact.thumbnailUrl;
                  resolvedSource = 'jiosaavn';
                }
              }

              if (!thumb) return null;
              const updated: ArtistRef = {
                ...artist,
                thumbnailUrl: thumb,
                source: resolvedSource,
              };
              await songDao.upsertArtist(updated).catch(() => {});
              return updated;
            } catch {
              return null;
            }
          })
        );

        if (cancelled) return;
        const found = updates.filter((u): u is ArtistRef => u !== null);
        if (found.length > 0) {
          const byId = new Map(found.map((u) => [u.id, u]));
          setArtists((prev) => prev.map((a) => byId.get(a.id) ?? a));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeTab, artists]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    haptics.light();
    await loadAllData();
    setRefreshing(false);
  }, [haptics, loadAllData]);

  const handleCreatePlaylist = useCallback(async () => {
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    haptics.confirm();
    await songDao.createPlaylist({
      name: trimmed,
      isLocal: true,
      source: 'custom',
    });
    setNewPlaylistName('');
    setCreateVisible(false);
    await loadAllData();
  }, [haptics, newPlaylistName, loadAllData]);

  const handleScanLocal = useCallback(async () => {
    setIsScanningLocal(true);
    setLocalMessage(null);
    haptics.light();
    try {
      const scanned = await scanLocalAudioTracks({ minDurationSec: 30 });
      if (scanned.length > 0) {
        await songDao.upsertSongs(scanned);
        setLocalTracks(scanned);
        setLocalMessage(`Scanned ${scanned.length} music tracks (junk clips filtered).`);
      } else {
        const existing = await songDao.localSongs();
        setLocalTracks(existing);
        setLocalMessage('No new audio files found. Try importing via Document Picker.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Permission needed or unavailable.';
      setLocalMessage(msg);
    } finally {
      setIsScanningLocal(false);
    }
  }, [haptics]);

  const handlePickLocalFiles = useCallback(async () => {
    haptics.light();
    try {
      const picked = await pickLocalAudioFiles();
      if (picked.length > 0) {
        await songDao.upsertSongs(picked);
        const allLocal = await songDao.localSongs();
        setLocalTracks(allLocal);
        setLocalMessage(`Imported ${picked.length} local file${picked.length === 1 ? '' : 's'}.`);
      }
    } catch {
      setLocalMessage('Unable to open file picker.');
    }
  }, [haptics]);

  const handleExportDownload = useCallback(
    async (entry: OfflineDownloadEntry) => {
      haptics.light();
      const result = await exportOfflineTrackToSaf(entry.trackId);
      if (result.exported) {
        haptics.confirm();
      } else {
        Alert.alert('Export unavailable', result.reason ?? 'Could not export this file.');
      }
    },
    [haptics]
  );

  const handleDeleteDownload = useCallback(
    async (trackId: string) => {
      haptics.light();
      await deleteOfflineDownload(trackId);
      const next = await listOfflineDownloads();
      setDownloads(next);
    },
    [haptics]
  );

  const localFolders = useMemo(
    () => groupTracksByFolder(localTracks),
    [localTracks]
  );

  const historyTracks = useMemo(
    () => history.map((h) => h.track),
    [history]
  );

  const downloadTracks = useMemo(
    () =>
      downloads.map((d) => ({
        ...d.track,
        isLocal: true,
        localUri: d.localUri,
        source: 'local' as const,
      })),
    [downloads]
  );

  const handleToggleLike = useCallback(
    async (track: Track) => {
      await songDao.toggleLike(track);
      void loadAllData();
    },
    [loadAllData]
  );

  const localTrackKeyExtractor = useCallback((track: Track) => track.id, []);

  const localListBorderBase = palette.isDark ? '#FFFFFF' : '#141416';
  const [localTopAlpha, localBottomAlpha] = GlassAlphas.single;
  const localMidAlpha = (localTopAlpha + localBottomAlpha) * 0.5;

  const renderLocalTrackItem = useCallback(
    ({ item: track, index }: ListRenderItemInfo<Track>) => {
      const isFirst = index === 0;
      const isLast = index === localTracks.length - 1;
      return (
        <View
          style={[
            styles.localVirtualRow,
            {
              backgroundColor: palette.glassBackground,
              borderLeftWidth: GlassBorderThickness,
              borderRightWidth: GlassBorderThickness,
              borderLeftColor: hexToRgba(localListBorderBase, localMidAlpha),
              borderRightColor: hexToRgba(localListBorderBase, localMidAlpha),
              borderTopWidth: isFirst ? GlassBorderThickness : 0,
              borderBottomWidth: isLast ? GlassBorderThickness : 0,
              borderTopColor: hexToRgba(localListBorderBase, localTopAlpha),
              borderBottomColor: hexToRgba(localListBorderBase, localBottomAlpha),
              borderTopLeftRadius: isFirst ? Radius.sheetList : 0,
              borderTopRightRadius: isFirst ? Radius.sheetList : 0,
              borderBottomLeftRadius: isLast ? Radius.sheetList : 0,
              borderBottomRightRadius: isLast ? Radius.sheetList : 0,
              paddingTop: isFirst ? Spacing.xs + 2 : 0,
              paddingBottom: isLast ? Spacing.xs + 2 : 0,
            },
          ]}
        >
          <SongRow
            track={track}
            isActive={currentTrack?.id === track.id}
            isPlaying={currentTrack?.id === track.id && isPlaying}
            onPress={() => void playQueueList(localTracks, index, 'Local Music')}
            onMenuPress={openTrackActions}
          />
        </View>
      );
    },
    [
      currentTrack?.id,
      isPlaying,
      localBottomAlpha,
      localListBorderBase,
      localMidAlpha,
      localTopAlpha,
      localTracks,
      openTrackActions,
      palette.glassBackground,
      playQueueList,
    ]
  );

  const localTabHeader = useMemo(
    () => (
      <View style={styles.localHeaderStack}>
        <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.infoCard}>
          <View style={styles.infoTop}>
            <View style={styles.infoTitleRow}>
              <HardDrive size={19} color={palette.primary} />
              <Text style={[styles.infoTitle, { color: palette.onSurface }]}>
                On-Device Music
              </Text>
            </View>
            <View
              style={[
                styles.filterBadge,
                { backgroundColor: hexToRgba(palette.primary, 0.16) },
              ]}
            >
              <Text style={[styles.filterBadgeText, { color: palette.primary }]}>
                Junk Filter On
              </Text>
            </View>
          </View>
          <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
            Skips WhatsApp voice notes, call recordings, ringtones, notifications, and clips under 30s.
          </Text>

          <View style={styles.actionRow}>
            <YumaPressable
              onPress={() => void handleScanLocal()}
              disabled={isScanningLocal}
              style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
            >
              <RefreshCw size={16} color={palette.onPrimary} />
              <Text style={[styles.primaryBtnText, { color: palette.onPrimary }]}>
                {isScanningLocal ? 'Scanning...' : 'Scan Device'}
              </Text>
            </YumaPressable>

            <YumaPressable
              onPress={() => void handlePickLocalFiles()}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: palette.glassBackground,
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              <FolderOpen size={16} color={palette.onSurface} />
              <Text style={[styles.secondaryBtnText, { color: palette.onSurface }]}>
                Pick Files
              </Text>
            </YumaPressable>
          </View>

          {localMessage ? (
            <Text style={[styles.statusNote, { color: palette.primary }]}>
              {localMessage}
            </Text>
          ) : null}
        </YumaGlassCard>

        {localTracks.length > 0 ? (
          <View style={styles.localToolbar}>
            <Text style={[styles.countLabel, { color: palette.onSurfaceVariant }]}>
              {localTracks.length} local tracks
            </Text>
            <YumaChip
              label="Group by Folder"
              selected={groupByFolder}
              onPress={() => {
                haptics.segmentTick();
                setGroupByFolder((v) => !v);
              }}
            />
          </View>
        ) : null}
      </View>
    ),
    [
      groupByFolder,
      handlePickLocalFiles,
      handleScanLocal,
      haptics,
      isScanningLocal,
      localMessage,
      localTracks.length,
      palette.glassBackground,
      palette.glassBorder,
      palette.onPrimary,
      palette.onSurface,
      palette.onSurfaceVariant,
      palette.primary,
    ]
  );

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} isPlaying={isPlaying} />

      <View
        style={[
          styles.topHeader,
          tabletContainerStyle,
          { paddingTop: insets.top + Spacing.sm },
        ]}
      >
        <Text style={[styles.screenTitle, tabletPadStyle, { color: palette.onSurface }]}>
          Library
        </Text>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.tabsRow, tabletPadStyle]}
        >
          {TABS.map((tab) => (
            <YumaChip
              key={tab.id}
              label={tab.label}
              selected={activeTab === tab.id}
              onPress={() => {
                haptics.segmentTick();
                setActiveTab(tab.id);
              }}
            />
          ))}
        </ScrollView>
      </View>

      {activeTab === 'local' && !groupByFolder ? (
        <FlatList
          data={localTracks}
          keyExtractor={localTrackKeyExtractor}
          renderItem={renderLocalTrackItem}
          ListHeaderComponent={localTabHeader}
          showsVerticalScrollIndicator={false}
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={[
            styles.localVirtualContent,
            tabletContainerStyle,
            tabletPadStyle,
            { paddingBottom: insets.bottom + BOTTOM_CLEARANCE },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={palette.primary}
              colors={[palette.primary]}
            />
          }
        />
      ) : (
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.body,
          tabletContainerStyle,
          { paddingBottom: insets.bottom + BOTTOM_CLEARANCE },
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
        {/* LIBRARY TAB — 2×2 Bento Stat Grid with Watermark Icons (video 01:37–01:40) */}
        {activeTab === 'library' ? (
          <>
            <View style={[styles.sectionPadded, tabletPadStyle]}>
              <View style={styles.bentoGrid}>
                <View style={styles.bentoRow}>
                  <YumaPressable
                    onPress={() => {
                      if (liked.length > 0) void playQueueList(liked, 0, 'Liked Songs');
                    }}
                    pressedScale={0.96}
                    style={[
                      styles.bentoCard,
                      {
                        backgroundColor: palette.surfaceContainer,
                        borderColor: palette.glassBorder,
                      },
                    ]}
                  >
                    <View pointerEvents="none" style={styles.bentoWatermark}>
                      <Heart
                        size={74}
                        color={hexToRgba('#F48FB1', 0.14)}
                        fill={hexToRgba('#F48FB1', 0.14)}
                      />
                    </View>
                    <View style={styles.bentoHeader}>
                      <View
                        style={[
                          styles.bentoIconBadge,
                          { backgroundColor: hexToRgba('#F48FB1', 0.22) },
                        ]}
                      >
                        <Heart size={16} color="#F48FB1" fill="#F48FB1" />
                      </View>
                      <View style={styles.bentoHeaderText}>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Liked songs
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          {liked.length} tracks
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.bentoCount, { color: palette.onSurface }]}>
                      {liked.length}
                    </Text>
                  </YumaPressable>

                  <YumaPressable
                    onPress={() => {
                      haptics.segmentTick();
                      setActiveTab('downloads');
                    }}
                    pressedScale={0.96}
                    style={[
                      styles.bentoCard,
                      {
                        backgroundColor: palette.surfaceContainer,
                        borderColor: palette.glassBorder,
                      },
                    ]}
                  >
                    <View pointerEvents="none" style={styles.bentoWatermark}>
                      <CheckCircle2 size={74} color={hexToRgba(palette.onSurface, 0.08)} />
                    </View>
                    <View style={styles.bentoHeader}>
                      <View
                        style={[
                          styles.bentoIconBadge,
                          { backgroundColor: hexToRgba(palette.onSurface, 0.12) },
                        ]}
                      >
                        <CheckCircle2 size={16} color={palette.onSurface} />
                      </View>
                      <View style={styles.bentoHeaderText}>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Offline
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          Downloaded
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.bentoCount, { color: palette.onSurface }]}>
                      {downloads.length}
                    </Text>
                  </YumaPressable>
                </View>

                <View style={styles.bentoRow}>
                  <YumaPressable
                    onPress={() => {
                      haptics.segmentTick();
                      setActiveTab('local');
                    }}
                    pressedScale={0.96}
                    style={[
                      styles.bentoCard,
                      {
                        backgroundColor: palette.surfaceContainer,
                        borderColor: palette.glassBorder,
                      },
                    ]}
                  >
                    <View pointerEvents="none" style={styles.bentoWatermark}>
                      <FolderOpen size={74} color={hexToRgba(palette.onSurface, 0.08)} />
                    </View>
                    <View style={styles.bentoHeader}>
                      <View
                        style={[
                          styles.bentoIconBadge,
                          { backgroundColor: hexToRgba(palette.onSurface, 0.12) },
                        ]}
                      >
                        <FolderOpen size={15} color={palette.onSurface} />
                      </View>
                      <View style={styles.bentoHeaderText}>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Local Files
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          On device
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.bentoCount, { color: palette.onSurface }]}>
                      {localTracks.length}
                    </Text>
                  </YumaPressable>
                </View>
              </View>
            </View>

            <View style={[styles.sectionPadded, tabletPadStyle]}>
              <SectionHeader
                title="Liked Songs"
                subtitle={`${liked.length} tracks`}
                actionLabel={liked.length > 0 ? 'Play all' : undefined}
                onActionPress={
                  liked.length > 0
                    ? () => void playQueueList(liked, 0, 'Liked Songs')
                    : undefined
                }
              />
              {liked.length > 0 ? (
                <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                  {liked.slice(0, 8).map((track, idx) => (
                    <SongRow
                      key={track.id}
                      track={track}
                      isActive={currentTrack?.id === track.id}
                      isPlaying={currentTrack?.id === track.id && isPlaying}
                      showLikeButton
                      onPress={() => void playQueueList(liked, idx, 'Liked Songs')}
                      onLikePress={handleToggleLike}
                      onMenuPress={openTrackActions}
                    />
                  ))}
                </YumaGlassCard>
              ) : (
                <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                  <Heart size={20} color={palette.primary} />
                  <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                    No liked tracks yet
                  </Text>
                  <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                    Tap the heart on any song to keep it here for quick replay.
                  </Text>
                </YumaGlassCard>
              )}
            </View>

            <View style={[styles.sectionPadded, tabletPadStyle]}>
              <SectionHeader
                title="Listening History"
                subtitle={
                  history.length > 0
                    ? `${Math.min(10, history.length)} recent songs`
                    : undefined
                }
              />
              {history.length > 0 ? (
                <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                  {history.slice(0, 10).map((entry) => (
                    <SongRow
                      key={`h_${entry.eventId}`}
                      track={entry.track}
                      isActive={currentTrack?.id === entry.track.id}
                      isPlaying={currentTrack?.id === entry.track.id && isPlaying}
                      onPress={() => void playTrack(entry.track)}
                      onMenuPress={openTrackActions}
                    />
                  ))}
                </YumaGlassCard>
              ) : (
                <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                  <History size={20} color={palette.onSurfaceVariant} />
                  <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                    Your recently played tracks will appear here automatically.
                  </Text>
                </YumaGlassCard>
              )}
            </View>

            {savedSongs.length > 0 ? (
              <View style={[styles.sectionPadded, tabletPadStyle]}>
                <SectionHeader
                  title="Saved Songs"
                  subtitle={`${savedSongs.length} in library`}
                />
                <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                  {savedSongs.slice(0, 10).map((track, idx) => (
                    <SongRow
                      key={`sv_${track.id}`}
                      track={track}
                      isActive={currentTrack?.id === track.id}
                      isPlaying={currentTrack?.id === track.id && isPlaying}
                      onPress={() => void playQueueList(savedSongs, idx, 'Saved Songs')}
                      onMenuPress={openTrackActions}
                    />
                  ))}
                </YumaGlassCard>
              </View>
            ) : null}
          </>
        ) : null}

        {/* PLAYLISTS TAB */}
        {activeTab === 'playlists' ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <View style={styles.actionRow}>
              <YumaPressable
                onPress={() => setCreateVisible(true)}
                style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
              >
                <Plus size={18} color={palette.onPrimary} />
                <Text style={[styles.primaryBtnText, { color: palette.onPrimary }]}>
                  New Playlist
                </Text>
              </YumaPressable>

              <YumaPressable
                onPress={() => router.push('/settings/storage')}
                style={[
                  styles.secondaryBtn,
                  {
                    backgroundColor: palette.glassBackground,
                    borderColor: palette.glassBorder,
                  },
                ]}
              >
                <Import size={17} color={palette.onSurface} />
                <Text style={[styles.secondaryBtnText, { color: palette.onSurface }]}>
                  Import
                </Text>
              </YumaPressable>
            </View>

            {playlists.length > 0 ? (
              <View style={styles.grid}>
                {playlists.map((pl) => (
                  <MediaCard
                    key={pl.id}
                    title={pl.name}
                    subtitle={`${pl.songCount ?? 0} songs`}
                    imageUrl={pl.thumbnailUrl}
                    kind="playlist"
                    size={tabletCardSize}
                    onPress={() =>
                      router.push({
                        pathname: '/playlist/[id]',
                        params: { id: pl.id, source: pl.source },
                      })
                    }
                  />
                ))}
              </View>
            ) : (
              <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                <ListMusic size={22} color={palette.primary} />
                <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                  Build your first playlist
                </Text>
                <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                  Create custom mixes or import YouTube, JioSaavn, CSV, and M3U playlists in Storage settings.
                </Text>
              </YumaGlassCard>
            )}
          </View>
        ) : null}

        {/* ARTISTS TAB — 2-column Top Artist + Count Summary Card (video 01:41) */}
        {activeTab === 'artists' ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <View style={styles.bentoRow}>
              <YumaGlassCard borderRadius={22} style={styles.summaryHalfCard}>
                <Text style={[styles.summaryEyebrow, { color: palette.onSurfaceVariant }]}>
                  TOP ARTIST
                </Text>
                <Text numberOfLines={1} style={[styles.summaryTitle, { color: palette.onSurface }]}>
                  {artists[0]?.name ?? 'No Artist Yet'}
                </Text>
                <YumaPressable
                  onPress={() => {
                    const topArtist = artists[0];
                    if (!topArtist) return;
                    router.push({
                      pathname: '/artist/[id]',
                      params: {
                        id: topArtist.id,
                        name: topArtist.name,
                        source: topArtist.source ?? 'youtube',
                      },
                    });
                  }}
                  disabled={!artists[0]}
                  style={[styles.summaryPlayPill, { backgroundColor: palette.primary }]}
                >
                  <Play size={12} color={palette.onPrimary} fill={palette.onPrimary} />
                  <Text style={[styles.summaryPlayText, { color: palette.onPrimary }]}>
                    Play all
                  </Text>
                </YumaPressable>
              </YumaGlassCard>

              <YumaGlassCard borderRadius={22} style={styles.summaryHalfCard}>
                <Text style={[styles.summaryEyebrow, { color: palette.onSurfaceVariant }]}>
                  ARTISTS
                </Text>
                <Text style={[styles.bentoCount, { color: palette.onSurface }]}>
                  {artists.length}
                </Text>
                <Text style={[styles.summarySub, { color: palette.onSurfaceVariant }]}>
                  total
                </Text>
              </YumaGlassCard>
            </View>
            {artists.length > 0 ? (
              <View style={styles.grid}>
                {artists.map((artist) => (
                  <MediaCard
                    key={artist.id}
                    title={artist.name}
                    subtitle="Artist"
                    imageUrl={artist.thumbnailUrl}
                    kind="artist"
                    shape="round"
                    size={tabletArtistSize}
                    onPress={() =>
                      router.push({
                        pathname: '/artist/[id]',
                        params: {
                          id: artist.id,
                          name: artist.name,
                          source: artist.source ?? 'youtube',
                        },
                      })
                    }
                  />
                ))}
              </View>
            ) : (
              <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                  Artists you listen to will appear here.
                </Text>
              </YumaGlassCard>
            )}
          </View>
        ) : null}

        {/* ALBUMS TAB — Grid/List Toggle Pill (video 01:42–01:43) */}
        {activeTab === 'albums' ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <View style={styles.albumToolbar}>
              <Text style={[styles.albumToolbarTitle, { color: palette.onSurface }]}>
                Albums ({albums.length})
              </Text>
              <View
                style={[
                  styles.viewToggle,
                  {
                    backgroundColor: palette.surfaceContainer,
                    borderColor: palette.glassBorder,
                  },
                ]}
              >
                <YumaPressable
                  onPress={() => {
                    haptics.segmentTick();
                    setAlbumViewMode('list');
                  }}
                  style={[
                    styles.viewToggleBtn,
                    albumViewMode === 'list'
                      ? { backgroundColor: hexToRgba(palette.primary, 0.24) }
                      : null,
                  ]}
                >
                  <List
                    size={15}
                    color={albumViewMode === 'list' ? palette.primary : palette.onSurfaceVariant}
                  />
                </YumaPressable>
                <YumaPressable
                  onPress={() => {
                    haptics.segmentTick();
                    setAlbumViewMode('grid');
                  }}
                  style={[
                    styles.viewToggleBtn,
                    albumViewMode === 'grid'
                      ? { backgroundColor: hexToRgba(palette.primary, 0.24) }
                      : null,
                  ]}
                >
                  <LayoutGrid
                    size={15}
                    color={albumViewMode === 'grid' ? palette.primary : palette.onSurfaceVariant}
                  />
                </YumaPressable>
              </View>
            </View>
            {albums.length > 0 ? (
              albumViewMode === 'grid' ? (
                <View style={styles.grid}>
                  {albums.map((album) => (
                    <MediaCard
                      key={album.id}
                      title={album.title}
                      subtitle={album.artist}
                      imageUrl={album.thumbnailUrl}
                      kind="album"
                      size={tabletCardSize}
                      onPress={() =>
                        router.push({
                          pathname: '/album/[id]',
                          params: { id: album.browseId ?? album.id, source: album.source },
                        })
                      }
                    />
                  ))}
                </View>
              ) : (
                <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                  {albums.map((album) => (
                    <YumaPressable
                      key={album.id}
                      onPress={() =>
                        router.push({
                          pathname: '/album/[id]',
                          params: { id: album.browseId ?? album.id, source: album.source },
                        })
                      }
                      style={styles.albumListRow}
                    >
                      <Text numberOfLines={1} style={[styles.albumListTitle, { color: palette.onSurface }]}>
                        {album.title}
                      </Text>
                      <Text numberOfLines={1} style={[styles.albumListArtist, { color: palette.onSurfaceVariant }]}>
                        {album.artist}
                      </Text>
                    </YumaPressable>
                  ))}
                </YumaGlassCard>
              )
            ) : (
              <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                  Albums you play or save will appear here.
                </Text>
              </YumaGlassCard>
            )}
          </View>
        ) : null}

        {/* LOCAL TAB (4a) */}
        {activeTab === 'local' ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.infoCard}>
              <View style={styles.infoTop}>
                <View style={styles.infoTitleRow}>
                  <HardDrive size={19} color={palette.primary} />
                  <Text style={[styles.infoTitle, { color: palette.onSurface }]}>
                    On-Device Music
                  </Text>
                </View>
                <View
                  style={[
                    styles.filterBadge,
                    { backgroundColor: hexToRgba(palette.primary, 0.16) },
                  ]}
                >
                  <Text style={[styles.filterBadgeText, { color: palette.primary }]}>
                    Junk Filter On
                  </Text>
                </View>
              </View>
              <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                Skips WhatsApp voice notes, call recordings, ringtones, notifications, and clips under 30s.
              </Text>

              <View style={styles.actionRow}>
                <YumaPressable
                  onPress={() => void handleScanLocal()}
                  disabled={isScanningLocal}
                  style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
                >
                  <RefreshCw size={16} color={palette.onPrimary} />
                  <Text style={[styles.primaryBtnText, { color: palette.onPrimary }]}>
                    {isScanningLocal ? 'Scanning...' : 'Scan Device'}
                  </Text>
                </YumaPressable>

                <YumaPressable
                  onPress={() => void handlePickLocalFiles()}
                  style={[
                    styles.secondaryBtn,
                    {
                      backgroundColor: palette.glassBackground,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  <FolderOpen size={16} color={palette.onSurface} />
                  <Text style={[styles.secondaryBtnText, { color: palette.onSurface }]}>
                    Pick Files
                  </Text>
                </YumaPressable>
              </View>

              {localMessage ? (
                <Text style={[styles.statusNote, { color: palette.primary }]}>
                  {localMessage}
                </Text>
              ) : null}
            </YumaGlassCard>

            {localTracks.length > 0 ? (
              <>
                <View style={styles.localToolbar}>
                  <Text style={[styles.countLabel, { color: palette.onSurfaceVariant }]}>
                    {localTracks.length} local tracks
                  </Text>
                  <YumaChip
                    label="Group by Folder"
                    selected={groupByFolder}
                    onPress={() => {
                      haptics.segmentTick();
                      setGroupByFolder((v) => !v);
                    }}
                  />
                </View>

                {groupByFolder ? (
                  localFolders.map((folder) => (
                    <View key={folder.folderPath} style={styles.folderSection}>
                      <SectionHeader
                        title={folder.folderName}
                        subtitle={`${folder.tracks.length} tracks`}
                        actionLabel="Play"
                        onActionPress={() =>
                          void playQueueList(folder.tracks, 0, folder.folderName)
                        }
                      />
                      <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                        {folder.tracks.map((track, idx) => (
                          <SongRow
                            key={track.id}
                            track={track}
                            isActive={currentTrack?.id === track.id}
                            isPlaying={currentTrack?.id === track.id && isPlaying}
                            onPress={() =>
                              void playQueueList(folder.tracks, idx, folder.folderName)
                            }
                            onMenuPress={openTrackActions}
                          />
                        ))}
                      </YumaGlassCard>
                    </View>
                  ))
                ) : (
                  <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                    {localTracks.map((track, idx) => (
                      <SongRow
                        key={track.id}
                        track={track}
                        isActive={currentTrack?.id === track.id}
                        isPlaying={currentTrack?.id === track.id && isPlaying}
                        onPress={() => void playQueueList(localTracks, idx, 'Local Music')}
                        onMenuPress={openTrackActions}
                      />
                    ))}
                  </YumaGlassCard>
                )}
              </>
            ) : null}
          </View>
        ) : null}

        {/* DOWNLOADS TAB */}
        {activeTab === 'downloads' ? (
          <View style={[styles.sectionPadded, tabletPadStyle]}>
            <SectionHeader
              title="Offline Tracks"
              subtitle={`${downloads.length} downloaded`}
            />

            {downloads.length > 0 ? (
              <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
                {downloads.map((entry, idx) => (
                  <View key={entry.trackId} style={styles.downloadRowWrap}>
                    <View style={styles.downloadRowFlex}>
                      <SongRow
                        track={downloadTracks[idx]}
                        isActive={currentTrack?.id === entry.trackId}
                        isPlaying={currentTrack?.id === entry.trackId && isPlaying}
                        showMenuButton={false}
                        onPress={() =>
                          void playQueueList(
                            downloadTracks,
                            idx,
                            'Offline Downloads'
                          )
                        }
                      />
                    </View>
                    <View style={styles.downloadActions}>
                      <YumaPressable
                        onPress={() => void handleExportDownload(entry)}
                        hitSlop={6}
                        style={styles.iconBtn}
                        accessibilityLabel={`Export ${entry.track.title}`}
                      >
                        <Share2 size={16} color={palette.onSurfaceVariant} />
                      </YumaPressable>
                      <YumaPressable
                        onPress={() => void handleDeleteDownload(entry.trackId)}
                        hitSlop={6}
                        style={styles.iconBtn}
                        accessibilityLabel={`Delete ${entry.track.title}`}
                      >
                        <Trash2 size={16} color={palette.error} />
                      </YumaPressable>
                    </View>
                  </View>
                ))}
              </YumaGlassCard>
            ) : (
              <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.emptyCard}>
                <Text style={[styles.emptySub, { color: palette.onSurfaceVariant }]}>
                  Download tracks from the track options menu (⋮) to keep them offline and exportable to SAF storage.
                </Text>
              </YumaGlassCard>
            )}
          </View>
        ) : null}
      </ScrollView>
      )}

      {/* Create Playlist Modal */}
      <Modal
        visible={createVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <YumaGlassCard
            borderRadius={Radius.sheet}
            backgroundColor={palette.surfaceContainerHigh}
            style={[
              styles.modalCard,
              modalMaxWidth
                ? { maxWidth: modalMaxWidth, width: '100%' as const, alignSelf: 'center' as const }
                : undefined,
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.onSurface }]}>
                New Playlist
              </Text>
              <YumaPressable onPress={() => setCreateVisible(false)} hitSlop={8}>
                <X size={20} color={palette.onSurfaceVariant} />
              </YumaPressable>
            </View>
            <TextInput
              value={newPlaylistName}
              onChangeText={setNewPlaylistName}
              placeholder="Playlist name"
              placeholderTextColor={palette.onSurfaceVariant}
              autoFocus
              onSubmitEditing={() => void handleCreatePlaylist()}
              style={[
                styles.modalInput,
                {
                  color: palette.onSurface,
                  backgroundColor: palette.surfaceContainer,
                  borderColor: palette.glassBorder,
                },
              ]}
            />
            <YumaPressable
              onPress={() => void handleCreatePlaylist()}
              style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
            >
              <Text style={[styles.primaryBtnText, { color: palette.onPrimary }]}>
                Create Playlist
              </Text>
            </YumaPressable>
          </YumaGlassCard>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topHeader: {
    gap: Spacing.sm + 2,
    paddingBottom: Spacing.sm,
  },
  screenTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 30,
    lineHeight: 35,
    letterSpacing: -0.7,
    paddingHorizontal: Spacing.md,
  },
  tabsRow: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
  },
  body: {
    gap: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  summaryHalfCard: {
    flex: 1,
    padding: 14,
    gap: 6,
    justifyContent: 'space-between',
    minHeight: 112,
  },
  summaryEyebrow: {
    fontFamily: FontFamily.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  summaryTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
  },
  summarySub: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
  },
  summaryPlayPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.pill,
  },
  summaryPlayText: {
    fontFamily: FontFamily.bold,
    fontSize: 11.5,
  },
  albumToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  albumToolbarTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
  },
  viewToggle: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    gap: 2,
  },
  viewToggleBtn: {
    width: 32,
    height: 28,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumListRow: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 2,
  },
  albumListTitle: {
    fontFamily: FontFamily.semibold,
    fontSize: 14.5,
  },
  albumListArtist: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
  },
  bentoGrid: {
    gap: 12,
  },
  bentoRow: {
    flexDirection: 'row',
    gap: 12,
  },
  bentoCard: {
    flex: 1,
    minHeight: 118,
    borderRadius: 22,
    borderWidth: 0.5,
    padding: 14,
    justifyContent: 'space-between',
    overflow: 'hidden',
    position: 'relative',
  },
  bentoWatermark: {
    position: 'absolute',
    right: -12,
    bottom: -14,
    transform: [{ rotate: '-10deg' }],
  },
  bentoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bentoIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bentoHeaderText: {
    flex: 1,
  },
  bentoTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 13.5,
    lineHeight: 17,
  },
  bentoSub: {
    fontFamily: FontFamily.regular,
    fontSize: 11,
    lineHeight: 14,
  },
  bentoCount: {
    fontFamily: FontFamily.bold,
    fontSize: 28,
    lineHeight: 33,
    fontVariant: ['tabular-nums'],
  },
  sectionPadded: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm + 2,
  },
  folderSection: {
    gap: Spacing.sm,
  },
  listCard: {
    padding: Spacing.xs + 2,
  },
  localHeaderStack: {
    gap: Spacing.sm + 2,
    marginBottom: Spacing.sm + 2,
  },
  localVirtualContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
  },
  localVirtualRow: {
    paddingHorizontal: Spacing.xs + 2,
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
  actionRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  primaryBtn: {
    flex: 1,
    height: 48,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs + 2,
  },
  primaryBtnText: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
  },
  secondaryBtn: {
    height: 48,
    paddingHorizontal: Spacing.md + 4,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs + 2,
  },
  secondaryBtnText: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
  infoCard: {
    padding: Spacing.md,
    gap: Spacing.sm + 2,
  },
  infoTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  infoTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  infoTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
  },
  filterBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  filterBadgeText: {
    fontFamily: FontFamily.semibold,
    fontSize: 11,
  },
  statusNote: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
  },
  localToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  countLabel: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
  },
  smallGhostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.pill,
  },
  smallGhostText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  cacheNumbers: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  downloadRowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  downloadRowFlex: {
    flex: 1,
  },
  downloadActions: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: Spacing.xs,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
  },
  modalCard: {
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 19,
  },
  modalInput: {
    height: 48,
    borderRadius: Radius.md,
    borderWidth: 0.5,
    paddingHorizontal: Spacing.md,
    fontFamily: FontFamily.medium,
    fontSize: 15,
  },
});
