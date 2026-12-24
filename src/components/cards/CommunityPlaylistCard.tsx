import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { ListMusic, Play } from 'lucide-react-native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

// YumaPlayer CommunityPlaylistCard.kt geometry tokens
const CARD_WIDTH = 276;
const CARD_HEIGHT = 288;
const CARD_RADIUS = 24;
const COLLAGE_AREA_HEIGHT = 204;
const SIDE_COVER_SIZE = 112;
const CENTER_COVER_SIZE = 128;
const TILE_RADIUS = 16;
const PLAY_BTN_SIZE = 48;
const PAGE_SPACING = 14;

export interface CommunityPlaylistCardItem {
  id: string;
  title: string;
  subtitle?: string | null;
  thumbnails: Array<string | null | undefined>;
}

export interface CommunityPlaylistCarouselProps {
  items: CommunityPlaylistCardItem[];
  onOpen: (item: CommunityPlaylistCardItem) => void;
  onPlay: (item: CommunityPlaylistCardItem) => void;
  style?: StyleProp<ViewStyle>;
}

function CollageTile({
  imageUrl,
  size,
  rotateDeg,
  translateX,
  translateY,
  surfaceBg,
  borderColor,
  iconColor,
}: {
  imageUrl?: string | null;
  size: number;
  rotateDeg: string;
  translateX: number;
  translateY: number;
  surfaceBg: string;
  borderColor: string;
  iconColor: string;
}) {
  return (
    <View
      style={[
        styles.collageTile,
        {
          width: size,
          height: size,
          borderRadius: TILE_RADIUS,
          backgroundColor: surfaceBg,
          borderColor,
          transform: [
            { translateX },
            { translateY },
            { rotate: rotateDeg },
          ],
        },
      ]}
    >
      {imageUrl ? (
        <Image
          source={{ uri: imageUrl }}
          recyclingKey={imageUrl}
          cachePolicy="memory-disk"
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={200}
        />
      ) : (
        <ListMusic size={30} color={iconColor} />
      )}
    </View>
  );
}

/**
 * YumaPlayer's CommunityPlaylistCard.kt fanned 3-cover collage carousel.
 * Renders 276x288 rounded-24 gradient cards with 3 rotated artwork tiles (-18° / +18° / -4°),
 * scrim gradient overlay, title/subtitle, circular Play button, and morphing page dots.
 */
