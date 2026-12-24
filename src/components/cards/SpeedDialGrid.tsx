import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Disc3, ListMusic, Music2, Pin, UserRound } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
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
import type { HomeShelfItem } from '@/types/music';

export interface SpeedDialGridProps {
  items: HomeShelfItem[];
  onItemPress: (item: HomeShelfItem) => void;
  onItemLongPress?: (item: HomeShelfItem) => void;
  onRandomPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

const ITEMS_PER_PAGE = 9;
const GRID_COLUMNS = 3;
const TILE_GAP = 10;

function getItemMeta(item: HomeShelfItem): {
  key: string;
  title: string;
  imageUrl?: string | null;
  isArtist: boolean;
} {
  switch (item.kind) {
    case 'track':
      return {
        key: `t_${item.data.id}`,
        title: item.data.title,
        imageUrl: item.data.thumbnailUrl,
        isArtist: false,
      };
    case 'album':
      return {
        key: `al_${item.data.id}`,
        title: item.data.title,
        imageUrl: item.data.thumbnailUrl,
        isArtist: false,
      };
    case 'artist':
      return {
        key: `ar_${item.data.id}`,
        title: item.data.name,
        imageUrl: item.data.thumbnailUrl,
        isArtist: true,
      };
    case 'playlist':
      return {
        key: `pl_${item.data.id}`,
        title: item.data.name,
        imageUrl: item.data.thumbnailUrl,
        isArtist: false,
      };
  }
}

type SpeedDialTile =
  | { kind: 'item'; key: string; item: HomeShelfItem }
  | { kind: 'random'; key: string };

/**
 * YumaPlayer SpeedDialSection.kt parity:
 * Rounded surfaceContainerLow card container with 12dp inner padding, 3x3 paged grid,
 * 10dp spacing, 3-dot random shuffle tile, and morphing page indicator dots.
 */
export function SpeedDialGrid({
  items,
  onItemPress,
  onItemLongPress,
  onRandomPress,
  style,
}: SpeedDialGridProps) {
  const { palette } = useTheme();
  const { width } = useWindowDimensions();
  const [activePage, setActivePage] = useState(0);

  const containerWidth = Math.max(240, width - Spacing.md * 2);
  const innerWidth = containerWidth - 24;
  const tileSize = Math.floor((innerWidth - TILE_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS);

  const pages = useMemo(() => {
    const tiles: SpeedDialTile[] = items.slice(0, 24).map((item) => ({
      kind: 'item',
      key: getItemMeta(item).key,
      item,
    }));
    if (onRandomPress && tiles.length > 0) {
      tiles.push({ kind: 'random', key: 'speed_dial_random' });
    }
    const result: SpeedDialTile[][] = [];
    for (let i = 0; i < tiles.length; i += ITEMS_PER_PAGE) {
      result.push(tiles.slice(i, i + ITEMS_PER_PAGE));
    }
    return result;
  }, [items, onRandomPress]);

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const x = e.nativeEvent.contentOffset.x;
      const idx = Math.round(x / innerWidth);
      const clamped = Math.max(0, Math.min(pages.length - 1, idx));
      if (clamped !== activePage) setActivePage(clamped);
    },
    [activePage, innerWidth, pages.length]
  );

