import { router } from 'expo-router';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Cloud,
  Heart,
  ListMusic,
  LogIn,
  Radio,
  RefreshCw,
  ShieldCheck,
  Headphones,
  Info,
  UserCheck,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getDisplayAppVersion } from '@/constants/version';
import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaElasticSlider,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaArcLoader,
  YumaSwitchRow,
} from '@/components/yds';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import {
  flushPendingScrobbles,
  getPendingScrobbles,
  validateListenBrainzToken,
} from '@/services/api';
import { CLOUD_DB_CONFIG } from '@/services/auth';
import {
  DEFAULT_SCROBBLE_CONFIG,
  getScrobbleConfig,
  updateScrobbleConfig,
} from '@/services/storage';
import {
  getLastYtmSyncSummary,
  performFullYtmSync,
  recordPartialYtmSync,
  syncLibraryPlaylists,
  syncLikedSongs,
  type YtmSyncProgress,
  type YtmSyncResult,
} from '@/services/ytmSync';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { ScrobbleConfig } from '@/types/music';

type SyncMode = 'all' | 'liked' | 'playlists' | null;

function formatSyncTimestamp(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) {
    const mins = Math.floor(diffMs / 60_000);
    return `${mins}m ago`;
  }
  if (diffMs < 86_400_000) {
    const hours = Math.floor(diffMs / 3_600_000);
    return `${hours}h ago`;
  }
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Synced';
  }
}

