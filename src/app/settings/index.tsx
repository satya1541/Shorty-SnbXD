import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import * as Updates from 'expo-updates';
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  BarChart3,
  Bug,
  CheckCircle2,
  ChevronRight,
  Database,
  Download,
  LayoutGrid,
  Link2,
  List,
  Palette,
  Play,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Subtitles,
  UserRound,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaArcLoader,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
} from '@/components/yds';
import { getDisplayAppVersion } from '@/constants/version';
import { checkForApkUpdate } from '@/services/apkUpdate';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import {
  hydratePlaybackDebugEnabled,
  isPlaybackDebugEnabled,
  subscribePlaybackDebugEnabled,
} from '@/services/diagnostics/playbackDebugLog';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

interface BentoTileProps {
  title: string;
  description: string;
  icon: React.ReactNode;
  watermark: React.ReactNode;
  iconBg: string;
  badge?: string;
  half?: boolean;
  onPress: () => void;
}

function SettingsBentoTile({
  title,
  description,
  icon,
  watermark,
  iconBg,
  badge,
  half = false,
  onPress,
}: BentoTileProps) {
  const { palette } = useTheme();
  return (
    <YumaPressable
      onPress={onPress}
      pressedScale={0.97}
      style={[
        styles.bentoTile,
        half ? styles.bentoHalf : styles.bentoFull,
        {
          backgroundColor: palette.surfaceContainer,
          borderColor: palette.glassBorder,
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      {/* Large faded diagonal watermark icon bottom-right (video 03:55–04:05) */}
      <View pointerEvents="none" style={styles.bentoWatermark}>
        {watermark}
      </View>

      <View style={styles.bentoTopRow}>
        <View style={[styles.bentoIconWrap, { backgroundColor: iconBg }]}>{icon}</View>
        {badge ? (
          <View style={[styles.bentoBadge, { backgroundColor: hexToRgba(palette.primary, 0.2) }]}>
            <Text style={[styles.bentoBadgeText, { color: palette.primary }]}>{badge}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.bentoTextWrap}>
        <Text numberOfLines={1} style={[styles.bentoTitle, { color: palette.onSurface }]}>
          {title}
        </Text>
        <Text
          numberOfLines={2}
          style={[styles.bentoDesc, { color: palette.onSurfaceVariant }]}
        >
          {description}
        </Text>
      </View>
    </YumaPressable>
  );
}

type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'unavailable'
  | 'error';

export default function SettingsIndexScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { activeAccount, isSignedIn } = useAuth();
  const { isTablet, isLargeTablet } = useTabletLayout();
  const tabletColumnStyle = isTablet
    ? { maxWidth: isLargeTablet ? 760 : 680, width: '100%' as const, alignSelf: 'center' as const }
    : null;
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle');
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [debugOn, setDebugOn] = useState<boolean>(() => isPlaybackDebugEnabled());
  const [apkChecking, setApkChecking] = useState(false);
  const [apkHint, setApkHint] = useState<string>('Download new native APK from api.sevennova.in');
  const currentYear = new Date().getFullYear();

  useEffect(() => {
    void hydratePlaybackDebugEnabled().then(setDebugOn);
    return subscribePlaybackDebugEnabled(setDebugOn);
  }, []);

  const appVersion = getDisplayAppVersion();
  const channelLabel = Updates.channel ? ` · ${Updates.channel}` : '';

  const handleCheckApkUpdate = useCallback(async () => {
    if (apkChecking) return;
    haptics.click();
    setApkChecking(true);
    setApkHint('Checking api.sevennova.in…');
    try {
      const res = await checkForApkUpdate({ force: true, openModalIfAvailable: true });
      if (res.status === 'update-available' && res.release) {
        setApkHint(`Update v${res.release.version} available`);
        haptics.confirm();
      } else if (res.status === 'up-to-date') {
        setApkHint(res.message ?? `Up to date (v${appVersion})`);
      } else if (res.status === 'skipped') {
        setApkHint('APK updates are Android only');
      } else {
        setApkHint(res.message ?? 'Could not reach update server');
      }
    } finally {
      setApkChecking(false);
    }
  }, [apkChecking, appVersion, haptics]);

  const handleUpdatePress = useCallback(async () => {
    if (updateStatus === 'checking' || updateStatus === 'downloading') return;
    haptics.click();

    if (updateStatus === 'ready') {
      try {
        await Updates.reloadAsync();
      } catch {
        setUpdateStatus('error');
        setUpdateMessage('Could not restart app. Reopen Shorty manually.');
      }
      return;
    }

    if (updateStatus === 'available') {
      setUpdateStatus('downloading');
      setUpdateMessage('Downloading latest update...');
      try {
        const fetched = await Updates.fetchUpdateAsync();
        if (fetched.isNew) {
          haptics.confirm();
          setUpdateStatus('ready');
          setUpdateMessage('Tap Restart to apply the update.');
        } else {
          setUpdateStatus('up-to-date');
          setUpdateMessage(`You're on the latest v${appVersion}${channelLabel}.`);
        }
      } catch {
        setUpdateStatus('error');
        setUpdateMessage('Download failed. Check your connection.');
      }
      return;
    }

    if (__DEV__ || !Updates.isEnabled) {
      setUpdateStatus('unavailable');
      setUpdateMessage('OTA updates work only in installed APK builds.');
      return;
    }

    setUpdateStatus('checking');
    setUpdateMessage('Checking for updates...');
    try {
      const result = await Updates.checkForUpdateAsync();
      if (result.isAvailable) {
        haptics.confirm();
        setUpdateStatus('available');
        setUpdateMessage('New update ready to download.');
      } else {
        setUpdateStatus('up-to-date');
        setUpdateMessage(`You're on the latest v${appVersion}${channelLabel}.`);
      }
    } catch {
      setUpdateStatus('error');
      setUpdateMessage('Could not check. Please try again.');
    }
  }, [appVersion, channelLabel, haptics, updateStatus]);

  const open = (path: Parameters<typeof router.push>[0]) => {
    haptics.click();
    router.push(path);
  };

  const isUpdateBusy =
    updateStatus === 'checking' || updateStatus === 'downloading';
  const updateTitle =
    updateStatus === 'checking'
      ? 'Checking for updates…'
      : updateStatus === 'downloading'
        ? 'Downloading update…'
        : updateStatus === 'available'
          ? 'Update available'
          : updateStatus === 'ready'
            ? 'Update ready'
            : updateStatus === 'up-to-date'
              ? 'Up to date'
              : updateStatus === 'unavailable'
                ? 'Updates unavailable'
                : updateStatus === 'error'
                  ? 'Update check failed'
                  : 'Check for updates';
  const updateSub =
    updateMessage ?? `Shorty v${appVersion}${channelLabel}`;
  const updateActionLabel =
    updateStatus === 'available'
      ? 'Download'
      : updateStatus === 'ready'
        ? 'Restart'
        : updateStatus === 'error'
          ? 'Retry'
          : updateStatus === 'checking' || updateStatus === 'downloading'
            ? null
            : 'Check';

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Header with List / Grid Bento Toggle (matches video 03:55–04:05) */}
        <View style={[styles.topBar, tabletColumnStyle]}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/');
            }}
            style={[styles.iconButton, { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder }]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.topTitleWrap}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>Settings</Text>
          </View>

          <View
            style={[
              styles.modeSwitch,
              {
                backgroundColor: palette.surfaceContainer,
                borderColor: palette.glassBorder,
              },
            ]}
          >
            <YumaPressable
              onPress={() => {
                haptics.segmentTick();
                setViewMode('list');
              }}
              style={[
                styles.modeBtn,
                viewMode === 'list'
                  ? { backgroundColor: hexToRgba(palette.primary, 0.24) }
                  : null,
              ]}
              accessibilityLabel="List view"
            >
              <List
                size={16}
                color={viewMode === 'list' ? palette.primary : palette.onSurfaceVariant}
              />
            </YumaPressable>
            <YumaPressable
              onPress={() => {
                haptics.segmentTick();
                setViewMode('grid');
              }}
              style={[
                styles.modeBtn,
                viewMode === 'grid'
                  ? { backgroundColor: hexToRgba(palette.primary, 0.24) }
                  : null,
              ]}
              accessibilityLabel="Grid view"
            >
              <LayoutGrid
                size={16}
                color={viewMode === 'grid' ? palette.primary : palette.onSurfaceVariant}
              />
            </YumaPressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[styles.scrollContent, tabletColumnStyle]}
          showsVerticalScrollIndicator={false}
        >
          {/* Check for Updates Card (top of Settings) */}
          <YumaPressable
            onPress={() => {
              void handleUpdatePress();
            }}
            disabled={isUpdateBusy}
            pressedScale={0.98}
            accessibilityRole="button"
            accessibilityLabel={updateTitle}
          >
            <YumaGlassCard borderRadius={22} style={styles.updateCard}>
              <View
                style={[
                  styles.updateIconWrap,
                  {
                    backgroundColor:
                      updateStatus === 'ready' || updateStatus === 'up-to-date'
                        ? hexToRgba('#34D399', 0.16)
                        : updateStatus === 'error'
                          ? hexToRgba('#F87171', 0.16)
                          : hexToRgba(palette.primary, 0.16),
                  },
                ]}
              >
                {isUpdateBusy ? (
                  <YumaArcLoader size={18} color={palette.primary} />
                ) : updateStatus === 'up-to-date' ? (
                  <CheckCircle2 size={18} color="#34D399" />
                ) : updateStatus === 'available' ? (
                  <Download size={18} color={palette.primary} />
                ) : updateStatus === 'ready' ? (
                  <RotateCcw size={18} color="#34D399" />
                ) : updateStatus === 'error' ? (
                  <AlertCircle size={18} color="#F87171" />
                ) : (
                  <RefreshCw size={18} color={palette.primary} />
                )}
              </View>
              <View style={styles.updateTextWrap}>
                <Text
                  numberOfLines={1}
                  style={[styles.updateTitle, { color: palette.onSurface }]}
                >
                  {updateTitle}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.updateSub, { color: palette.onSurfaceVariant }]}
                >
                  {updateSub}
                </Text>
              </View>
              {updateActionLabel ? (
                <View
                  style={[
                    styles.updatePill,
                    {
                      backgroundColor:
                        updateStatus === 'ready'
                          ? '#34D399'
                          : updateStatus === 'available'
                            ? palette.primary
                            : hexToRgba(palette.primary, 0.18),
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.updatePillText,
                      {
                        color:
                          updateStatus === 'ready'
                            ? '#062016'
                            : updateStatus === 'available'
                              ? palette.onPrimary
                              : palette.primary,
                      },
                    ]}
                  >
                    {updateActionLabel}
                  </Text>
                </View>
              ) : null}
            </YumaGlassCard>
          </YumaPressable>

          {/* Account Hero Banner (video 03:55) */}
          <YumaPressable onPress={() => open('/login')}>
            <YumaGlassCard borderRadius={26} style={styles.accountCard}>
              <View style={[styles.avatarBox, { backgroundColor: hexToRgba(palette.primary, 0.22) }]}>
                {isSignedIn && activeAccount?.avatarUrl ? (
                  <Image
                    source={{ uri: activeAccount.avatarUrl }}
                    style={styles.avatarImage}
                    contentFit="cover"
                  />
                ) : activeAccount?.name ? (
                  <Text style={[styles.avatarLetter, { color: palette.primary }]}>
                    {activeAccount.name.charAt(0).toUpperCase()}
                  </Text>
                ) : (
                  <UserRound size={26} color={palette.primary} />
                )}
              </View>
              <View style={styles.accountTextWrap}>
                <Text numberOfLines={1} style={[styles.accountName, { color: palette.onSurface }]}>
                  {isSignedIn && activeAccount ? activeAccount.name : 'Guest Session'}
                </Text>
                <Text numberOfLines={1} style={[styles.accountSub, { color: palette.onSurfaceVariant }]}>
                  {isSignedIn && activeAccount
                    ? activeAccount.email || activeAccount.channelHandle || 'YouTube Music connected'
                    : 'Tap to connect YouTube Music & sync library'}
                </Text>
              </View>
              <ChevronRight size={20} color={palette.onSurfaceVariant} />
            </YumaGlassCard>
          </YumaPressable>

          {/* Recap Banner (shown only when logged in) */}
          {isSignedIn && activeAccount ? (
            <YumaPressable
              onPress={() => open('/recap')}
              pressedScale={0.97}
              style={[
                styles.recapBanner,
                { borderColor: hexToRgba(palette.primary, 0.35) },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Open your ${currentYear} Recap`}
            >
              <LinearGradient
                colors={[
                  hexToRgba(palette.primary, 0.32),
                  hexToRgba(palette.secondary, 0.2),
                  hexToRgba(palette.surfaceContainerHigh, 0.94),
                ]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.recapLeft}>
                <View
                  style={[
                    styles.recapIconBadge,
                    { backgroundColor: hexToRgba(palette.primary, 0.22) },
                  ]}
                >
                  <BarChart3 size={20} color={palette.primary} />
                </View>
                <View style={styles.recapText}>
                  <Text style={[styles.recapTitle, { color: palette.onSurface }]}>
                    Your {currentYear} Recap
                  </Text>
                  <Text style={[styles.recapSub, { color: palette.onSurfaceVariant }]}>
                    Top tracks, artists, minutes & story cards
                  </Text>
                </View>
              </View>
              <View style={[styles.recapPlay, { backgroundColor: palette.primary }]}>
                <Play size={15} color={palette.onPrimary} fill={palette.onPrimary} />
              </View>
            </YumaPressable>
          ) : null}

          <YumaPressable
            onPress={() => open('/stats' as Href)}
            pressedScale={0.98}
            accessibilityRole="button"
            accessibilityLabel="Open Listening Stats"
          >
            <YumaGlassCard borderRadius={26} style={styles.accountCard}>
              <View
                style={[
                  styles.avatarBox,
                  { backgroundColor: hexToRgba(palette.secondary, 0.18) },
                ]}
              >
                <BarChart3 size={22} color={palette.secondary} />
              </View>
              <View style={styles.accountTextWrap}>
                <Text numberOfLines={1} style={[styles.accountName, { color: palette.onSurface }]}>
                  Listening Stats
                </Text>
                <Text numberOfLines={1} style={[styles.accountSub, { color: palette.onSurfaceVariant }]}>
                  Artist share, weekly activity & daily rhythm
                </Text>
              </View>
              <ChevronRight size={20} color={palette.onSurfaceVariant} />
            </YumaGlassCard>
          </YumaPressable>

          {viewMode === 'grid' ? (
            <>
              <View style={styles.bentoSection}>
                <Text style={[styles.groupLabel, { color: palette.onSurfaceVariant }]}>
                  ACCOUNT & INTEGRATIONS
                </Text>
                <SettingsBentoTile
                  title="Integrations & Sync"
                  description="YouTube Music library, likes & playlists"
                  icon={<Link2 size={20} color={palette.primary} />}
                  iconBg={hexToRgba(palette.primary, 0.16)}
                  watermark={<Link2 size={76} color={hexToRgba(palette.onSurface, 0.06)} />}
                  onPress={() => open('/settings/integrations')}
                />
              </View>

              <View style={styles.bentoSection}>
                <Text style={[styles.groupLabel, { color: palette.onSurfaceVariant }]}>
                  INTERFACE & APPEARANCE
                </Text>
                <SettingsBentoTile
                  title="Appearance"
                  description="Theme, OLED, ambient backgrounds & motion"
                  icon={<Palette size={20} color={palette.tertiary} />}
                  iconBg={hexToRgba(palette.tertiary, 0.16)}
                  watermark={<Palette size={76} color={hexToRgba(palette.onSurface, 0.06)} />}
                  onPress={() => open('/settings/appearance')}
                />
                <SettingsBentoTile
                  title="Lyrics"
                  description="Timing, romanization & live provider status"
                  icon={<Subtitles size={20} color={palette.primary} />}
                  iconBg={hexToRgba(palette.primary, 0.16)}
                  watermark={<Subtitles size={76} color={hexToRgba(palette.onSurface, 0.06)} />}
                  onPress={() => open('/settings/lyrics')}
                />
              </View>

              <View style={styles.bentoSection}>
                <Text style={[styles.groupLabel, { color: palette.onSurfaceVariant }]}>
                  PLAYER & CONTENT
                </Text>
                <SettingsBentoTile
                  title="Player and audio"
                  description="Lossless quality, gapless, automix & SponsorBlock"
                  icon={<PlayCircle size={20} color={palette.secondary} />}
                  iconBg={hexToRgba(palette.secondary, 0.16)}
                  watermark={<PlayCircle size={76} color={hexToRgba(palette.onSurface, 0.06)} />}
                  onPress={() => open('/settings/playback')}
                />
                <View style={styles.bentoRow}>
                  <SettingsBentoTile
                    half
                    title="Audio Lab"
                    description="Monochrome FLAC & output"
                    badge="RAW"
                    icon={<AudioLines size={18} color={palette.primary} />}
                    iconBg={hexToRgba(palette.primary, 0.16)}
                    watermark={<AudioLines size={64} color={hexToRgba(palette.onSurface, 0.06)} />}
                    onPress={() => open('/settings/audiolab')}
                  />
                  <SettingsBentoTile
                    half
                    title="Storage & Backup"
                    description="Scan, downloads & backup"
                    icon={<Database size={18} color={palette.secondary} />}
                    iconBg={hexToRgba(palette.secondary, 0.16)}
                    watermark={<Database size={64} color={hexToRgba(palette.onSurface, 0.06)} />}
                    onPress={() => open('/settings/storage')}
                  />
                </View>
              </View>
            </>
          ) : (
            <>
              <View style={styles.section}>
                <SectionHeader title="Sound & Playback" />
                <YumaSegmentGroup>
                  <YumaPreferenceRow
                    title="AudioLab & Lossless"
                    description="Monochrome FLAC & bit-perfect output routing"
                    icon={<AudioLines size={22} color={palette.primary} />}
                    showChevron
                    badge="Raw"
                    onPress={() => open('/settings/audiolab')}
                  />
                  <YumaPreferenceRow
                    title="Playback & Queue"
                    description="Lossless quality, gapless, automix & SponsorBlock"
                    icon={<PlayCircle size={22} color={palette.secondary} />}
                    iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                    showChevron
                    onPress={() => open('/settings/playback')}
                  />
                </YumaSegmentGroup>
              </View>

              <View style={styles.section}>
                <SectionHeader title="Experience & Lyrics" />
                <YumaSegmentGroup>
                  <YumaPreferenceRow
                    title="Appearance & Motion"
                    description="Theme, OLED, ambient backgrounds & motion"
                    icon={<Palette size={22} color={palette.tertiary} />}
                    iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                    showChevron
                    onPress={() => open('/settings/appearance')}
                  />
                  <YumaPreferenceRow
                    title="Lyrics"
                    description="Timing, romanization & live provider status"
                    icon={<Subtitles size={22} color={palette.primary} />}
                    showChevron
                    onPress={() => open('/settings/lyrics')}
                  />
                </YumaSegmentGroup>
              </View>

              <View style={styles.section}>
                <SectionHeader title="Library & Connections" />
                <YumaSegmentGroup>
                  <YumaPreferenceRow
                    title="Storage & Import"
                    description="Local scan, downloads, backup & playlist import"
                    icon={<Database size={22} color={palette.secondary} />}
                    iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                    showChevron
                    onPress={() => open('/settings/storage')}
                  />
                  <YumaPreferenceRow
                    title="Integrations & Sync"
                    description="YouTube Music library, likes & playlists"
                    icon={<Link2 size={22} color={palette.tertiary} />}
                    iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                    showChevron
                    onPress={() => open('/settings/integrations')}
                  />
                </YumaSegmentGroup>
              </View>
            </>
          )}

          <View style={styles.section}>
            <SectionHeader title="App & Diagnostics" />
            <YumaSegmentGroup>
              <YumaPreferenceRow
                title="Check for APK Update"
                description={apkHint}
                badge={apkChecking ? '…' : 'APK'}
                icon={<Download size={20} color={palette.primary} />}
                iconBackgroundColor={hexToRgba(palette.primary, 0.14)}
                showChevron
                onPress={() => {
                  void handleCheckApkUpdate();
                }}
              />
              <YumaPreferenceRow
                title="Playback Debug Logs"
                description="Toggle recording & export .json report"
                badge={debugOn ? 'ON' : 'OFF'}
                icon={<Bug size={20} color={debugOn ? '#34D399' : palette.onSurfaceVariant} />}
                iconBackgroundColor={
                  debugOn ? hexToRgba('#34D399', 0.16) : hexToRgba(palette.onSurface, 0.08)
                }
                showChevron
                onPress={() => open('/settings/debug' as Href)}
              />
            </YumaSegmentGroup>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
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
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitleWrap: {
    flex: 1,
  },
  topTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 26,
    lineHeight: 31,
  },
  modeSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    gap: 2,
  },
  modeBtn: {
    width: 34,
    height: 30,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: 160,
    gap: Spacing.md + 2,
  },
  updateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    gap: 12,
  },
  updateIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateTextWrap: {
    flex: 1,
    gap: 1,
  },
  updateTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 14.5,
    lineHeight: 19,
  },
  updateSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  updatePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.pill,
  },
  updatePillText: {
    fontFamily: FontFamily.bold,
    fontSize: 12,
    lineHeight: 15,
  },
  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  avatarBox: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 58,
    height: 58,
  },
  avatarLetter: {
    fontFamily: FontFamily.bold,
    fontSize: 24,
  },
  accountTextWrap: {
    flex: 1,
    gap: 2,
  },
  accountName: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
  },
  accountSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
  },
  groupLabel: {
    fontFamily: FontFamily.bold,
    fontSize: 11,
    letterSpacing: 0.8,
    marginLeft: 4,
    marginBottom: 4,
  },
  bentoSection: {
    gap: 10,
  },
  bentoRow: {
    flexDirection: 'row',
    gap: 10,
  },
  bentoTile: {
    borderRadius: 24,
    borderWidth: 0.5,
    padding: 16,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'space-between',
    gap: 12,
  },
  bentoFull: {
    width: '100%',
    minHeight: 104,
  },
  bentoHalf: {
    flex: 1,
    minHeight: 132,
  },
  bentoWatermark: {
    position: 'absolute',
    right: -12,
    bottom: -14,
    transform: [{ rotate: '-14deg' }],
  },
  bentoTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bentoIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bentoBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.pill,
  },
  bentoBadgeText: {
    fontFamily: FontFamily.bold,
    fontSize: 9.5,
    letterSpacing: 0.4,
  },
  bentoTextWrap: {
    gap: 2,
    maxWidth: '88%',
  },
  bentoTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    lineHeight: 20,
  },
  bentoDesc: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  section: {
    gap: Spacing.sm,
  },
  recapBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.md,
    borderRadius: 22,
    borderWidth: 0.5,
    overflow: 'hidden',
    gap: Spacing.sm,
  },
  recapLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 4,
  },
  recapIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  recapText: {
    flex: 1,
    gap: 2,
  },
  recapTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    lineHeight: 21,
  },
  recapSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 16,
  },
  recapPlay: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
  },
});
