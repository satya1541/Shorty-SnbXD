import { router } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { VideoView, useVideoPlayer } from 'expo-video';
import {
  ArrowLeft,
  Headphones,
  Maximize2,
  Minimize2,
  VideoOff,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SongRow } from '@/components/cards';
import {
  SectionHeader,
  YumaGlassCard,
  YumaArcLoader,
  YumaPressable,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useVideo } from '@/contexts/VideoContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

export default function VideoPlayerScreen() {
  const insets = useSafeAreaInsets();
  const { palette, haptics } = useTheme();
  const { queue, currentIndex, openTrackActions } = useAudio();
  const {
    activeVideoTrack,
    videoStreamUrl,
    isLoadingVideo,
    error,
    openVideoForTrack,
    closeVideo,
    switchVideoToAudio,
  } = useVideo();

  const [isLandscape, setIsLandscape] = useState(false);

  const player = useVideoPlayer(videoStreamUrl ?? null, (p) => {
    p.loop = false;
    if (videoStreamUrl) {
      p.play();
    }
  });

  useEffect(() => {
    return () => {
      if (Platform.OS !== 'web') {
        void ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP
        ).catch(() => {});
      }
    };
  }, []);

  const handleToggleOrientation = useCallback(async () => {
    haptics.light();
    if (Platform.OS === 'web') {
      setIsLandscape((v) => !v);
      return;
    }
    try {
      if (isLandscape) {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
        setIsLandscape(false);
      } else {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        setIsLandscape(true);
      }
    } catch {
      // Orientation lock not supported in current environment
    }
  }, [haptics, isLandscape]);

  const handleSwitchToAudio = useCallback(async () => {
    haptics.light();
    if (Platform.OS !== 'web') {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    }
    await switchVideoToAudio();
    router.back();
  }, [haptics, switchVideoToAudio]);

  const handleBack = useCallback(() => {
    if (Platform.OS !== 'web') {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    }
    closeVideo();
    router.back();
  }, [closeVideo]);

  const upNext = queue.slice(Math.max(0, currentIndex + 1), currentIndex + 16);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      {/* Top Bar */}
      <View
        style={[
          styles.topBar,
          { paddingTop: insets.top + Spacing.xs },
        ]}
      >
        <YumaPressable
          onPress={handleBack}
          style={[
            styles.iconBtn,
            {
              backgroundColor: palette.glassBackground,
              borderColor: palette.glassBorder,
            },
          ]}
          accessibilityLabel="Close video player"
        >
          <ArrowLeft size={20} color={palette.onSurface} />
        </YumaPressable>

        <Text
          numberOfLines={1}
          style={[styles.topTitle, { color: palette.onSurface }]}
        >
          Now Watching
        </Text>

        <YumaPressable
          onPress={() => void handleToggleOrientation()}
          style={[
            styles.iconBtn,
            {
              backgroundColor: palette.glassBackground,
              borderColor: palette.glassBorder,
            },
          ]}
          accessibilityLabel={isLandscape ? 'Lock portrait' : 'Rotate landscape'}
        >
          {isLandscape ? (
            <Minimize2 size={18} color={palette.onSurface} />
          ) : (
            <Maximize2 size={18} color={palette.onSurface} />
          )}
        </YumaPressable>
      </View>

      {/* Video Surface */}
      <View
        style={[
          styles.videoFrame,
          isLandscape ? styles.videoFrameExpanded : null,
        ]}
      >
        {isLoadingVideo ? (
          <View style={styles.stateCenter}>
            <YumaArcLoader size="lg" color={palette.primary} />
            <Text style={[styles.stateText, { color: palette.onSurfaceVariant }]}>
              Resolving video stream...
            </Text>
          </View>
        ) : error || !videoStreamUrl ? (
          <View style={styles.stateCenter}>
            <VideoOff size={32} color={palette.onSurfaceVariant} />
            <Text style={[styles.stateText, { color: palette.onSurfaceVariant }]}>
              {error ?? 'No video stream is available for this track.'}
            </Text>
          </View>
        ) : (
          <VideoView
            player={player}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            nativeControls
            allowsPictureInPicture
          />
        )}
      </View>

      {/* Track Metadata & Related Queue */}
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + Spacing.xxl },
        ]}
      >
        <View style={styles.metaCardWrap}>
          <YumaGlassCard borderRadius={Radius.segmentOuter} style={styles.metaCard}>
            <View style={styles.metaText}>
              <Text
                numberOfLines={2}
                style={[styles.trackTitle, { color: palette.onSurface }]}
              >
                {activeVideoTrack?.title ?? 'Video Playback'}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.trackArtist, { color: palette.onSurfaceVariant }]}
              >
                {activeVideoTrack?.artist ?? 'Unknown Artist'}
              </Text>
            </View>

            <YumaPressable
              onPress={() => void handleSwitchToAudio()}
              style={[
                styles.audioBtn,
                {
                  backgroundColor: hexToRgba(palette.primary, 0.16),
                  borderColor: hexToRgba(palette.primary, 0.35),
                },
              ]}
            >
              <Headphones size={16} color={palette.primary} />
              <Text style={[styles.audioBtnText, { color: palette.primary }]}>
                Switch to Audio
              </Text>
            </YumaPressable>
          </YumaGlassCard>
        </View>

        {upNext.length > 0 ? (
          <View style={styles.upNext}>
            <SectionHeader title="Up Next" subtitle="Tap to watch" />
            <YumaGlassCard borderRadius={Radius.sheetList} style={styles.listCard}>
              {upNext.map((track, idx) => (
                <SongRow
                  key={`vnext_${track.id}_${idx}`}
                  track={track}
                  isActive={activeVideoTrack?.id === track.id}
                  onPress={() => void openVideoForTrack(track)}
                  onMenuPress={openTrackActions}
                />
              ))}
            </YumaGlassCard>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
    gap: Spacing.sm,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: {
    flex: 1,
    textAlign: 'center',
    fontFamily: FontFamily.bold,
    fontSize: 16,
  },
  videoFrame: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoFrameExpanded: {
    aspectRatio: 21 / 9,
  },
  stateCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  stateText: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    textAlign: 'center',
  },
  body: {
    paddingTop: Spacing.md,
    gap: Spacing.lg,
  },
  metaCardWrap: {
    paddingHorizontal: Spacing.md,
  },
  metaCard: {
    padding: Spacing.md,
    gap: Spacing.md,
  },
  metaText: {
    gap: 4,
  },
  trackTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 19,
    lineHeight: 24,
    letterSpacing: -0.2,
  },
  trackArtist: {
    fontFamily: FontFamily.medium,
    fontSize: 14,
  },
  audioBtn: {
    alignSelf: 'flex-start',
    height: 40,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
  },
  audioBtnText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  upNext: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm + 2,
  },
  listCard: {
    padding: Spacing.xs + 2,
  },
});