export default function IntegrationsSettingsScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { activeAccount, isSignedIn, isGuest, cloudDbConfigured } = useAuth();

  const [config, setConfig] = useState<ScrobbleConfig>(DEFAULT_SCROBBLE_CONFIG);
  const [pendingCount, setPendingCount] = useState(0);
  const [flushing, setFlushing] = useState(false);
  const [validatingLb, setValidatingLb] = useState(false);
  const [syncMode, setSyncMode] = useState<SyncMode>(null);
  const [syncProgress, setSyncProgress] = useState<YtmSyncProgress | null>(null);
  const [lastSync, setLastSync] = useState<YtmSyncResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    setTimeout(() => {
      setNotice((prev) => (prev === text ? null : prev));
    }, 3500);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      getScrobbleConfig(),
      getPendingScrobbles(),
      getLastYtmSyncSummary(),
    ])
      .then(([cfg, pending, summary]) => {
        if (!active) return;
        setConfig(cfg);
        setPendingCount(pending.length);
        setLastSync(summary);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const ensureSignedInForSync = useCallback((): boolean => {
    if (isSignedIn && activeAccount) return true;
    haptics.reject();
    showNotice('Sign in to YouTube Music to sync your library.');
    router.push('/login');
    return false;
  }, [activeAccount, haptics, isSignedIn, showNotice]);

  const handleSyncAll = useCallback(async () => {
    if (syncMode !== null || !ensureSignedInForSync()) return;
    haptics.click();
    setSyncMode('all');
    setSyncProgress({ step: 'Starting full sync...', completed: 0, total: 1 });
    try {
      const result = await performFullYtmSync((progress) => {
        setSyncProgress(progress);
      });
      setLastSync(result);
      if (result.errors.length > 0) {
        showNotice(
          `Synced ${result.likedCount} likes & ${result.playlistCount} playlists (${result.errors.length} warning${result.errors.length === 1 ? '' : 's'}).`
        );
      } else {
        showNotice(
          `Synced ${result.likedCount} likes & ${result.playlistCount} playlists.`
        );
      }
      haptics.confirm();
    } catch {
      showNotice('YouTube Music sync failed. Please try again.');
      haptics.reject();
    } finally {
      setSyncMode(null);
      setSyncProgress(null);
    }
  }, [ensureSignedInForSync, haptics, showNotice, syncMode]);

  const handleSyncLikes = useCallback(async () => {
    if (syncMode !== null || !ensureSignedInForSync()) return;
    haptics.click();
    setSyncMode('liked');
    setSyncProgress({ step: 'Fetching Liked Music...', completed: 0, total: 1 });
    try {
      const result = await syncLikedSongs((progress) => {
        setSyncProgress(progress);
      });
      const summary = await recordPartialYtmSync({
        likedCount: result.likedCount,
        tracksSynced: result.tracksSynced,
        errors: result.errors,
      });
      setLastSync(summary);
      if (result.errors.length > 0) {
        showNotice(result.errors[0]);
      } else {
        showNotice(`Synced ${result.likedCount} liked songs.`);
      }
      haptics.confirm();
    } catch {
      showNotice('Could not sync liked songs right now.');
      haptics.reject();
    } finally {
      setSyncMode(null);
      setSyncProgress(null);
    }
  }, [ensureSignedInForSync, haptics, showNotice, syncMode]);

  const handleSyncPlaylists = useCallback(async () => {
    if (syncMode !== null || !ensureSignedInForSync()) return;
    haptics.click();
    setSyncMode('playlists');
    setSyncProgress({ step: 'Fetching library playlists...', completed: 0, total: 1 });
    try {
      const result = await syncLibraryPlaylists((progress) => {
        setSyncProgress(progress);
      });
      const summary = await recordPartialYtmSync({
        playlistCount: result.playlistCount,
        tracksSynced: result.tracksSynced,
        errors: result.errors,
      });
      setLastSync(summary);
      if (result.errors.length > 0) {
        showNotice(
          `Synced ${result.playlistCount} playlists (${result.errors.length} warning${result.errors.length === 1 ? '' : 's'}).`
        );
      } else {
        showNotice(
          `Synced ${result.playlistCount} playlists (${result.tracksSynced} tracks).`
        );
      }
      haptics.confirm();
    } catch {
      showNotice('Could not sync playlists right now.');
      haptics.reject();
    } finally {
      setSyncMode(null);
      setSyncProgress(null);
    }
  }, [ensureSignedInForSync, haptics, showNotice, syncMode]);

  const patchConfig = useCallback(async (patch: Partial<ScrobbleConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
    const next = await updateScrobbleConfig(patch);
    setConfig(next);
  }, []);

  const handleFlushQueue = useCallback(async () => {
    if (flushing) return;
    haptics.click();
    setFlushing(true);
    try {
      const result = await flushPendingScrobbles(config);
      setPendingCount(result.remaining);
      showNotice(
        result.flushed > 0
          ? `Flushed ${result.flushed} scrobble${result.flushed === 1 ? '' : 's'} (${result.remaining} left).`
          : `Queue checked (${result.remaining} pending).`
      );
      haptics.confirm();
    } catch {
      showNotice('Could not flush retry queue right now.');
    } finally {
      setFlushing(false);
    }
  }, [config, flushing, haptics, showNotice]);

  const handleValidateListenBrainz = useCallback(async () => {
    if (validatingLb || !config.listenBrainzToken.trim()) return;
    haptics.click();
    setValidatingLb(true);
    try {
      const res = await validateListenBrainzToken(config.listenBrainzToken);
      if (res.valid) {
        await patchConfig({ listenBrainzUsername: res.username ?? '' });
        showNotice(`Verified ListenBrainz user: ${res.username ?? 'OK'}`);
        haptics.confirm();
      } else {
        showNotice('Invalid ListenBrainz user token.');
        haptics.reject();
      }
    } finally {
      setValidatingLb(false);
    }
  }, [config.listenBrainzToken, haptics, patchConfig, showNotice, validatingLb]);

  const appVersion = getDisplayAppVersion();
  const cloudReady = cloudDbConfigured || CLOUD_DB_CONFIG.configured;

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
              Integrations & Sync
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              YouTube Music sync, scrobbling & queue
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
              backgroundColor={hexToRgba(palette.primary, 0.16)}
              borderColor={hexToRgba(palette.primary, 0.4)}
              style={styles.noticeCard}
            >
              <CheckCircle2 size={16} color={palette.primary} />
              <Text style={[styles.noticeText, { color: palette.onSurface }]}>
                {notice}
              </Text>
            </YumaGlassCard>
          ) : null}

          {/* YouTube Music Direct Sync */}
          <View style={styles.section}>
            <SectionHeader
              title="YouTube Music Direct Sync"
              subtitle="Direct library, likes & playlist sync"
            />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title={
                  isSignedIn && activeAccount
                    ? activeAccount.name
                    : isGuest
                      ? 'Guest Mode Active'
                      : 'Sign in to YouTube Music'
                }
                description={
                  isSignedIn && activeAccount
                    ? activeAccount.channelHandle ||
                      activeAccount.email ||
                      'Connected account'
                    : 'Tap to connect your YouTube Music account'
                }
                icon={
                  isSignedIn && activeAccount ? (
                    <UserCheck size={20} color={palette.primary} />
                  ) : (
                    <LogIn size={20} color={palette.primary} />
                  )
                }
                badge={isSignedIn && activeAccount ? 'Signed In' : undefined}
                showChevron
                onPress={() => {
                  haptics.click();
                  router.push('/login');
                }}
              />

              <YumaPreferenceRow
                title="Last Sync"
                description={
                  lastSync
                    ? `${formatSyncTimestamp(lastSync.syncedAt)} • ${lastSync.likedCount} likes • ${lastSync.playlistCount} playlists${
                        lastSync.errors.length > 0
                          ? ` • ${lastSync.errors.length} warning${lastSync.errors.length === 1 ? '' : 's'}`
                          : ''
                      }`
                    : 'Not synced yet'
                }
                icon={<Clock size={20} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
              />

              {syncMode !== null ? (
                <YumaGlassCard style={styles.syncProgressCard}>
                  <View style={styles.syncProgressTop}>
                    <YumaArcLoader size="sm" color={palette.primary} />
                    <Text
                      numberOfLines={1}
                      style={[styles.syncProgressText, { color: palette.onSurface }]}
                    >
                      {syncProgress?.step ?? 'Syncing...'}
                    </Text>
                    {syncProgress && syncProgress.total > 0 ? (
                      <Text
                        style={[
                          styles.syncProgressCount,
                          { color: palette.onSurfaceVariant },
                        ]}
                      >
                        {syncProgress.completed}/{syncProgress.total}
                      </Text>
                    ) : null}
                  </View>
                  <View
                    style={[
                      styles.syncTrack,
                      { backgroundColor: hexToRgba(palette.primary, 0.16) },
                    ]}
                  >
                    <View
                      style={[
                        styles.syncFill,
                        {
                          backgroundColor: palette.primary,
                          width:
                            syncProgress && syncProgress.total > 0
                              ? `${Math.max(
                                  8,
                                  Math.min(
                                    100,
                                    Math.round(
                                      (syncProgress.completed / syncProgress.total) * 100
                                    )
                                  )
                                )}%`
                              : '25%',
                        },
                      ]}
                    />
                  </View>
                </YumaGlassCard>
              ) : null}

              <YumaPreferenceRow
                title={syncMode === 'all' ? 'Syncing All...' : 'Sync All Now'}
                description="Refresh Liked Music and all saved playlists"
                icon={<RefreshCw size={20} color={palette.primary} />}
                trailing={
                  syncMode === 'all' ? (
                    <YumaArcLoader size="sm" color={palette.primary} />
                  ) : undefined
                }
                disabled={syncMode !== null}
                showChevron={syncMode !== 'all'}
                onPress={() => void handleSyncAll()}
              />

              <YumaPreferenceRow
                title={
                  syncMode === 'liked' ? 'Syncing Liked Songs...' : 'Sync Liked Songs'
                }
                description="Preserve offline & local tracks in SQLite"
                icon={<Heart size={20} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                trailing={
                  syncMode === 'liked' ? (
                    <YumaArcLoader size="sm" color={palette.secondary} />
                  ) : undefined
                }
                disabled={syncMode !== null}
                showChevron={syncMode !== 'liked'}
                onPress={() => void handleSyncLikes()}
              />

              <YumaPreferenceRow
                title={
                  syncMode === 'playlists' ? 'Syncing Playlists...' : 'Sync Playlists'
                }
                description="Match & update YouTube Music library playlists"
                icon={<ListMusic size={20} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                trailing={
                  syncMode === 'playlists' ? (
                    <YumaArcLoader size="sm" color={palette.tertiary} />
                  ) : undefined
                }
                disabled={syncMode !== null}
                showChevron={syncMode !== 'playlists'}
                onPress={() => void handleSyncPlaylists()}
              />
            </YumaSegmentGroup>
          </View>

          {/* Scrobbling */}
          <View style={styles.section}>
            <SectionHeader
              title="Scrobbling"
              subtitle="Track listening history across services"
            />
            <YumaSegmentGroup>
              {/* Last.fm */}
              <YumaSwitchRow
                title="Last.fm"
                description={
                  config.lastFmUsername
                    ? `Signed in as ${config.lastFmUsername}`
                    : 'Submit plays & Now Playing status'
                }
                icon={<Radio size={22} color={palette.primary} />}
                checked={config.lastFmEnabled}
                onCheckedChange={(checked) => void patchConfig({ lastFmEnabled: checked })}
              />
              {config.lastFmEnabled ? (
                <YumaGlassCard style={styles.disclosurePanel}>
                  <TextInput
                    value={config.lastFmApiKey}
                    onChangeText={(v) => void patchConfig({ lastFmApiKey: v })}
                    placeholder="Last.fm API Key"
                    placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.textInput,
                      {
                        color: palette.onSurface,
                        borderColor: palette.outlineVariant,
                        backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                      },
                    ]}
                  />
                  <TextInput
                    value={config.lastFmSecret}
                    onChangeText={(v) => void patchConfig({ lastFmSecret: v })}
                    placeholder="Last.fm Shared Secret"
                    placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.textInput,
                      {
                        color: palette.onSurface,
                        borderColor: palette.outlineVariant,
                        backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                      },
                    ]}
                  />
                  <TextInput
                    value={config.lastFmSessionKey}
                    onChangeText={(v) => void patchConfig({ lastFmSessionKey: v })}
                    placeholder="Session Key"
                    placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.textInput,
                      {
                        color: palette.onSurface,
                        borderColor: palette.outlineVariant,
                        backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                      },
                    ]}
                  />
                </YumaGlassCard>
              ) : null}

              {/* Libre.fm */}
              <YumaSwitchRow
                title="Libre.fm"
                description={
                  config.libreFmUsername
                    ? `Signed in as ${config.libreFmUsername}`
                    : 'Open-source Audioscrobbler compatible'
                }
                icon={<Activity size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={config.libreFmEnabled}
                onCheckedChange={(checked) => void patchConfig({ libreFmEnabled: checked })}
              />
              {config.libreFmEnabled ? (
                <YumaGlassCard style={styles.disclosurePanel}>
                  <TextInput
                    value={config.libreFmUsername}
                    onChangeText={(v) => void patchConfig({ libreFmUsername: v })}
                    placeholder="Libre.fm Username"
                    placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.textInput,
                      {
                        color: palette.onSurface,
                        borderColor: palette.outlineVariant,
                        backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                      },
                    ]}
                  />
                  <TextInput
                    value={config.libreFmSessionKey}
                    onChangeText={(v) => void patchConfig({ libreFmSessionKey: v })}
                    placeholder="Libre.fm Session Key"
                    placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.textInput,
                      {
                        color: palette.onSurface,
                        borderColor: palette.outlineVariant,
                        backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                      },
                    ]}
                  />
                </YumaGlassCard>
              ) : null}

              {/* ListenBrainz */}
              <YumaSwitchRow
                title="ListenBrainz"
                description={
                  config.listenBrainzUsername
                    ? `Verified: ${config.listenBrainzUsername}`
                    : 'Submit listens with your personal user token'
                }
                icon={<Headphones size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={config.listenBrainzEnabled}
                onCheckedChange={(checked) =>
                  void patchConfig({ listenBrainzEnabled: checked })
                }
              />
              {config.listenBrainzEnabled ? (
                <YumaGlassCard style={styles.disclosurePanel}>
                  <TextInput
                    value={config.listenBrainzToken}
                    onChangeText={(v) => void patchConfig({ listenBrainzToken: v })}
                    placeholder="ListenBrainz User Token"
                    placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.textInput,
                      {
                        color: palette.onSurface,
                        borderColor: palette.outlineVariant,
                        backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.65),
                      },
                    ]}
                  />
                  <YumaPressable
                    disabled={validatingLb || !config.listenBrainzToken.trim()}
                    onPress={() => void handleValidateListenBrainz()}
                    style={[
                      styles.smallBtn,
                      {
                        backgroundColor: hexToRgba(palette.tertiary, 0.18),
                        opacity: config.listenBrainzToken.trim() ? 1 : 0.5,
                      },
                    ]}
                  >
                    {validatingLb ? (
                      <YumaArcLoader size="sm" color={palette.tertiary} />
                    ) : (
                      <>
                        <ShieldCheck size={16} color={palette.tertiary} />
                        <Text style={[styles.smallBtnText, { color: palette.tertiary }]}>
                          Validate Token
                        </Text>
                      </>
                    )}
                  </YumaPressable>
                </YumaGlassCard>
              ) : null}

              {/* Threshold Slider */}
              <YumaGlassCard style={styles.sliderCard}>
                <View style={styles.sliderHeader}>
                  <Text style={[styles.sliderTitle, { color: palette.onSurface }]}>
                    Scrobble Threshold
                  </Text>
                  <Text style={[styles.sliderValue, { color: palette.primary }]}>
                    {config.scrobblePercent}%
                  </Text>
                </View>
                <YumaElasticSlider
                  value={config.scrobblePercent}
                  min={20}
                  max={90}
                  onValueChange={(v) =>
                    void patchConfig({ scrobblePercent: Math.round(v) })
                  }
                />
              </YumaGlassCard>

              {/* Flush Retry Queue */}
              <YumaPreferenceRow
                title={flushing ? 'Flushing Queue...' : 'Flush Retry Queue'}
                description={`${pendingCount} offline scrobble${pendingCount === 1 ? '' : 's'} queued`}
                icon={<RefreshCw size={20} color={palette.primary} />}
                trailing={
                  flushing ? <YumaArcLoader size="sm" color={palette.primary} /> : undefined
                }
                showChevron={!flushing}
                onPress={() => void handleFlushQueue()}
              />
            </YumaSegmentGroup>
          </View>

          {/* Optional External Cloud DB */}
          <View style={styles.section}>
            <SectionHeader title="Optional External Cloud DB" />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title={cloudReady ? 'Cloud DB Connected' : 'Local-First SQLite + YTM Sync'}
                description={
                  cloudReady
                    ? `Syncing via ${CLOUD_DB_CONFIG.provider ?? 'configured provider'}`
                    : 'Just like YumaPlayer — plug in external cloud DB anytime via CLOUD_DB_CONFIG'
                }
                icon={<Cloud size={20} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
              />
            </YumaSegmentGroup>
          </View>

          {/* About Shorty */}
          <View style={styles.section}>
            <SectionHeader title="About Shorty" />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title={`Shorty v${appVersion}`}
                description="Expo SDK 58 • YDS 2.2 • Local-first multi-engine player"
                icon={<Info size={22} color={palette.primary} />}
              />
              <YumaPreferenceRow
                title="Inspiration & Credits"
                description="Crafted with inspiration from YumaPlayer, Shorty & Sonorus"
                icon={<Heart size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
              />
            </YumaSegmentGroup>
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
  disclosurePanel: { padding: Spacing.md, gap: Spacing.sm },
  textInput: {
    height: 44,
    borderRadius: Radius.sm,
    borderWidth: 0.75,
    paddingHorizontal: Spacing.sm + 4,
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
  },
  smallBtn: {
    height: 40,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  smallBtnText: { fontFamily: FontFamily.semibold, fontSize: 13 },
  sliderCard: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 6,
    gap: 4,
  },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sliderTitle: { fontFamily: FontFamily.bold, fontSize: 15 },
  sliderValue: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  syncProgressCard: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 4,
    gap: Spacing.xs + 2,
  },
  syncProgressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  syncProgressText: {
    flex: 1,
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  syncProgressCount: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  syncTrack: {
    height: 4,
    borderRadius: Radius.pill,
    overflow: 'hidden',
  },
  syncFill: {
    height: '100%',
    borderRadius: Radius.pill,
  },
});