export function CommunityPlaylistCarousel({
  items,
  onOpen,
  onPlay,
  style,
}: CommunityPlaylistCarouselProps) {
  const { palette } = useTheme();
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<CommunityPlaylistCardItem>>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const cardWidth = Math.min(CARD_WIDTH, Math.max(240, width - 64));
  const sidePadding = Math.max(Spacing.md, (width - cardWidth) / 2);
  const snapInterval = cardWidth + PAGE_SPACING;

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const x = e.nativeEvent.contentOffset.x;
      const idx = Math.round(x / snapInterval);
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      if (clamped !== activeIndex) setActiveIndex(clamped);
    },
    [activeIndex, items.length, snapInterval]
  );

  const keyExtractor = useCallback((item: CommunityPlaylistCardItem) => item.id, []);

  const getItemLayout = useCallback(
    (_data: ArrayLike<CommunityPlaylistCardItem> | null | undefined, index: number) => ({
      length: snapInterval,
      offset: snapInterval * index,
      index,
    }),
    [snapInterval]
  );

  const contentContainerStyle = useMemo(
    () => ({
      paddingHorizontal: sidePadding,
      gap: PAGE_SPACING,
    }),
    [sidePadding]
  );

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<CommunityPlaylistCardItem>) => {
      const isFront = index === activeIndex;
      const validThumbs = item.thumbnails.filter(
        (u): u is string => typeof u === 'string' && u.length > 0
      );
      const centerThumb = validThumbs[0] ?? null;
      const leftThumb = validThumbs[1] ?? centerThumb;
      const rightThumb = validThumbs[2] ?? validThumbs[0] ?? null;

      return (
        <YumaPressable
          onPress={() => onOpen(item)}
          pressedScale={0.96}
          style={[
            styles.card,
            {
              width: cardWidth,
              borderWidth: isFront ? 1.5 : 1,
              borderColor: isFront
                ? hexToRgba(palette.primary, 0.58)
                : hexToRgba(palette.onSurface, 0.13),
              opacity: isFront ? 1 : 0.78,
              transform: [{ scale: isFront ? 1 : 0.94 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={item.title}
        >
          <LinearGradient
            colors={[
              hexToRgba(palette.primary, 0.34),
              hexToRgba(palette.secondary, 0.24),
              hexToRgba(palette.surfaceContainerHigh, 0.96),
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          {/* Fanned 3-cover collage */}
          <View style={styles.collageArea}>
            <CollageTile
              imageUrl={leftThumb}
              size={SIDE_COVER_SIZE}
              rotateDeg="-18deg"
              translateX={-52}
              translateY={18}
              surfaceBg={palette.surfaceContainerHighest}
              borderColor={hexToRgba(palette.onSurface, 0.14)}
              iconColor={palette.onSurfaceVariant}
            />
            <CollageTile
              imageUrl={rightThumb}
              size={SIDE_COVER_SIZE}
              rotateDeg="18deg"
              translateX={52}
              translateY={22}
              surfaceBg={palette.surfaceContainerHighest}
              borderColor={hexToRgba(palette.onSurface, 0.14)}
              iconColor={palette.onSurfaceVariant}
            />
            <CollageTile
              imageUrl={centerThumb}
              size={CENTER_COVER_SIZE}
              rotateDeg="-4deg"
              translateX={0}
              translateY={8}
              surfaceBg={palette.surfaceContainerHighest}
              borderColor={hexToRgba(palette.onSurface, 0.2)}
              iconColor={palette.onSurfaceVariant}
            />
          </View>

          {/* Bottom scrim */}
          <LinearGradient
            colors={[
              'transparent',
              hexToRgba(palette.surfaceContainerHigh, 0.72),
              hexToRgba(palette.surfaceContainerHigh, 0.97),
            ]}
            locations={[0, 0.42, 1]}
            style={styles.scrim}
          />

          {/* Footer metadata + play button */}
          <View style={styles.footer}>
            <View style={styles.meta}>
              <Text
                numberOfLines={2}
                style={[styles.title, { color: palette.onSurface }]}
              >
                {item.title}
              </Text>
              {item.subtitle ? (
                <Text
                  numberOfLines={1}
                  style={[styles.subtitle, { color: palette.onSurfaceVariant }]}
                >
                  {item.subtitle}
                </Text>
              ) : null}
            </View>

            <YumaPressable
              onPress={() => onPlay(item)}
              pressedScale={0.92}
              hitSlop={6}
              style={[styles.playBtn, { backgroundColor: palette.primary }]}
              accessibilityRole="button"
              accessibilityLabel={`Play ${item.title}`}
            >
              <Play size={20} color={palette.onPrimary} fill={palette.onPrimary} />
            </YumaPressable>
          </View>
        </YumaPressable>
      );
    },
    [activeIndex, cardWidth, onOpen, onPlay, palette]
  );

  if (items.length === 0) return null;

  return (
    <View style={[styles.wrapper, style]}>
      <FlatList
        ref={listRef}
        horizontal
        data={items}
        keyExtractor={keyExtractor}
        getItemLayout={getItemLayout}
        showsHorizontalScrollIndicator={false}
        snapToInterval={snapInterval}
        decelerationRate="fast"
        onScroll={handleScroll}
        scrollEventThrottle={16}
        initialNumToRender={3}
        maxToRenderPerBatch={2}
        windowSize={3}
        removeClippedSubviews={Platform.OS === 'android'}
        contentContainerStyle={contentContainerStyle}
        renderItem={renderItem}
      />

      {items.length > 1 ? (
        <View style={styles.dotsRow}>
          {items.map((item, idx) => {
            const active = idx === activeIndex;
            return (
              <YumaPressable
                key={`dot_${item.id}`}
                onPress={() => {
                  setActiveIndex(idx);
                  listRef.current?.scrollToOffset({
                    offset: idx * snapInterval,
                    animated: true,
                  });
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Go to card ${idx + 1}`}
              >
                <View
                  style={[
                    styles.dot,
                    {
                      width: active ? 20 : 7,
                      backgroundColor: active
                        ? palette.primary
                        : hexToRgba(palette.onSurface, 0.22),
                    },
                  ]}
                />
              </YumaPressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    alignItems: 'center',
  },
  card: {
    height: CARD_HEIGHT,
    borderRadius: CARD_RADIUS,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  collageArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: COLLAGE_AREA_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collageTile: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
  },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 148,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: Spacing.md,
    gap: Spacing.sm + 4,
  },
  meta: {
    flex: 1,
    gap: 3,
  },
  title: {
    fontFamily: FontFamily.bold,
    fontSize: 16.5,
    lineHeight: 21,
    letterSpacing: -0.2,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 16,
  },
  playBtn: {
    width: PLAY_BTN_SIZE,
    height: PLAY_BTN_SIZE,
    borderRadius: PLAY_BTN_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
  },
  dot: {
    height: 6,
    borderRadius: Radius.pill,
  },
});
