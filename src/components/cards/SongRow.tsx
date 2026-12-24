import { Image } from 'expo-image';
import { Heart, MoreVertical, Music2 } from 'lucide-react-native';
import React, { useEffect } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Track } from '@/types/music';

import { formatDuration, getSourceBadgeMeta, getTrackDisplayArtist } from './helpers';

export interface SongRowProps {
  track: Track;
  index?: number;
  showIndex?: boolean;
  isActive?: boolean;
  isPlaying?: boolean;
  showSourceBadge?: boolean;
  showLikeButton?: boolean;
  showMenuButton?: boolean;
  showDuration?: boolean;
  onPress: (track: Track) => void;
  onLongPress?: (track: Track) => void;
  onLikePress?: (track: Track) => void;
  onMenuPress?: (track: Track) => void;
  style?: StyleProp<ViewStyle>;
}

function PlayingPulseIndicator({ color, playing }: { color: string; playing: boolean }) {
  const { appearance } = useTheme();
  const bar1 = useSharedValue(playing ? 0.35 : 0.45);
  const bar2 = useSharedValue(playing ? 0.9 : 0.45);
  const bar3 = useSharedValue(playing ? 0.55 : 0.45);

  useEffect(() => {
    if (!playing || appearance.reduceMotion) {
      cancelAnimation(bar1);
      cancelAnimation(bar2);
      cancelAnimation(bar3);
      bar1.value = playing ? 0.65 : 0.35;
      bar2.value = playing ? 1 : 0.35;
      bar3.value = playing ? 0.75 : 0.35;
      return;
    }

    bar1.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 420, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.28, { duration: 380, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    );
    bar2.value = withRepeat(
      withSequence(
        withTiming(0.32, { duration: 360, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 440, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    );
    bar3.value = withRepeat(
      withSequence(
        withTiming(0.92, { duration: 390, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.24, { duration: 410, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      false
    );

    return () => {
      cancelAnimation(bar1);
      cancelAnimation(bar2);
      cancelAnimation(bar3);
    };
  }, [playing, appearance.reduceMotion, bar1, bar2, bar3]);

  const s1 = useAnimatedStyle(() => ({ transform: [{ scaleY: bar1.value }] }));
  const s2 = useAnimatedStyle(() => ({ transform: [{ scaleY: bar2.value }] }));
  const s3 = useAnimatedStyle(() => ({ transform: [{ scaleY: bar3.value }] }));

  return (
    <View style={styles.eqBars}>
      <Animated.View style={[styles.eqBar, { backgroundColor: color }, s1]} />
      <Animated.View style={[styles.eqBar, { backgroundColor: color }, s2]} />
      <Animated.View style={[styles.eqBar, { backgroundColor: color }, s3]} />
    </View>
  );
}

/**
 * YDS 2.2 SongRow:
 * Artwork thumbnail, bold Poppins title + artist, duration, playing pulse indicator,
 * source badge (`FLAC`/`S`/`YT`/`L`), like icon, `...` menu button, tactile spring press.
 * Zero horizontal divider lines.
 */
export const SongRow = React.memo(function SongRow({
  track,
  index,
  showIndex = false,
  isActive = false,
  isPlaying = false,
  showSourceBadge = true,
  showLikeButton = false,
  showMenuButton = true,
  showDuration = true,
  onPress,
  onLongPress,
  onLikePress,
  onMenuPress,
  style,
}: SongRowProps) {
  const { palette } = useTheme();
  const badge = getSourceBadgeMeta(track.source, palette.primary);
  const artistText = getTrackDisplayArtist(track);

  return (
    <YumaPressable
      onPress={() => onPress(track)}
      onLongPress={onLongPress ? () => onLongPress(track) : onMenuPress ? () => onMenuPress(track) : undefined}
      pressedScale={0.98}
      style={[
        styles.row,
        isActive
          ? {
              backgroundColor: hexToRgba(palette.primary, 0.12),
              borderColor: hexToRgba(palette.primary, 0.25),
              borderWidth: 0.5,
            }
          : null,
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${track.title} by ${artistText}`}
    >
      {showIndex && index !== undefined ? (
        <View style={styles.indexSlot}>
          {isActive ? (
            <PlayingPulseIndicator color={palette.primary} playing={isPlaying} />
          ) : (
            <Text style={[styles.indexText, { color: palette.onSurfaceVariant }]}>
              {index + 1}
            </Text>
          )}
        </View>
      ) : null}

      <View style={[styles.thumbWrap, { backgroundColor: palette.surfaceContainerHigh }]}>
        {track.thumbnailUrl ? (
          <Image
            source={{ uri: upscaleThumbnailUrl(track.thumbnailUrl, 600) ?? track.thumbnailUrl }}
            recyclingKey={track.id}
            cachePolicy="memory-disk"
            style={styles.thumb}
            contentFit="cover"
            transition={180}
          />
        ) : (
          <Music2 size={22} color={palette.onSurfaceVariant} />
        )}
        {isActive && !showIndex ? (
          <View style={[styles.activeOverlay, { backgroundColor: hexToRgba('#000000', 0.48) }]}>
            <PlayingPulseIndicator color={palette.primary} playing={isPlaying} />
          </View>
        ) : null}
      </View>

      <View style={styles.meta}>
        <View style={styles.titleRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.title,
              { color: isActive ? palette.primary : palette.onSurface },
            ]}
          >
            {track.title}
          </Text>
          {track.explicit ? (
            <View
              style={[
                styles.explicitBadge,
                { backgroundColor: hexToRgba(palette.onSurfaceVariant, 0.22) },
              ]}
            >
              <Text style={[styles.explicitText, { color: palette.onSurfaceVariant }]}>E</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.subtitleRow}>
          {showSourceBadge ? (
            <View
              style={[
                styles.sourceBadge,
                {
                  backgroundColor: hexToRgba(badge.tint, 0.16),
                  borderColor: hexToRgba(badge.tint, 0.34),
                },
              ]}
            >
              <Text style={[styles.sourceText, { color: badge.tint }]}>{badge.label}</Text>
            </View>
          ) : null}
          <Text
            numberOfLines={1}
            style={[styles.artist, { color: palette.onSurfaceVariant }]}
          >
            {artistText}
          </Text>
        </View>
      </View>

      <View style={styles.trailing}>
        {showDuration && track.durationSec > 0 ? (
          <Text style={[styles.duration, { color: palette.onSurfaceVariant }]}>
            {formatDuration(track.durationSec)}
          </Text>
        ) : null}

        {showLikeButton && onLikePress ? (
          <YumaPressable
            onPress={() => onLikePress(track)}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityRole="button"
            accessibilityLabel={track.liked ? 'Unlike track' : 'Like track'}
          >
            <Heart
              size={18}
              color={track.liked ? palette.primary : palette.onSurfaceVariant}
              fill={track.liked ? palette.primary : 'none'}
            />
          </YumaPressable>
        ) : null}

        {showMenuButton && onMenuPress ? (
          <YumaPressable
            onPress={() => onMenuPress(track)}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityRole="button"
            accessibilityLabel={`More options for ${track.title}`}
          >
            <MoreVertical size={18} color={palette.onSurfaceVariant} />
          </YumaPressable>
        ) : null}
      </View>
    </YumaPressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.sm + 2,
    borderRadius: Radius.md,
    gap: Spacing.sm + 4,
    minHeight: 68,
  },
  indexSlot: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  thumbWrap: {
    width: 52,
    height: 52,
    borderRadius: Radius.sm,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    width: '100%',
    height: '100%',
  },
  activeOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eqBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2.5,
    height: 16,
  },
  eqBar: {
    width: 3,
    height: 16,
    borderRadius: 1.5,
  },
  meta: {
    flex: 1,
    justifyContent: 'center',
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    flexShrink: 1,
    fontFamily: FontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: -0.1,
  },
  explicitBadge: {
    width: 15,
    height: 15,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  explicitText: {
    fontFamily: FontFamily.bold,
    fontSize: 9,
    lineHeight: 11,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourceBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    borderWidth: 0.5,
  },
  sourceText: {
    fontFamily: FontFamily.bold,
    fontSize: 9,
    lineHeight: 12,
    letterSpacing: 0.3,
  },
  artist: {
    flex: 1,
    fontFamily: FontFamily.regular,
    fontSize: 13,
    lineHeight: 17,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  duration: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    marginRight: 2,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
