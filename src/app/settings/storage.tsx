import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CheckCircle2,
  Database,
  Download,
  FileUp,
  FolderSearch,
  HardDrive,
  Import,
  KeyRound,
  Library,
  Share2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaArcLoader,
  YumaSwitchRow,
} from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { songDao } from '@/db';
import {
  InnerTube,
  getAlbumDetails,
  getPlaylistDetails,
} from '@/services/api';
import {
  MAX_CACHE_BYTES,
  clearAudioCache,
  deleteOfflineDownload,
  detectImportSource,
  exportOfflineTrackToSaf,
  getCacheStats,
  groupTracksByFolder,
  importFromUrl,
  listOfflineDownloads,
  parseCsvPlaylist,
  parseM3uPlaylist,
  requestMediaPermissions,
  scanLocalAudioTracks,
  type CacheStats,
  type ImportedTrackItem,
  type OfflineDownloadEntry,
} from '@/services/media';
import {
  exportBackupToFile,
  pickAndValidateBackup,
  restoreBackup,
  type BackupCategory,
  type BackupValidationResult,
} from '@/services/media/backupRestore';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Playlist, Track } from '@/types/music';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function importedItemToTrack(item: ImportedTrackItem, index: number): Track {
  const safeArtist = item.artist?.trim() || 'Unknown Artist';
  const slug = `${item.title}-${safeArtist}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 48);
  const ytMatch = item.url?.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  const youtubeId = ytMatch?.[1] ?? null;
  return {
    id: youtubeId ?? `imp_${Date.now().toString(36)}_${index}_${slug}`,
    youtubeId,
    title: item.title.trim() || `Track ${index + 1}`,
    artist: safeArtist,
    artists: [{ id: safeArtist.toLowerCase().replace(/\s+/g, '_'), name: safeArtist }],
    albumName: item.album ?? null,
    durationSec: item.durationSec ?? 0,
    source: youtubeId ? 'youtube' : 'local',
  };
}

export default function StorageSettingsScreen() {
  const { palette, appearance, updateAppearance, haptics } = useTheme();

  const [localCount, setLocalCount] = useState(0);
  const [folderCount, setFolderCount] = useState(0);
  const [scanning, setScanning] = useState(false);

  const [cacheStats, setCacheStats] = useState<CacheStats>({
    totalBytes: 0,
    maxBytes: MAX_CACHE_BYTES,
    entryCount: 0,
    utilizationRatio: 0,
    entries: [],
  });
  const [clearingCache, setClearingCache] = useState(false);

  const [downloads, setDownloads] = useState<OfflineDownloadEntry[]>([]);
  const [importInput, setImportInput] = useState('');
  const [importing, setImporting] = useState(false);

  const [backupSelection, setBackupSelection] = useState<Record<BackupCategory, boolean>>({
    library: true,
    settings: true,
    account: false,
  });
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [backupStatus, setBackupStatus] = useState<{ text: string; isError?: boolean } | null>(null);

  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const showNotice = useCallback((text: string, isError = false) => {
    setNotice({ text, isError });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const [local, cache, offline] = await Promise.all([
        songDao.localSongs(),
        getCacheStats(),
        listOfflineDownloads(),
      ]);
      setLocalCount(local.length);
      setFolderCount(groupTracksByFolder(local).length);
      setCacheStats(cache);
      setDownloads(offline);
    } catch {
      // Non-fatal in web preview.
    }
  }, []);

  useEffect(() => {
    void refreshStats();
  }, [refreshStats]);

  const handleScanLocal = useCallback(async () => {
    if (scanning) return;
    haptics.click();
    setScanning(true);
    try {
      const perm = await requestMediaPermissions();
      if (!perm.granted) {
        showNotice('Audio library permission was denied.', true);
        haptics.reject();
        return;
      }
      const tracks = await scanLocalAudioTracks({ filterShortTracks: true, minDurationSec: 30 });
      if (tracks.length > 0) {
        await songDao.upsertSongs(tracks);
      }
      await refreshStats();
      showNotice(`Scanned ${tracks.length} local audio track${tracks.length === 1 ? '' : 's'}.`);
      haptics.confirm();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Local scan failed.', true);
      haptics.reject();
    } finally {
      setScanning(false);
    }
  }, [haptics, refreshStats, scanning, showNotice]);

  const handleClearCache = useCallback(async () => {
    if (clearingCache) return;
    haptics.medium();
    setClearingCache(true);
    try {
      await clearAudioCache();
      await refreshStats();
      showNotice('Audio cache cleared.');
      haptics.confirm();
    } catch {
      showNotice('Failed to clear audio cache.', true);
    } finally {
      setClearingCache(false);
    }
  }, [clearingCache, haptics, refreshStats, showNotice]);

  const handleDeleteOffline = useCallback(
    async (trackId: string) => {
      haptics.light();
      await deleteOfflineDownload(trackId);
      await refreshStats();
    },
    [haptics, refreshStats]
  );

  const handleExportOffline = useCallback(
    async (trackId: string) => {
      haptics.click();
      const res = await exportOfflineTrackToSaf(trackId);
      if (res.exported) {
        showNotice('Track exported successfully.');
        haptics.confirm();
      } else {
        showNotice(res.reason ?? 'Export unavailable on this platform.', true);
      }
    },
    [haptics, showNotice]
  );

  const saveImportedPlaylist = useCallback(
    async (name: string, tracks: Track[], source: Playlist['source'], browseId?: string | null) => {
      const created = await songDao.createPlaylist({
        name: name.trim() || 'Imported Playlist',
        isLocal: true,
        source,
        browseId: browseId ?? null,
      });
      if (tracks.length > 0) {
        await songDao.addSongsToPlaylist(created.id, tracks);
      }
      showNotice(`Imported "${created.name}" (${tracks.length} tracks).`);
      haptics.confirm();
      setImportInput('');
    },
    [haptics, showNotice]
  );

  const processImportContent = useCallback(
    async (raw: string, fallbackName?: string) => {
      const trimmed = raw.trim();
      if (!trimmed) {
        showNotice('Paste a playlist URL, CSV, or M3U content first.', true);
        return;
      }

      setImporting(true);
      try {
        const detected = detectImportSource(trimmed);
        if (detected.type === 'csv') {
          const parsed = parseCsvPlaylist(trimmed, fallbackName);
          const tracks = parsed.tracks.map(importedItemToTrack);
          await saveImportedPlaylist(parsed.name, tracks, 'custom');
        } else if (detected.type === 'm3u') {
          const parsed = parseM3uPlaylist(trimmed, fallbackName);
          const tracks = parsed.tracks.map(importedItemToTrack);
          await saveImportedPlaylist(parsed.name, tracks, 'custom');
        } else {
          const playlist = await importFromUrl(trimmed, {
            resolveYouTubePlaylist: async (playlistId) => {
              const res = await InnerTube.playlist(`VL${playlistId.replace(/^VL/, '')}`);
              if (!res) throw new Error('YouTube playlist not found.');
              return res;
            },
            resolveJioSaavnPlaylist: async (playlistId) => {
              const res = await getPlaylistDetails(playlistId);
              if (!res) throw new Error('JioSaavn playlist not found.');
              return res;
            },
            resolveJioSaavnAlbum: async (albumId) => {
              const res = await getAlbumDetails(albumId);
              if (!res) throw new Error('JioSaavn album not found.');
              return {
                id: res.id,
                name: res.title,
                thumbnailUrl: res.thumbnailUrl,
                source: 'jiosaavn',
                songs: res.songs ?? [],
              };
            },
          });
          await saveImportedPlaylist(
            playlist.name,
            playlist.songs ?? [],
            playlist.source,
            playlist.browseId
          );
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Playlist import failed.', true);
        haptics.reject();
      } finally {
        setImporting(false);
      }
    },
    [haptics, saveImportedPlaylist, showNotice]
  );

  const handlePickFile = useCallback(async () => {
    haptics.click();
    try {
      const result = await getDocumentAsync({
        type: ['text/csv', 'text/plain', 'audio/x-mpegurl', 'application/octet-stream', '*/*'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      let text = '';
      if (Platform.OS === 'web') {
        const res = await fetch(asset.uri);
        text = await res.text();
      } else {
        const file = new File(asset.uri);
        text = await file.text();
      }
      const cleanName = asset.name?.replace(/\.(csv|m3u8?|txt)$/i, '');
      await processImportContent(text, cleanName);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not read selected file.', true);
      haptics.reject();
    }
  }, [haptics, processImportContent, showNotice]);

  const toggleBackupCategory = useCallback(
    (category: BackupCategory, checked: boolean) => {
      if (checked) haptics.toggleOn();
      else haptics.toggleOff();
      setBackupSelection((prev) => ({ ...prev, [category]: checked }));
    },
    [haptics]
  );

  const getSelectedBackupCategories = useCallback((): BackupCategory[] => {
    const selected: BackupCategory[] = [];
    if (backupSelection.library) selected.push('library');
    if (backupSelection.settings) selected.push('settings');
    if (backupSelection.account) selected.push('account');
    return selected;
  }, [backupSelection]);

  const formatBackupCategoryLabel = (category: BackupCategory): string => {
    switch (category) {
      case 'library':
        return 'Library';
      case 'settings':
        return 'Settings';
      case 'account':
        return 'Account & Tokens';
    }
  };

  const buildBackupConfirmationMessage = useCallback(
    (validation: BackupValidationResult, targetCategories: BackupCategory[]): string => {
      const { summary, availableCategories, payload } = validation;
      const lines: string[] = [];
      if (payload?.createdAt) {
        lines.push(`Created: ${new Date(payload.createdAt).toLocaleString()}`);
      }
      lines.push(
        `Available: ${availableCategories.map(formatBackupCategoryLabel).join(', ')}`
      );
      lines.push(
        `Will restore: ${targetCategories.map(formatBackupCategoryLabel).join(', ')}`
      );
      lines.push('');

      if (targetCategories.includes('library')) {
        lines.push(
          `• Library: ${summary.songCount} song${summary.songCount === 1 ? '' : 's'}, ${summary.playlistCount} playlist${summary.playlistCount === 1 ? '' : 's'}, ${summary.blockedArtistCount} blocked artist${summary.blockedArtistCount === 1 ? '' : 's'}, ${summary.searchHistoryCount} searches, ${summary.shazamHistoryCount} Shazam matches`
        );
      }
      if (targetCategories.includes('settings')) {
        const settingParts: string[] = [];
        if (summary.hasAppearance) settingParts.push('Theme');
        if (summary.hasPlayback) settingParts.push('Playback');
        if (summary.hasAudioLab) settingParts.push('Audio Lab / EQ');
        if (summary.speedDialPinCount > 0) settingParts.push(`${summary.speedDialPinCount} pins`);
        lines.push(`• Settings: ${settingParts.join(', ') || 'Preferences'}`);
      }
      if (targetCategories.includes('account')) {
        const accountParts: string[] = [];
        if (summary.accountCount > 0) {
          accountParts.push(
            `${summary.accountCount} account${summary.accountCount === 1 ? '' : 's'}`
          );
        }
        if (summary.hasYouTubeCookie) accountParts.push('YouTube cookie');
        if (summary.hasScrobbleConfig) accountParts.push('Scrobble keys');
        if (summary.hasAiConfig) accountParts.push('AI config');
        if (summary.hasQobuzToken) accountParts.push('Qobuz token');
        lines.push(`• Account: ${accountParts.join(', ') || 'Credentials'}`);
      }

      lines.push('');
      lines.push('Existing items will be kept and merged non-destructively.');
      return lines.join('\n');
    },
    []
  );

  const handleExportBackup = useCallback(async () => {
    if (exportingBackup || restoringBackup) return;
    const selected = getSelectedBackupCategories();
    if (selected.length === 0) {
      const msg = 'Select at least one backup category first.';
      setBackupStatus({ text: msg, isError: true });
      showNotice(msg, true);
      haptics.reject();
      return;
    }

    haptics.click();
    setExportingBackup(true);
    try {
      const result = await exportBackupToFile(selected);
      if (result.exported) {
        const msg = `Exported ${result.fileName ?? 'backup'} (${selected.map(formatBackupCategoryLabel).join(', ')}).`;
        setBackupStatus({ text: msg });
        showNotice('Backup exported successfully.');
        haptics.confirm();
      } else {
        const msg = result.reason ?? 'Backup export unavailable on this device.';
        setBackupStatus({ text: msg, isError: true });
        showNotice(msg, true);
        haptics.reject();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backup export failed.';
      setBackupStatus({ text: msg, isError: true });
      showNotice(msg, true);
      haptics.reject();
    } finally {
      setExportingBackup(false);
    }
  }, [exportingBackup, getSelectedBackupCategories, haptics, restoringBackup, showNotice]);

  const executeRestoreBackup = useCallback(
    async (validation: BackupValidationResult, targetCategories: BackupCategory[]) => {
      if (!validation.payload) return;
      setRestoringBackup(true);
      try {
        const result = await restoreBackup(validation.payload, targetCategories);
        if (
          result.restoredSettings &&
          targetCategories.includes('settings') &&
          validation.payload.settings?.appearance
        ) {
          updateAppearance(validation.payload.settings.appearance);
        }
        await refreshStats();

        const parts: string[] = [];
        if (targetCategories.includes('library')) {
          parts.push(
            `${result.restoredSongs} song${result.restoredSongs === 1 ? '' : 's'} & ${result.restoredPlaylists} playlist${result.restoredPlaylists === 1 ? '' : 's'}`
          );
        }
        if (result.restoredSettings) parts.push('settings');
        if (result.restoredAccount) parts.push('account tokens');

        const msg =
          parts.length > 0
            ? `Restored ${parts.join(', ')}.`
            : 'Backup restored (no matching items to update).';
        setBackupStatus({ text: msg });
        showNotice(msg);
        haptics.confirm();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Backup restore failed.';
        setBackupStatus({ text: msg, isError: true });
        showNotice(msg, true);
        haptics.reject();
      } finally {
        setRestoringBackup(false);
      }
    },
    [haptics, refreshStats, showNotice, updateAppearance]
  );

  const handleRestoreBackup = useCallback(async () => {
    if (exportingBackup || restoringBackup) return;
    haptics.click();

    try {
      const validation = await pickAndValidateBackup();
      if (!validation) return;

      if (!validation.valid || !validation.payload) {
        const msg = validation.error ?? 'Invalid backup file.';
        setBackupStatus({ text: msg, isError: true });
        showNotice(msg, true);
        haptics.reject();
        return;
      }

      const selected = getSelectedBackupCategories();
      const matchingCategories = validation.availableCategories.filter((cat) =>
        selected.includes(cat)
      );
      const targetCategories =
        matchingCategories.length > 0 ? matchingCategories : validation.availableCategories;

      const message = buildBackupConfirmationMessage(validation, targetCategories);

      if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const confirmed = window.confirm(`Restore Backup?\n\n${message}`);
        if (confirmed) {
          await executeRestoreBackup(validation, targetCategories);
        }
        return;
      }

      Alert.alert('Restore Backup?', message, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          onPress: () => {
            void executeRestoreBackup(validation, targetCategories);
          },
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open backup file.';
      setBackupStatus({ text: msg, isError: true });
      showNotice(msg, true);
      haptics.reject();
    }
  }, [
    buildBackupConfirmationMessage,
    executeRestoreBackup,
    exportingBackup,
    getSelectedBackupCategories,
    haptics,
    restoringBackup,
    showNotice,
  ]);

  const totalOfflineBytes = downloads.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
  const cachePct = Math.min(100, Math.round(cacheStats.utilizationRatio * 100));

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.topBar}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/settings');
            }}
            style={[styles.iconButton, { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder }]}
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.topTitleWrap}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>
              Storage, Cache & Import
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Local music, 200 MB LRU & playlist import
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {notice ? (
            <YumaGlassCard
              backgroundColor={hexToRgba(notice.isError ? palette.error : '#4ADE80', 0.14)}
              borderColor={hexToRgba(notice.isError ? palette.error : '#4ADE80', 0.4)}
              style={styles.noticeCard}
            >
              <CheckCircle2
                size={18}
                color={notice.isError ? palette.error : '#4ADE80'}
              />
              <Text
                style={[
                  styles.noticeText,
                  { color: notice.isError ? palette.error : palette.onSurface },
                ]}
              >
                {notice.text}
              </Text>
            </YumaGlassCard>
          ) : null}

          {/* Local Music Scan */}
          <View style={styles.section}>
            <SectionHeader title="Local Music" subtitle="Scans device storage & filters voice notes" />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title={scanning ? 'Scanning device...' : 'Scan Local Audio'}
                description={`${localCount} tracks indexed across ${folderCount} folders`}
                icon={<FolderSearch size={22} color={palette.primary} />}
                trailing={
                  scanning ? <YumaArcLoader size="sm" color={palette.primary} /> : undefined
                }
                showChevron={!scanning}
                onPress={() => void handleScanLocal()}
              />
            </YumaSegmentGroup>
          </View>

          {/* 200 MB LRU Cache */}
          <View style={styles.section}>
            <SectionHeader title="Streaming Cache" subtitle="Automatic 200 MB LRU eviction" />
            <YumaSegmentGroup>
              <YumaGlassCard style={styles.cacheCard}>
                <View style={styles.cacheHeader}>
                  <View style={styles.cacheLabelRow}>
                    <HardDrive size={18} color={palette.secondary} />
                    <Text style={[styles.cacheTitle, { color: palette.onSurface }]}>
                      {formatBytes(cacheStats.totalBytes)} / {formatBytes(cacheStats.maxBytes)}
                    </Text>
                  </View>
                  <Text style={[styles.cacheMeta, { color: palette.secondary }]}>
                    {cacheStats.entryCount} cached
                  </Text>
                </View>
                <View style={[styles.barTrack, { backgroundColor: palette.surfaceContainerHighest }]}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${cachePct}%`,
                        backgroundColor: cachePct > 85 ? palette.error : palette.secondary,
                      },
                    ]}
                  />
                </View>
              </YumaGlassCard>

              <YumaPreferenceRow
                title={clearingCache ? 'Clearing Cache...' : 'Clear Audio Cache'}
                description="Reclaim space without deleting offline downloads"
                icon={<Trash2 size={20} color={palette.error} />}
                iconBackgroundColor={hexToRgba(palette.error, 0.14)}
                onPress={() => void handleClearCache()}
              />
            </YumaSegmentGroup>
          </View>

          {/* Offline Downloads */}
          <View style={styles.section}>
            <SectionHeader
              title="Offline Downloads"
              subtitle={`${downloads.length} saved • ${formatBytes(totalOfflineBytes)}`}
            />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title="Manage Downloads in Library"
                description={`${downloads.length} offline track${downloads.length === 1 ? '' : 's'} ready without internet`}
                icon={<Library size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                showChevron
                onPress={() => {
                  haptics.click();
                  router.push('/library');
                }}
              />
              {downloads.slice(0, 4).map((entry) => (
                <YumaPreferenceRow
                  key={entry.trackId}
                  title={entry.track.title}
                  description={`${entry.track.artist} • ${formatBytes(entry.sizeBytes)}`}
                  icon={<Download size={18} color={palette.primary} />}
                  trailing={
                    <View style={styles.offlineActions}>
                      <YumaPressable
                        onPress={() => void handleExportOffline(entry.trackId)}
                        hitSlop={8}
                      >
                        <Share2 size={16} color={palette.onSurfaceVariant} />
                      </YumaPressable>
                      <YumaPressable
                        onPress={() => void handleDeleteOffline(entry.trackId)}
                        hitSlop={8}
                      >
                        <Trash2 size={16} color={palette.error} />
                      </YumaPressable>
                    </View>
                  }
                />
              ))}
            </YumaSegmentGroup>
          </View>

          {/* Backup & Restore (YumaPlayer Portable Backup) */}
          <View style={styles.section}>
            <SectionHeader
              title="Backup & Restore"
              subtitle="Portable .shorty-backup.json snapshot"
            />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Library"
                description="Songs, Playlists, History"
                icon={<Database size={20} color={palette.primary} />}
                checked={backupSelection.library}
                onCheckedChange={(checked) => toggleBackupCategory('library', checked)}
              />
              <YumaSwitchRow
                title="Settings"
                description="Theme, Playback, EQ"
                icon={<SlidersHorizontal size={20} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={backupSelection.settings}
                onCheckedChange={(checked) => toggleBackupCategory('settings', checked)}
              />
              <YumaSwitchRow
                title="Account & Tokens"
                description="Cookies, Keys"
                icon={<KeyRound size={20} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={backupSelection.account}
                onCheckedChange={(checked) => toggleBackupCategory('account', checked)}
              />
              <YumaPreferenceRow
                title={exportingBackup ? 'Exporting Backup...' : 'Export Backup'}
                description="Create and share a .shorty-backup.json file"
                icon={<Archive size={20} color={palette.primary} />}
                trailing={
                  exportingBackup ? (
                    <YumaArcLoader size="sm" color={palette.primary} />
                  ) : undefined
                }
                showChevron={!exportingBackup}
                disabled={exportingBackup || restoringBackup}
                onPress={() => void handleExportBackup()}
              />
              <YumaPreferenceRow
                title={restoringBackup ? 'Restoring Backup...' : 'Restore Backup'}
                description="Pick a backup file to preview and merge"
                icon={<ArchiveRestore size={20} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                trailing={
                  restoringBackup ? (
                    <YumaArcLoader size="sm" color={palette.secondary} />
                  ) : undefined
                }
                showChevron={!restoringBackup}
                disabled={exportingBackup || restoringBackup}
                onPress={() => void handleRestoreBackup()}
              />
            </YumaSegmentGroup>

            {backupStatus ? (
              <Text
                style={[
                  styles.backupStatusText,
                  { color: backupStatus.isError ? palette.error : palette.onSurfaceVariant },
                ]}
              >
                {backupStatus.text}
              </Text>
            ) : null}
          </View>

          {/* Playlist Import (4c) */}
          <View style={styles.section}>
            <SectionHeader
              title="Playlist Import"
              subtitle="YouTube, JioSaavn, CSV or M3U / M3U8"
            />
            <YumaGlassCard style={styles.importCard}>
              <TextInput
                value={importInput}
                onChangeText={setImportInput}
                placeholder="Paste YouTube playlist URL, JioSaavn URL, CSV, or M3U text..."
                placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.55)}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.importInput,
                  {
                    color: palette.onSurface,
                    borderColor: palette.outlineVariant,
                    backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                  },
                ]}
              />

              <View style={styles.importActions}>
                <YumaPressable
                  disabled={importing}
                  onPress={() => void processImportContent(importInput)}
                  style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
                >
                  {importing ? (
                    <YumaArcLoader size="sm" color={palette.onPrimary} />
                  ) : (
                    <>
                      <Import size={18} color={palette.onPrimary} />
                      <Text style={[styles.primaryBtnText, { color: palette.onPrimary }]}>
                        Import Playlist
                      </Text>
                    </>
                  )}
                </YumaPressable>

                <YumaPressable
                  disabled={importing}
                  onPress={() => void handlePickFile()}
                  style={[
                    styles.fileBtn,
                    {
                      backgroundColor: hexToRgba(palette.secondary, 0.16),
                      borderColor: hexToRgba(palette.secondary, 0.35),
                    },
                  ]}
                >
                  <FileUp size={18} color={palette.secondary} />
                  <Text style={[styles.fileBtnText, { color: palette.secondary }]}>
                    Pick CSV / M3U File
                  </Text>
                </YumaPressable>
              </View>
            </YumaGlassCard>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeArea: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: Radius.sm,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitleWrap: { flex: 1 },
  topTitle: { fontFamily: FontFamily.bold, fontSize: 18 },
  topSubtitle: { fontFamily: FontFamily.regular, fontSize: 12 },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: 160,
    gap: Spacing.lg,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
  },
  noticeText: { fontFamily: FontFamily.semibold, fontSize: 13, flex: 1 },
  section: { gap: Spacing.sm },
  cacheCard: { padding: Spacing.md, gap: Spacing.sm },
  cacheHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cacheLabelRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  cacheTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  cacheMeta: { fontFamily: FontFamily.semibold, fontSize: 12.5 },
  barTrack: {
    height: 8,
    borderRadius: Radius.pill,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: Radius.pill,
  },
  offlineActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  backupStatusText: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: Spacing.xs,
  },
  importCard: { padding: Spacing.md, gap: Spacing.md },
  importInput: {
    minHeight: 96,
    borderRadius: Radius.sm,
    borderWidth: 0.75,
    padding: Spacing.sm + 2,
    fontFamily: FontFamily.regular,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  importActions: { gap: Spacing.sm },
  primaryBtn: {
    height: Spacing.primaryActionHeight,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  primaryBtnText: { fontFamily: FontFamily.bold, fontSize: 14.5 },
  fileBtn: {
    height: 46,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  fileBtnText: { fontFamily: FontFamily.semibold, fontSize: 13.5 },
});