  const keyExtractor = useCallback(
    (page: SpeedDialTile[], idx: number) => `sd_page_${idx}_${page[0]?.key ?? ''}`,
    []
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<SpeedDialTile[]> | null | undefined, index: number) => ({
      length: innerWidth,
      offset: innerWidth * index,
      index,
    }),
    [innerWidth]
  );

  const renderPage = useCallback(
    ({ item: pageTiles }: ListRenderItemInfo<SpeedDialTile[]>) => (
      <View style={[styles.page, { width: innerWidth }]}>
        {pageTiles.map((tile) => {
          if (tile.kind === 'random') {
            return (
              <YumaPressable
                key={tile.key}
                onPress={onRandomPress}
                pressedScale={0.95}
                style={[
                  styles.randomTile,
                  {
                    width: tileSize,
                    height: tileSize,
                    backgroundColor: palette.surfaceContainerHighest,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Play random speed dial track"
              >
                <View style={styles.randomDots}>
                  {[0, 1, 2].map((dot) => (
                    <View
                      key={dot}
                      style={[styles.randomDot, { backgroundColor: palette.primary }]}
                    />
                  ))}
                </View>
              </YumaPressable>
            );
          }

          const meta = getItemMeta(tile.item);
          const FallbackIcon =
            tile.item.kind === 'artist'
              ? UserRound
              : tile.item.kind === 'album'
                ? Disc3
                : tile.item.kind === 'playlist'
                  ? ListMusic
                  : Music2;

          return (
            <YumaPressable
              key={meta.key}
              onPress={() => onItemPress(tile.item)}
              onLongPress={onItemLongPress ? () => onItemLongPress(tile.item) : undefined}
              pressedScale={0.96}
              style={[
                styles.tile,
                {
                  width: tileSize,
                  height: tileSize,
                  backgroundColor: palette.surfaceContainerHigh,
                  borderColor: palette.glassBorder,
                  borderRadius: meta.isArtist ? tileSize / 2 : Radius.md + 4,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Speed dial: ${meta.title}`}
            >
              {meta.imageUrl ? (
                <Image
                  source={{ uri: meta.imageUrl }}
                  recyclingKey={meta.key}
                  cachePolicy="memory-disk"
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={180}
                />
              ) : (
                <FallbackIcon size={28} color={palette.onSurfaceVariant} />
              )}

              <LinearGradient
                colors={['transparent', hexToRgba('#000000', 0.78)]}
                locations={[0.45, 1]}
                style={StyleSheet.absoluteFill}
              />

              <View style={styles.pinDot}>
                <Pin size={10} color={palette.primary} />
              </View>

              <Text
                numberOfLines={2}
                style={[styles.tileTitle, meta.isArtist ? styles.centerText : null]}
              >
                {meta.title}
              </Text>
            </YumaPressable>
          );
        })}
      </View>
    ),
    [innerWidth, onItemLongPress, onItemPress, onRandomPress, palette, tileSize]
  );

  if (pages.length === 0) return null;

  return (
    <View
      style={[
        styles.surface,
        {
          backgroundColor: palette.surfaceContainer,
          borderColor: hexToRgba(palette.glassBorder, 0.7),
        },
        style,
      ]}
    >
      <FlatList
        horizontal
        pagingEnabled
        data={pages}
        keyExtractor={keyExtractor}
        getItemLayout={getItemLayout}
        showsHorizontalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        initialNumToRender={1}
        maxToRenderPerBatch={1}
        windowSize={3}
        removeClippedSubviews={Platform.OS === 'android'}
        renderItem={renderPage}
      />

      {pages.length > 1 ? (
        <View style={styles.dotsRow}>
          {pages.map((_, idx) => {
            const active = idx === activePage;
            return (
              <View
                key={`sd_dot_${idx}`}
                style={[
                  styles.dot,
                  {
                    width: active ? 22 : 8,
                    backgroundColor: active
                      ? palette.primary
                      : palette.surfaceContainerHighest,
                  },
                ]}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    borderRadius: Radius.sheetList,
    padding: 12,
    borderWidth: 0.5,
  },
  page: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: TILE_GAP,
  },
  tile: {
    overflow: 'hidden',
    borderWidth: 0.5,
    justifyContent: 'flex-end',
    alignItems: 'center',
    padding: Spacing.sm,
  },
  randomTile: {
    borderRadius: Radius.md + 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  randomDots: {
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  randomDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  pinDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTitle: {
    width: '100%',
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
    lineHeight: 14.5,
    color: '#FFFFFF',
  },
  centerText: {
    textAlign: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  dot: {
    height: 8,
    borderRadius: Radius.pill,
  },
});
