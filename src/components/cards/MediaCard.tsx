import { Image } from 'expo-image';
import { Disc3, ListMusic, Music2, Play, UserRound } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

export type MediaCardShape = 'square' | 'round';
export type MediaCardKind = 'track' | 'album' | 'artist' | 'playlist';

export interface MediaCardProps {
  title: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  shape?: MediaCardShape;
  kind?: MediaCardKind;
  size?: number;
  badgeText?: string | null;
  showPlayOverlay?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Square/round artwork card for Albums, Playlists, Artists, and horizontal Track shelves.
 */
export const MediaCard = React.memo(function MediaCard({
  title,
  subtitle,
  imageUrl,
  shape = 'square',
  kind = 'album',
  size = 148,
  badgeText,
  showPlayOverlay = false,
  onPress,
  onLongPress,
  style,
}: MediaCardProps) {
  const { palette } = useTheme();
  const isRound = shape === 'round' || kind === 'artist';
  const radius = isRound ? size / 2 : Radius.md + 2;

  // Size-matched decode (~5x less GPU RAM than 1200px) while staying razor-sharp on 3x screens.
  const targetPx = Math.max(360, Math.min(640, Math.round(size * 3)));
  const upscaledUrl = imageUrl ? upscaleThumbnailUrl(imageUrl, targetPx) ?? imageUrl : null;
  const [imgStage, setImgStage] = useState<'upscaled' | 'raw' | 'failed'>('upscaled');

  useEffect(() => {
    setImgStage('upscaled');
  }, [imageUrl]);

  const activeUri =
    !imageUrl || imgStage === 'failed'
      ? null
      : imgStage === 'upscaled'
        ? upscaledUrl
        : imageUrl;

  const PlaceholderIcon =
    kind === 'artist'
      ? UserRound
      : kind === 'playlist'
        ? ListMusic
        : kind === 'album'
          ? Disc3
          : Music2;

  return (
    <YumaPressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.card, { width: size }, style]}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
    >
      <View
        style={[
          styles.artWrap,
          {
            width: size,
            height: size,
            borderRadius: radius,
            backgroundColor: palette.surfaceContainerHigh,
            borderColor: palette.glassBorder,
          },
        ]}
      >
        {activeUri ? (
          <Image
            source={{ uri: activeUri }}
            recyclingKey={activeUri}
            cachePolicy="memory-disk"
            style={styles.art}
            contentFit="cover"
            transition={Platform.OS === 'android' ? 0 : 180}
            onError={() => {
              if (imgStage === 'upscaled' && upscaledUrl !== imageUrl && imageUrl) {
                setImgStage('raw');
              } else {
                setImgStage('failed');
              }
            }}
          />
        ) : (
          <PlaceholderIcon size={Math.round(size * 0.28)} color={palette.onSurfaceVariant} />
        )}

        {showPlayOverlay && !isRound ? (
          <View pointerEvents="none" style={styles.playOverlayWrap}>
            <View style={styles.playOverlayCircle}>
              <Play size={18} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 2 }} />
            </View>
          </View>
        ) : null}

        {badgeText && !isRound ? (
          <View
            style={[
              styles.badge,
              {
                backgroundColor: hexToRgba(palette.background, 0.78),
                borderColor: palette.glassBorder,
              },
            ]}
          >
            <Text style={[styles.badgeText, { color: palette.onSurface }]}>{badgeText}</Text>
          </View>
        ) : null}
      </View>

      <Text
        numberOfLines={1}
        style={[
          styles.title,
          isRound ? styles.centerText : null,
          { color: palette.onSurface },
        ]}
      >
        {title}
      </Text>

      {subtitle ? (
        <Text
          numberOfLines={1}
          style={[
            styles.subtitle,
            isRound ? styles.centerText : null,
            { color: palette.onSurfaceVariant },
          ]}
        >
          {subtitle}
        </Text>
      ) : null}
    </YumaPressable>
  );
});

const styles = StyleSheet.create({
  card: {
    gap: Spacing.xs + 1,
  },
  artWrap: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0.5,
  },
  art: {
    width: '100%',
    height: '100%',
  },
  badge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    borderWidth: 0.5,
  },
  playOverlayWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playOverlayCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(0,0,0,0.52)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontFamily: FontFamily.bold,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 0.3,
  },
  title: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
    lineHeight: 19,
    letterSpacing: -0.1,
    marginTop: 3,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  centerText: {
    textAlign: 'center',
  },
});
