import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { InnerTube } from '@/services/api';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { FontFamily } from '@/theme/tokens';

// Exact YumaPlayer MoodAndGenresContract.kt constants
export const MOOD_CARD_HEIGHT = 100;
const MOOD_CARD_RADIUS = 24;
const MOOD_COVER_SIZE = 80;
const MOOD_COVER_RADIUS = 16;

// Global in-memory cache matching YumaPlayer's moodAndGenresArtworkCache
const moodArtworkCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<string | null>>();

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [120, 90, 180];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function lerpHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = parseHexRgb(a);
  const [r2, g2, b2] = parseHexRgb(b);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const bl = Math.round(b1 + (b2 - b1) * t);
  return `rgb(${r},${g},${bl})`;
}

export interface MoodGenreCardProps {
  title: string;
  stripeColor?: string;
  browseId?: string;
  params?: string;
  onPress: () => void;
}

/**
 * Exact YumaPlayer MoodAndGenresButton.kt parity (video 00:47–00:55):
 * - Full-width 100dp height card, 24dp radius
 * - Diagonal gradient: lerp(stripeColor, primaryContainer, 0.18) -> lerp(stripeColor, surfaceContainerHighest, 0.34)
 * - Right-top anchored 80×80 rounded-16 real cover artwork fetched lazily from YouTube Music
 * - Left horizontal dark text scrim + bold white title at bottom-start
 */
export const MoodGenreCard = React.memo(function MoodGenreCard({
  title,
  stripeColor = '#7C5AC2',
  browseId,
  params,
  onPress,
}: MoodGenreCardProps) {
  const { palette } = useTheme();
  const cacheKey = browseId ? `${browseId}:${params ?? ''}` : '';
  const [artworkUrl, setArtworkUrl] = useState<string | null>(() =>
    cacheKey ? moodArtworkCache.get(cacheKey) ?? null : null
  );

  useEffect(() => {
    if (!browseId || !cacheKey) return;
    const cached = moodArtworkCache.get(cacheKey);
    if (cached) {
      setArtworkUrl(cached);
      return;
    }

    let cancelled = false;
    let promise = inFlightRequests.get(cacheKey);
    if (!promise) {
      promise = InnerTube.browseMoodThumbnail(browseId, params)
        .then((url) => {
          if (url) moodArtworkCache.set(cacheKey, url);
          return url;
        })
        .finally(() => {
          inFlightRequests.delete(cacheKey);
        });
      inFlightRequests.set(cacheKey, promise);
    }

    promise
      .then((url) => {
        if (!cancelled && url) setArtworkUrl(url);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [browseId, cacheKey, params]);

  const { cardStart, cardEnd, coverStart, coverEnd } = useMemo(
    () => ({
      cardStart: lerpHex(stripeColor, palette.primaryContainer, 0.18),
      cardEnd: lerpHex(stripeColor, palette.surfaceContainerHighest, 0.34),
      coverStart: lerpHex(stripeColor, palette.surface, 0.28),
      coverEnd: lerpHex(stripeColor, '#000000', 0.22),
    }),
    [palette.primaryContainer, palette.surface, palette.surfaceContainerHighest, stripeColor]
  );

  return (
    <YumaPressable
      onPress={onPress}
      pressedScale={0.97}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`Browse ${title}`}
    >
      {/* Diagonal base gradient (matches Brush.linearGradient(0 -> 900, 650)) */}
      <LinearGradient
        colors={[cardStart, cardEnd]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.72 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Right-top anchored 80×80 rounded-16 cover thumbnail (MoodAndGenresButton.kt) */}
      <View style={styles.coverBox}>
        <LinearGradient
          colors={[coverStart, coverEnd]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {artworkUrl ? (
          <Image
            source={{ uri: upscaleThumbnailUrl(artworkUrl, 600) ?? artworkUrl }}
            recyclingKey={cacheKey || title}
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={260}
          />
        ) : null}
      </View>

      {/* Left horizontal dark scrim for crisp title contrast */}
      <LinearGradient
        colors={['rgba(0,0,0,0.38)', 'rgba(0,0,0,0.18)', 'transparent']}
        locations={[0, 0.55, 1]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Bold title anchored bottom-start (padding start 16, end 104, bottom 16) */}
      <Text numberOfLines={1} style={styles.title}>
        {title}
      </Text>
    </YumaPressable>
  );
});

const styles = StyleSheet.create({
  card: {
    width: '100%',
    height: MOOD_CARD_HEIGHT,
    borderRadius: MOOD_CARD_RADIUS,
    borderCurve: 'continuous',
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'flex-end',
  },
  coverBox: {
    position: 'absolute',
    top: 10,
    right: 12,
    width: MOOD_COVER_SIZE,
    height: MOOD_COVER_SIZE,
    borderRadius: MOOD_COVER_RADIUS,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 16.5,
    lineHeight: 22,
    color: '#FFFFFF',
    paddingLeft: 16,
    paddingRight: 104,
    paddingBottom: 16,
    letterSpacing: -0.2,
  },
});
