import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowRight, Music2, Pause, Play } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef } from 'react';
import {
  AppState,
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

import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { upscaleThumbnailUrl } from '@/services/api/utils';
import { hexToRgba } from '@/theme/palette';
import { FontFamily } from '@/theme/tokens';

// YumaPlayer HeroCarouselTokens.kt exact constants
const HERO_ADVANCE_MS = 5500;
const HERO_DIM = 0.18;
const SCRIM_TOP_END = 0.28;
const SCRIM_TOP_MID_RATIO = 0.475;
const SCRIM_BOTTOM_START = 0.54;
const SCRIM_BOTTOM_END = 0.96;

function heroScrimBlack(gradient: number): string {
  const alpha = 1 - (1 - HERO_DIM) * (1 - gradient);
  return `rgba(0,0,0,${alpha.toFixed(3)})`;
}

export function getHeroCarouselHeight(screenWidth: number, screenHeight: number): number {
  if (screenWidth >= 840) return 500;
  if (screenWidth >= 600) return 450;
  // Matches YumaPlayer HomeLayoutConfig.kt (560dp on phones), capped for compact screens
  return Math.round(Math.min(540, Math.max(430, screenHeight * 0.6)));
}

export interface HeroCarouselItem {
  id: string;
  eyebrow?: string;
  prefix?: string;
  seedCoverUrl?: string | null;
  isRoundSeed?: boolean;
  title: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  accentColor?: string;
  actionLabel?: string;
  isViewAction?: boolean;
  isPlayingThis?: boolean;
}

export interface HeroCarouselProps {
  items: HeroCarouselItem[];
  scrollY?: SharedValue<number>;
  onItemPress: (item: HeroCarouselItem) => void;
  onPlayPress?: (item: HeroCarouselItem) => void;
  onItemLongPress?: (item: HeroCarouselItem) => void;
  autoAdvance?: boolean;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

const AnimatedFlatList = Animated.createAnimatedComponent(FlatList<HeroCarouselItem>);

interface HeroParallaxSlideProps {
  item: HeroCarouselItem;
  index: number;
  width: number;
  heroHeight: number;
  scrollX: SharedValue<number>;
  scrollY?: SharedValue<number>;
  onItemPress: (item: HeroCarouselItem) => void;
  onPlayPress?: (item: HeroCarouselItem) => void;
  onItemLongPress?: (item: HeroCarouselItem) => void;
  backgroundColor: string;
  surfaceContainerHigh: string;
  accentColor: string;
}

const HeroParallaxSlide = React.memo(function HeroParallaxSlide({
  item,
  index,
  width,
  heroHeight,
  scrollX,
  scrollY,
  onItemPress,
  onPlayPress,
  onItemLongPress,
  backgroundColor,
  surfaceContainerHigh,
  accentColor,
}: HeroParallaxSlideProps) {
  const { appearance } = useTheme();

  const mediaStyle = useAnimatedStyle(() => {
    if (appearance.reduceMotion) return {};
    const d = (scrollX.value - index * width) / Math.max(1, width);
    const clampedD = Math.max(-1, Math.min(1, d));
    const vScroll = scrollY ? Math.max(0, Math.min(1, scrollY.value / 360)) : 0;
    const scale = 1 + Math.abs(clampedD) * 0.22 + vScroll * 0.18;
    const translateX = clampedD * width * 0.18;
    return {
      transform: [{ translateX }, { scale }],
      opacity: interpolate(vScroll, [0.35, 0.95], [1, 0.35], Extrapolation.CLAMP),
    };
  });

  const blurStyle = useAnimatedStyle(() => {
    if (appearance.reduceMotion) return { opacity: 0 };
    const d = (scrollX.value - index * width) / Math.max(1, width);
    return {
      opacity: interpolate(Math.abs(d), [0.02, 0.42], [0, 1], Extrapolation.CLAMP),
    };
  });

  const textStyle = useAnimatedStyle(() => {
    if (appearance.reduceMotion) return {};
    const d = (scrollX.value - index * width) / Math.max(1, width);
    return {
      transform: [{ translateX: d * width * 0.42 }],
      opacity: interpolate(Math.abs(d), [0, 0.4], [1, 0], Extrapolation.CLAMP),
    };
  });

  const eyebrowLabel = item.isPlayingThis ? 'Now playing' : item.eyebrow || 'Quick picks';
  const resolvedActionLabel =
    item.actionLabel ??
    (item.isViewAction ? 'View' : item.isPlayingThis ? 'Pause' : 'Play');

  return (
    <YumaPressable
      onPress={() => onItemPress(item)}
      onLongPress={onItemLongPress ? () => onItemLongPress(item) : undefined}
      pressedScale={1}
      style={[
        styles.slide,
        {
          width,
          height: heroHeight,
          backgroundColor: surfaceContainerHigh,
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={item.title}
    >
      {/* Parallax media layer (HeroPageWipe.kt + heroScrollCoverMotion + focus-pull blur wipe) */}
      <Animated.View style={[StyleSheet.absoluteFill, mediaStyle]}>
        {item.imageUrl ? (
          <>
            <Image
              source={{ uri: upscaleThumbnailUrl(item.imageUrl, 1200) ?? item.imageUrl }}
              recyclingKey={item.id}
              cachePolicy="memory-disk"
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={260}
            />
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, blurStyle]}
            >
              <Image
                source={{ uri: upscaleThumbnailUrl(item.imageUrl, 1200) ?? item.imageUrl }}
                recyclingKey={`${item.id}_blur`}
                cachePolicy="memory-disk"
                blurRadius={Platform.OS === 'ios' ? 26 : 16}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
              />
            </Animated.View>
          </>
        ) : (
          <View style={[styles.fallbackBg, { backgroundColor: hexToRgba(accentColor, 0.24) }]}>
            <Music2 size={64} color={hexToRgba(accentColor, 0.55)} />
          </View>
        )}
      </Animated.View>

      {/* Exact YumaPlayer HeroScrims() */}
      <LinearGradient
        colors={[
          heroScrimBlack(0.7),
          heroScrimBlack(0.38),
          heroScrimBlack(0),
          heroScrimBlack(0),
          heroScrimBlack(0.32),
          heroScrimBlack(0.68),
          heroScrimBlack(0.78),
        ]}
        locations={[
          0,
          SCRIM_TOP_END * SCRIM_TOP_MID_RATIO,
          SCRIM_TOP_END,
          SCRIM_BOTTOM_START,
          0.74,
          SCRIM_BOTTOM_END,
          1,
        ]}
        style={StyleSheet.absoluteFill}
      />

      {/* Smooth bottom dissolve into Home background */}
      <LinearGradient
        colors={[
          'transparent',
          hexToRgba(backgroundColor, 0.14),
          hexToRgba(backgroundColor, 0.44),
          hexToRgba(backgroundColor, 0.78),
          backgroundColor,
        ]}
        locations={[0.56, 0.72, 0.84, 0.94, 1]}
        style={StyleSheet.absoluteFill}
      />

      {/* Parallax bottom-left editorial copy + #FFFFFFE0 action pill */}
      <Animated.View style={[styles.content, textStyle]}>
        {item.seedCoverUrl || item.prefix ? (
          <View style={styles.eyebrowRow}>
            {item.prefix ? (
              <Text numberOfLines={1} style={styles.eyebrowPrefix}>
                {item.prefix}
              </Text>
            ) : null}
            {item.seedCoverUrl ? (
              <Image
                source={{ uri: item.seedCoverUrl }}
                recyclingKey={item.seedCoverUrl}
                cachePolicy="memory-disk"
                style={[
                  styles.seedThumb,
                  { borderRadius: item.isRoundSeed ? 9 : 4 },
                ]}
                contentFit="cover"
              />
            ) : null}
            <Text numberOfLines={1} style={styles.eyebrowTextStrong}>
              {eyebrowLabel}
            </Text>
          </View>
        ) : (
          <Text numberOfLines={1} style={styles.eyebrowText}>
            {eyebrowLabel}
          </Text>
        )}

        <Text numberOfLines={1} style={styles.title}>
          {item.title}
        </Text>

        {item.subtitle ? (
          <Text numberOfLines={1} style={styles.subtitle}>
            {item.subtitle}
          </Text>
        ) : (
          <View style={styles.subtitleSpacer} />
        )}

        <YumaPressable
          onPress={() => (onPlayPress ? onPlayPress(item) : onItemPress(item))}
          onLongPress={onItemLongPress ? () => onItemLongPress(item) : undefined}
          pressedScale={0.95}
          style={styles.actionPill}
          accessibilityRole="button"
          accessibilityLabel={`${resolvedActionLabel} ${item.title}`}
          hitSlop={6}
        >
          {!item.isViewAction ? (
            item.isPlayingThis ? (
              <Pause size={15} color="#1E1E1E" fill="#1E1E1E" />
            ) : (
              <Play size={15} color="#1E1E1E" fill="#1E1E1E" />
            )
          ) : null}
          <Text style={styles.actionPillText}>{resolvedActionLabel}</Text>
          {item.isViewAction ? (
            <ArrowRight size={15} color="#1E1E1E" strokeWidth={2.4} />
          ) : null}
        </YumaPressable>
      </Animated.View>
    </YumaPressable>
  );
});

/**
 * Full-bleed edge-to-edge YumaPlayer HeroCarousel + HeroMediaCard parity.
 */
export function HeroCarousel({
  items,
  scrollY,
  onItemPress,
  onPlayPress,
  onItemLongPress,
  autoAdvance = true,
  height,
  style,
}: HeroCarouselProps) {
  const { palette, appearance } = useTheme();
  const { width, height: windowHeight } = useWindowDimensions();
  const heroHeight = height ?? getHeroCarouselHeight(width, windowHeight);

  const listRef = useRef<FlatList<HeroCarouselItem>>(null);
  const scrollX = useSharedValue(0);
  const activeIndexRef = useRef(0);
  const isDraggingRef = useRef(false);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollX.value = e.contentOffset.x;
    },
  });

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const idx = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width));
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      activeIndexRef.current = clamped;
    },
    [items.length, width]
  );

  // Auto-advance every 5.5s (matching HeroCarouselTokens.HeroAdvanceMillis).
  // Stopped when app is backgrounded/inactive to avoid idle background JS wakeups.
  useEffect(() => {
    if (!autoAdvance || appearance.reduceMotion || items.length <= 1) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const stopTimer = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const startTimer = () => {
      stopTimer();
      if (AppState.currentState !== 'active') return;
      timer = setInterval(() => {
        if (AppState.currentState !== 'active' || isDraggingRef.current) return;
        const next = (activeIndexRef.current + 1) % items.length;
        activeIndexRef.current = next;
        try {
          listRef.current?.scrollToIndex({ index: next, animated: true });
        } catch {
          // Ignore if FlatList is not measured yet
        }
      }, HERO_ADVANCE_MS);
    };

    startTimer();
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        startTimer();
      } else {
        stopTimer();
      }
    });

    return () => {
      stopTimer();
      appStateSub.remove();
    };
  }, [appearance.reduceMotion, autoAdvance, items.length]);

  const keyExtractor = useCallback((item: HeroCarouselItem) => item.id, []);

  const getItemLayout = useCallback(
    (_data: ArrayLike<HeroCarouselItem> | null | undefined, index: number) => ({
      length: width,
      offset: width * index,
      index,
    }),
    [width]
  );

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<HeroCarouselItem>) => (
      <HeroParallaxSlide
        item={item}
        index={index}
        width={width}
        heroHeight={heroHeight}
        scrollX={scrollX}
        scrollY={scrollY}
        onItemPress={onItemPress}
        onPlayPress={onPlayPress}
        onItemLongPress={onItemLongPress}
        backgroundColor={palette.background}
        surfaceContainerHigh={palette.surfaceContainerHigh}
        accentColor={item.accentColor ?? palette.primary}
      />
    ),
    [
      heroHeight,
      onItemLongPress,
      onItemPress,
      onPlayPress,
      palette.background,
      palette.primary,
      palette.surfaceContainerHigh,
      scrollX,
      scrollY,
      width,
    ]
  );

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
  }, []);

  const handleScrollEndDrag = useCallback(() => {
    isDraggingRef.current = false;
  }, []);

  if (items.length === 0) return null;

  return (
    <View style={[styles.container, { height: heroHeight }, style]}>
      <AnimatedFlatList
        ref={listRef}
        horizontal
        pagingEnabled
        data={items}
        keyExtractor={keyExtractor}
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        getItemLayout={getItemLayout}
        scrollEventThrottle={16}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        removeClippedSubviews={Platform.OS === 'android'}
        renderItem={renderItem}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    overflow: 'hidden',
  },
  slide: {
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  fallbackBg: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    width: '100%',
    paddingHorizontal: 20,
    paddingBottom: 28,
    alignItems: 'flex-start',
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  eyebrowPrefix: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 16,
    color: 'rgba(255,255,255,0.78)',
  },
  seedThumb: {
    width: 18,
    height: 18,
  },
  eyebrowText: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
    lineHeight: 16,
    color: 'rgba(255,255,255,0.82)',
    marginBottom: 2,
  },
  eyebrowTextStrong: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
    lineHeight: 16,
    color: '#FFFFFF',
    flexShrink: 1,
  },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 25,
    lineHeight: 30,
    color: '#FFFFFF',
    letterSpacing: -0.4,
    marginTop: 1,
    marginBottom: 2,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 14.5,
    lineHeight: 20,
    color: 'rgba(255,255,255,0.82)',
    marginBottom: 12,
  },
  subtitleSpacer: {
    height: 12,
  },
  actionPill: {
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.88)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 6,
  },
  actionPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
    lineHeight: 17,
    color: '#1E1E1E',
  },
});
