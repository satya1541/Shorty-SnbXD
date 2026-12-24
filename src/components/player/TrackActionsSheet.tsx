import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  Ban,
  Check,
  ChevronLeft,
  Disc3,
  Download,
  Gauge,
  Heart,
  ListMusic,
  ListPlus,
  Moon,
  Music2,
  Palette,
  PlaySquare,
  Plus,
  Radio,
  Share2,
  SlidersHorizontal,
  ThumbsDown,
  User,
  Video,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import {
  YumaGlassCard,
  YumaGooSwitch,
  YumaPreferenceRow,
  YumaPressable,
  YumaArcLoader,
  YumaSegmentGroup,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useVideo } from '@/contexts/VideoContext';
import { songDao } from '@/db';
import { resolveStreamForTrack } from '@/services/api';
import { downloadTrackOffline } from '@/services/media';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Motion, Radius, Spacing } from '@/theme/tokens';
import type { Playlist, Track } from '@/types/music';

import { buildTrackShareText, getQualityBadge } from './utils';

/**
 * Root YDS 2.2 segmented Track Actions bottom sheet (NO divider lines).
 * Driven by `trackActionTarget` from `useAudio()`.
 */
export function TrackActionsSheet() {
  const { palette, appearance, updateAppearance, haptics } = useTheme();
  const insets = useSafeAreaInsets();
  const {
    trackActionTarget,
    closeTrackActions,
    currentTrack,
    playNext,
    addToQueue,
    startRadio,
    toggleLikeCurrent,
    toggleDislikeCurrent,
    activeStreamSource,
    playbackSettings,
    audioLab,
  } = useAudio();
  const { switchAudioToVideo } = useVideo();

  const [mountedTrack, setMountedTrack] = useState<Track | null>(null);
  const [playlistMode, setPlaylistMode] = useState(false);
  const [customizeMode, setCustomizeMode] = useState(false);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [addingToId, setAddingToId] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadDone, setDownloadDone] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [likedState, setLikedState] = useState(false);
  const [dislikedState, setDislikedState] = useState(false);

  const translateY = useSharedValue(600);
  const scrimOpacity = useSharedValue(0);

  useEffect(() => {
    if (trackActionTarget) {
      setMountedTrack(trackActionTarget);
      setPlaylistMode(false);
      setCustomizeMode(false);
      setNewPlaylistName('');
      setAddedFeedback(null);
      setDownloadProgress(null);
      setDownloadDone(false);
      setDownloadError(null);
      setLikedState(Boolean(trackActionTarget.liked));
      setDislikedState(Boolean(trackActionTarget.disliked));
      if (appearance.reduceMotion) {
        translateY.value = 0;
        scrimOpacity.value = 1;
      } else {
        translateY.value = withSpring(0, Motion.sheetSpring);
        scrimOpacity.value = withTiming(1, { duration: 220 });
      }
    } else if (mountedTrack) {
      if (appearance.reduceMotion) {
        translateY.value = 600;
        scrimOpacity.value = 0;
        setMountedTrack(null);
      } else {
        scrimOpacity.value = withTiming(0, { duration: 180 });
        translateY.value = withTiming(620, { duration: 220 }, (finished) => {
          if (finished) {
            scheduleOnRN(setMountedTrack, null);
          }
        });
      }
    }
  }, [appearance.reduceMotion, mountedTrack, scrimOpacity, trackActionTarget, translateY]);

  const panDismiss = usePanGesture({
    activeOffsetY: [-9999, 10],
    onUpdate: (e) => {
      'worklet';
      translateY.value = Math.max(0, e.translationY);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 120 || e.velocityY > 850) {
        scheduleOnRN(closeTrackActions);
      } else {
        translateY.value = withSpring(0, Motion.sheetSpring);
      }
    },
  });

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const scrimAnimStyle = useAnimatedStyle(() => ({
    opacity: scrimOpacity.value,
  }));

  const handleClose = useCallback(() => {
    closeTrackActions();
  }, [closeTrackActions]);

  const handlePlayNext = useCallback(() => {
    if (!mountedTrack) return;
    haptics.confirm();
    playNext(mountedTrack);
    closeTrackActions();
  }, [closeTrackActions, haptics, mountedTrack, playNext]);

  const handleAddToQueue = useCallback(() => {
    if (!mountedTrack) return;
    haptics.confirm();
    addToQueue(mountedTrack);
    closeTrackActions();
  }, [addToQueue, closeTrackActions, haptics, mountedTrack]);

  const handleStartRadio = useCallback(() => {
    if (!mountedTrack) return;
    haptics.confirm();
    startRadio(mountedTrack);
    closeTrackActions();
  }, [closeTrackActions, haptics, mountedTrack, startRadio]);

  const handleToggleLike = useCallback(async () => {
    if (!mountedTrack) return;
    haptics.confirm();
    if (currentTrack?.id === mountedTrack.id) {
      toggleLikeCurrent();
      setLikedState((prev) => {
        const next = !prev;
        if (next) setDislikedState(false);
        return next;
      });
    } else {
      try {
        const nextLiked = await songDao.toggleLike(mountedTrack);
        setLikedState(nextLiked);
        if (nextLiked) setDislikedState(false);
      } catch {
        // Non-fatal
      }
    }
  }, [currentTrack?.id, haptics, mountedTrack, toggleLikeCurrent]);

  const handleToggleDislike = useCallback(async () => {
    if (!mountedTrack) return;
    haptics.light();
    if (currentTrack?.id === mountedTrack.id) {
      toggleDislikeCurrent();
      setDislikedState((prev) => {
        const next = !prev;
        if (next) setLikedState(false);
        return next;
      });
    } else {
      try {
        const nextDisliked = await songDao.toggleDislike(mountedTrack);
        setDislikedState(nextDisliked);
        if (nextDisliked) setLikedState(false);
      } catch {
        // Non-fatal
      }
    }
  }, [currentTrack?.id, haptics, mountedTrack, toggleDislikeCurrent]);

  const openPlaylistPicker = useCallback(async () => {
    haptics.click();
    setPlaylistMode(true);
    setLoadingPlaylists(true);
    try {
      const list = await songDao.getPlaylists();
      setPlaylists(list);
    } catch {
      setPlaylists([]);
    } finally {
      setLoadingPlaylists(false);
    }
  }, [haptics]);

  const handleAddToPlaylist = useCallback(
    async (playlist: Playlist) => {
      if (!mountedTrack || addingToId) return;
      setAddingToId(playlist.id);
      haptics.confirm();
      try {
        await songDao.addSongsToPlaylist(playlist.id, [mountedTrack]);
        setAddedFeedback(`Added to ${playlist.name}`);
        setTimeout(() => closeTrackActions(), 650);
      } catch {
        setAddedFeedback('Failed to add track');
      } finally {
        setAddingToId(null);
      }
    },
    [addingToId, closeTrackActions, haptics, mountedTrack]
  );

  const handleCreatePlaylistAndAdd = useCallback(async () => {
    const trimmed = newPlaylistName.trim();
    if (!mountedTrack || !trimmed) return;
    haptics.confirm();
    try {
      const created = await songDao.createPlaylist({ name: trimmed, source: 'custom' });
      await songDao.addSongsToPlaylist(created.id, [mountedTrack]);
      setAddedFeedback(`Created "${created.name}"`);
      setTimeout(() => closeTrackActions(), 650);
    } catch {
      setAddedFeedback('Could not create playlist');
    }
  }, [closeTrackActions, haptics, mountedTrack, newPlaylistName]);

  const handleDownloadOffline = useCallback(async () => {
    if (!mountedTrack || downloadProgress !== null || downloadDone) return;
    haptics.medium();
    setDownloadError(null);
    setDownloadProgress(1);
    try {
      const stream = await resolveStreamForTrack(mountedTrack, {
        preferredQuality: playbackSettings.streamingQuality,
        preferJioSaavn: playbackSettings.preferJioSaavn,
        flacEnabled: audioLab.flacEnabled,
        flacProviderOrder: audioLab.flacProviderOrder,
        monochromeUrl: audioLab.monochromeUrl,
        qobuzAppId: audioLab.qobuzAppId,
        qobuzAppSecret: audioLab.qobuzAppSecret,
        qobuzAuthToken: audioLab.qobuzAuthToken,
        addonUrls: audioLab.addonUrls,
      });
      if (!stream?.url) {
        throw new Error('No stream available');
      }
      await downloadTrackOffline(
        mountedTrack,
        stream.url,
        (progress) => {
          const pct =
            progress.totalBytes > 0
              ? Math.round((progress.bytesWritten / progress.totalBytes) * 100)
              : 50;
          setDownloadProgress(Math.max(1, Math.min(99, pct)));
        },
        stream.headers,
        stream.mimeType
      );
      setDownloadProgress(100);
      setDownloadDone(true);
      haptics.confirm();
    } catch (err) {
      setDownloadProgress(null);
      setDownloadError(err instanceof Error ? err.message : 'Download failed');
      haptics.reject();
    }
  }, [audioLab, downloadDone, downloadProgress, haptics, mountedTrack, playbackSettings]);

  const handleGoToArtist = useCallback(() => {
    if (!mountedTrack) return;
    const primaryArtist = mountedTrack.artists?.[0];
    if (!primaryArtist?.id) return;
    closeTrackActions();
    router.push({
      pathname: '/artist/[id]',
      params: {
        id: primaryArtist.id,
        name: primaryArtist.name,
        source: primaryArtist.source ?? mountedTrack.source,
      },
    });
  }, [closeTrackActions, mountedTrack]);

  const handleGoToAlbum = useCallback(() => {
    if (!mountedTrack?.albumId) return;
    closeTrackActions();
    router.push({
      pathname: '/album/[id]',
      params: {
        id: mountedTrack.albumId,
        title: mountedTrack.albumName ?? '',
        source: mountedTrack.source,
      },
    });
  }, [closeTrackActions, mountedTrack]);

  const handleSwitchToVideo = useCallback(async () => {
    if (!mountedTrack) return;
    haptics.medium();
    closeTrackActions();
    try {
      await switchAudioToVideo(mountedTrack);
      router.push('/video');
    } catch {
      // Video context surfaces errors
    }
  }, [closeTrackActions, haptics, mountedTrack, switchAudioToVideo]);

  const handleBlockArtist = useCallback(async () => {
    if (!mountedTrack) return;
    haptics.reject();
    const artist = mountedTrack.artists?.[0] ?? {
      id: `name:${mountedTrack.artist.toLowerCase()}`,
      name: mountedTrack.artist,
      source: mountedTrack.source,
    };
    try {
      await songDao.blockArtist(artist);
    } catch {
      // Non-fatal
    }
    closeTrackActions();
  }, [closeTrackActions, haptics, mountedTrack]);

  const handleShare = useCallback(async () => {
    if (!mountedTrack) return;
    haptics.click();
    const text = buildTrackShareText(mountedTrack);
    try {
      await Share.share({ message: text });
    } catch {
      await Clipboard.setStringAsync(text).catch(() => {});
    }
    closeTrackActions();
  }, [closeTrackActions, haptics, mountedTrack]);

  if (!mountedTrack) return null;

  const badge = getQualityBadge(
    currentTrack?.id === mountedTrack.id ? activeStreamSource : mountedTrack.source,
    mountedTrack
  );
  const hasArtistRoute = Boolean(mountedTrack.artists?.[0]?.id);
  const hasAlbumRoute = Boolean(mountedTrack.albumId);

  return (
    <Modal
      visible={Boolean(mountedTrack)}
      transparent
      animationType="none"
      onRequestClose={handleClose}
    >
      <View style={styles.root}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: palette.scrim },
            scrimAnimStyle,
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheetContainer,
            {
              backgroundColor: palette.surfaceContainer,
              borderColor: palette.glassBorder,
              paddingBottom: Math.max(insets.bottom, Spacing.md) + 4,
            },
            sheetAnimStyle,
          ]}
        >
          <GestureDetector gesture={panDismiss}>
            <View style={styles.handleArea}>
              <View
                style={[
                  styles.handle,
                  { backgroundColor: hexToRgba(palette.onSurface, 0.28) },
                ]}
              />

              {/* Track Header */}
              <View style={styles.trackHeader}>
                {mountedTrack.thumbnailUrl ? (
                  <Image
                    source={{ uri: mountedTrack.thumbnailUrl }}
                    style={styles.thumb}
                    contentFit="cover"
                  />
                ) : (
                  <View
                    style={[
                      styles.thumbFallback,
                      { backgroundColor: palette.surfaceContainerHigh },
                    ]}
                  >
                    <Music2 size={22} color={palette.onSurfaceVariant} />
                  </View>
                )}

                <View style={styles.trackMeta}>
                  <Text
                    numberOfLines={1}
                    style={[styles.trackTitle, { color: palette.onSurface }]}
                  >
                    {mountedTrack.title}
                  </Text>
                  <View style={styles.trackSubRow}>
                    <Text
                      numberOfLines={1}
                      style={[styles.trackArtist, { color: palette.onSurfaceVariant }]}
                    >
                      {mountedTrack.artist}
                    </Text>
                    <View
                      style={[
                        styles.qualityPill,
                        {
                          backgroundColor: badge.accent
                            ? hexToRgba(palette.primary, 0.2)
                            : hexToRgba(palette.onSurface, 0.1),
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.qualityText,
                          {
                            color: badge.accent
                              ? palette.primary
                              : palette.onSurfaceVariant,
                          },
                        ]}
                      >
                        {badge.label}
                      </Text>
                    </View>
                  </View>
                </View>

                <YumaPressable
                  onPress={handleClose}
                  style={[
                    styles.closeBtn,
                    { backgroundColor: hexToRgba(palette.onSurface, 0.08) },
                  ]}
                  accessibilityLabel="Close menu"
                >
                  <X size={17} color={palette.onSurface} />
                </YumaPressable>
              </View>
            </View>
          </GestureDetector>

          <ScrollView
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
          >
            {customizeMode ? (
              <View style={styles.playlistView}>
                <YumaPressable
                  onPress={() => setCustomizeMode(false)}
                  style={styles.backRow}
                >
                  <ChevronLeft size={18} color={palette.primary} />
                  <Text style={[styles.backText, { color: palette.primary }]}>
                    Customization
                  </Text>
                </YumaPressable>

                <View style={styles.groups}>
                  <YumaGlassCard borderRadius={20} style={styles.customRowCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.customTitle, { color: palette.onSurface }]}>
                        Theme
                      </Text>
                      <Text style={[styles.customSub, { color: palette.onSurfaceVariant }]}>
                        Current: {appearance.showBlurChrome ? 'Blur' : 'Solid'}
                      </Text>
                    </View>
                    <YumaGooSwitch
                      checked={appearance.showBlurChrome}
                      onCheckedChange={(v) => updateAppearance({ showBlurChrome: v })}
                    />
                  </YumaGlassCard>

                  <YumaGlassCard borderRadius={20} style={styles.customRowCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.customTitle, { color: palette.onSurface }]}>
                        Live Background
                      </Text>
                      <Text style={[styles.customSub, { color: palette.onSurfaceVariant }]}>
                        Fluid animated gradient backdrop
                      </Text>
                    </View>
                    <YumaGooSwitch
                      checked={appearance.livePlayerBackground}
                      onCheckedChange={(v) => updateAppearance({ livePlayerBackground: v })}
                    />
                  </YumaGlassCard>

                  <YumaGlassCard borderRadius={20} style={styles.customRowCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.customTitle, { color: palette.onSurface }]}>
                        Codec Info
                      </Text>
                      <Text style={[styles.customSub, { color: palette.onSurfaceVariant }]}>
                        Show audio format and bitrate above seekbar
                      </Text>
                    </View>
                    <YumaGooSwitch
                      checked={appearance.showCodecInfo}
                      onCheckedChange={(v) => updateAppearance({ showCodecInfo: v })}
                    />
                  </YumaGlassCard>

                  <YumaGlassCard borderRadius={20} style={styles.customRowCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.customTitle, { color: palette.onSurface }]}>
                        Ambient Glow
                      </Text>
                      <Text style={[styles.customSub, { color: palette.onSurfaceVariant }]}>
                        Soft neon light around the player card
                      </Text>
                    </View>
                    <YumaGooSwitch
                      checked={appearance.ambientGlow}
                      onCheckedChange={(v) => updateAppearance({ ambientGlow: v })}
                    />
                  </YumaGlassCard>

                  <YumaGlassCard borderRadius={20} style={styles.customRowCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.customTitle, { color: palette.onSurface }]}>
                        Inline Lyrics
                      </Text>
                      <Text style={[styles.customSub, { color: palette.onSurfaceVariant }]}>
                        Show current lyric line above title
                      </Text>
                    </View>
                    <YumaGooSwitch
                      checked={appearance.inlineLyrics}
                      onCheckedChange={(v) => updateAppearance({ inlineLyrics: v })}
                    />
                  </YumaGlassCard>
                </View>
              </View>
            ) : playlistMode ? (
              <View style={styles.playlistView}>
                <YumaPressable
                  onPress={() => setPlaylistMode(false)}
                  style={styles.backRow}
                >
                  <ChevronLeft size={18} color={palette.primary} />
                  <Text style={[styles.backText, { color: palette.primary }]}>
                    Back to Actions
                  </Text>
                </YumaPressable>

                {addedFeedback ? (
                  <YumaGlassCard
                    borderRadius={Radius.md}
                    backgroundColor={hexToRgba(palette.primary, 0.16)}
                    style={styles.feedbackCard}
                  >
                    <Check size={16} color={palette.primary} />
                    <Text style={[styles.feedbackText, { color: palette.onSurface }]}>
                      {addedFeedback}
                    </Text>
                  </YumaGlassCard>
                ) : null}

                {/* Quick New Playlist input */}
                <View
                  style={[
                    styles.newPlaylistRow,
                    {
                      backgroundColor: palette.surfaceContainerHigh,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  <TextInput
                    value={newPlaylistName}
                    onChangeText={setNewPlaylistName}
                    placeholder="New playlist name…"
                    placeholderTextColor={palette.onSurfaceVariant}
                    style={[styles.newPlaylistInput, { color: palette.onSurface }]}
                    returnKeyType="done"
                    onSubmitEditing={handleCreatePlaylistAndAdd}
                  />
                  <YumaPressable
                    onPress={handleCreatePlaylistAndAdd}
                    disabled={!newPlaylistName.trim()}
                    style={[
                      styles.createBtn,
                      {
                        backgroundColor: newPlaylistName.trim()
                          ? palette.primary
                          : hexToRgba(palette.onSurface, 0.1),
                      },
                    ]}
                  >
                    <Plus
                      size={16}
                      color={
                        newPlaylistName.trim()
                          ? palette.onPrimary
                          : palette.onSurfaceVariant
                      }
                    />
                  </YumaPressable>
                </View>

                {loadingPlaylists ? (
                  <YumaArcLoader
                    size="sm"
                    color={palette.primary}
                    style={{ marginVertical: Spacing.lg }}
                  />
                ) : playlists.length === 0 ? (
                  <Text style={[styles.emptyPlaylists, { color: palette.onSurfaceVariant }]}>
                    No playlists yet. Create one above!
                  </Text>
                ) : (
                  <YumaSegmentGroup>
                    {playlists.map((pl) => (
                      <YumaPreferenceRow
                        key={pl.id}
                        title={pl.name}
                        description={`${pl.songCount ?? 0} tracks`}
                        icon={<ListMusic size={20} color={palette.primary} />}
                        onPress={() => handleAddToPlaylist(pl)}
                        trailing={
                          addingToId === pl.id ? (
                            <YumaArcLoader size="sm" color={palette.primary} />
                          ) : undefined
                        }
                      />
                    ))}
                  </YumaSegmentGroup>
                )}
              </View>
            ) : (
              <View style={styles.groups}>
                {/* 2×2 Bento Quick Actions Grid (video 02:32–02:33) */}
                <View style={styles.bentoGrid}>
                  <View style={styles.bentoRow}>
                    <YumaPressable
                      onPress={() => {
                        closeTrackActions();
                        router.push('/settings/playback');
                      }}
                      style={[
                        styles.bentoCard,
                        {
                          backgroundColor: palette.surfaceContainerHigh,
                          borderColor: palette.glassBorder,
                        },
                      ]}
                    >
                      <Moon size={19} color={palette.onSurface} />
                      <View>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Sleep Timer
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          Off
                        </Text>
                      </View>
                    </YumaPressable>

                    <YumaPressable
                      onPress={() => {
                        closeTrackActions();
                        router.push('/settings/audiolab');
                      }}
                      style={[
                        styles.bentoCard,
                        {
                          backgroundColor: palette.surfaceContainerHigh,
                          borderColor: palette.glassBorder,
                        },
                      ]}
                    >
                      <SlidersHorizontal size={19} color={palette.onSurface} />
                      <View>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Equalizer
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          AudioLab DSP
                        </Text>
                      </View>
                    </YumaPressable>
                  </View>

                  <View style={styles.bentoRow}>
                    <YumaPressable
                      onPress={() => {
                        closeTrackActions();
                        router.push('/settings/playback');
                      }}
                      style={[
                        styles.bentoCard,
                        {
                          backgroundColor: palette.surfaceContainerHigh,
                          borderColor: palette.glassBorder,
                        },
                      ]}
                    >
                      <Gauge size={19} color={palette.onSurface} />
                      <View>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Playback Speed
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          {(playbackSettings?.playbackSpeed ?? 1).toFixed(2)}x
                        </Text>
                      </View>
                    </YumaPressable>

                    <YumaPressable
                      onPress={() => {
                        haptics.click();
                        setCustomizeMode(true);
                      }}
                      style={[
                        styles.bentoCard,
                        {
                          backgroundColor: hexToRgba(palette.primary, 0.16),
                          borderColor: hexToRgba(palette.primary, 0.35),
                        },
                      ]}
                    >
                      <Palette size={19} color={palette.primary} />
                      <View>
                        <Text style={[styles.bentoTitle, { color: palette.onSurface }]}>
                          Interface & Visuals
                        </Text>
                        <Text style={[styles.bentoSub, { color: palette.onSurfaceVariant }]}>
                          Blur, glow, codec…
                        </Text>
                      </View>
                    </YumaPressable>
                  </View>
                </View>

                {/* 4-Column Quick Action Icon Row (video 02:32) */}
                <View style={styles.iconStrip}>
                  <YumaPressable
                    onPress={handleShare}
                    style={[styles.iconStripBtn, { backgroundColor: palette.surfaceContainerHigh }]}
                  >
                    <Share2 size={18} color={palette.onSurface} />
                    <Text style={[styles.iconStripLabel, { color: palette.onSurface }]}>Share</Text>
                  </YumaPressable>
                  <YumaPressable
                    onPress={handleToggleDislike}
                    style={[styles.iconStripBtn, { backgroundColor: palette.surfaceContainerHigh }]}
                  >
                    <ThumbsDown
                      size={18}
                      color={dislikedState ? palette.error : palette.onSurface}
                      fill={dislikedState ? palette.error : 'transparent'}
                    />
                    <Text style={[styles.iconStripLabel, { color: palette.onSurface }]}>Dislike</Text>
                  </YumaPressable>
                  <YumaPressable
                    onPress={handleDownloadOffline}
                    style={[styles.iconStripBtn, { backgroundColor: palette.surfaceContainerHigh }]}
                  >
                    {downloadDone ? (
                      <Check size={18} color={palette.primary} />
                    ) : (
                      <Download size={18} color={palette.onSurface} />
                    )}
                    <Text style={[styles.iconStripLabel, { color: palette.onSurface }]}>
                      {downloadDone ? 'Saved' : 'Download'}
                    </Text>
                  </YumaPressable>
                  <YumaPressable
                    onPress={handleToggleLike}
                    style={[styles.iconStripBtn, { backgroundColor: palette.surfaceContainerHigh }]}
                  >
                    <Heart
                      size={18}
                      color={likedState ? '#FF2D55' : palette.onSurface}
                      fill={likedState ? '#FF2D55' : 'transparent'}
                    />
                    <Text style={[styles.iconStripLabel, { color: palette.onSurface }]}>
                      {likedState ? 'Liked' : 'Like'}
                    </Text>
                  </YumaPressable>
                </View>

                <YumaSegmentGroup>
                  <YumaPreferenceRow
                    title="Start Radio"
                    description="Build an infinite mix from this song"
                    icon={<Radio size={20} color={palette.secondary} />}
                    onPress={handleStartRadio}
                  />
                  <YumaPreferenceRow
                    title="Play Next"
                    description="Insert right after the current track"
                    icon={<PlaySquare size={20} color={palette.primary} />}
                    onPress={handlePlayNext}
                  />
                  <YumaPreferenceRow
                    title="Add to Queue"
                    description="Append to the end of Up Next"
                    icon={<ListPlus size={20} color={palette.primary} />}
                    onPress={handleAddToQueue}
                  />
                  <YumaPreferenceRow
                    title="Add to Playlist"
                    description="Pick or create a custom playlist"
                    icon={<ListMusic size={20} color={palette.primary} />}
                    showChevron
                    onPress={openPlaylistPicker}
                  />
                </YumaSegmentGroup>

                <YumaSegmentGroup>
                  {hasArtistRoute ? (
                    <YumaPreferenceRow
                      title="Go to Artist"
                      description={mountedTrack.artist}
                      icon={<User size={20} color={palette.onSurface} />}
                      showChevron
                      onPress={handleGoToArtist}
                    />
                  ) : null}
                  {hasAlbumRoute ? (
                    <YumaPreferenceRow
                      title="Go to Album"
                      description={mountedTrack.albumName ?? 'View album'}
                      icon={<Disc3 size={20} color={palette.onSurface} />}
                      showChevron
                      onPress={handleGoToAlbum}
                    />
                  ) : null}
                  <YumaPreferenceRow
                    title="Switch to Video"
                    description="Watch official music video"
                    icon={<Video size={20} color={palette.secondary} />}
                    showChevron
                    onPress={handleSwitchToVideo}
                  />
                  <YumaPreferenceRow
                    title="Share"
                    description="Send track link or title"
                    icon={<Share2 size={20} color={palette.onSurface} />}
                    onPress={handleShare}
                  />
                  <YumaPreferenceRow
                    title="Block Artist"
                    description={`Hide ${mountedTrack.artist} from mixes`}
                    icon={<Ban size={20} color={palette.error} />}
                    iconBackgroundColor={hexToRgba(palette.error, 0.14)}
                    onPress={handleBlockArtist}
                  />
                </YumaSegmentGroup>
              </View>
            )}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    maxHeight: '84%',
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    borderCurve: 'continuous',
    borderTopWidth: 0.75,
    borderLeftWidth: 0.5,
    borderRightWidth: 0.5,
    overflow: 'hidden',
  },
  handleArea: {
    paddingTop: 10,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: Radius.pill,
    alignSelf: 'center',
    marginBottom: Spacing.sm + 2,
  },
  trackHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  thumb: {
    width: 52,
    height: 52,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
  },
  thumbFallback: {
    width: 52,
    height: 52,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackMeta: {
    flex: 1,
    gap: 3,
  },
  trackTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    lineHeight: 21,
  },
  trackSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  trackArtist: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    flexShrink: 1,
  },
  qualityPill: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: Radius.pill,
  },
  qualityText: {
    fontFamily: FontFamily.bold,
    fontSize: 9.5,
    letterSpacing: 0.4,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bentoGrid: {
    gap: 10,
  },
  bentoRow: {
    flexDirection: 'row',
    gap: 10,
  },
  bentoCard: {
    flex: 1,
    minHeight: 74,
    borderRadius: 18,
    borderWidth: 0.5,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
  iconStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  iconStripBtn: {
    flex: 1,
    height: 60,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  iconStripLabel: {
    fontFamily: FontFamily.medium,
    fontSize: 11,
  },
  customRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 12,
  },
  customTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  customSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    marginTop: 2,
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.md,
  },
  groups: {
    gap: Spacing.section,
  },
  playlistView: {
    gap: Spacing.sm + 2,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  backText: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
  },
  feedbackCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  feedbackText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
  },
  newPlaylistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 0.75,
    paddingLeft: 14,
    paddingRight: 6,
    height: 50,
    gap: 8,
  },
  newPlaylistInput: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: 14.5,
  },
  createBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyPlaylists: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    textAlign: 'center',
    paddingVertical: Spacing.md,
  },
});
