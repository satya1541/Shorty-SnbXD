import { BlurView } from 'expo-blur';
import { Home, Library, Search } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useBackdropRecession } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Motion, Radius, Spacing } from '@/theme/tokens';

/** Minimal structural match for Expo Router / React Navigation `BottomTabBarProps`. */
export interface NavTabRoute {
  key: string;
  name: string;
  params?: object;
}

export interface NavTabDescriptor {
  options: {
    title?: string;
    tabBarLabel?: string | ((...args: never[]) => React.ReactNode);
    tabBarAccessibilityLabel?: string;
  };
}

export interface FloatingNavIslandProps {
  state: {
    index: number;
    routes: NavTabRoute[];
  };
  descriptors?: Record<string, NavTabDescriptor>;
  navigation?: {
    navigate: (name: string, params?: object) => void;
    emit: (event: {
      type: 'tabPress' | 'tabLongPress';
      target: string;
      canPreventDefault?: boolean;
    }) => { defaultPrevented?: boolean };
  };
  /** Expo Router SDK 58 / React Navigation tabBar emitter API. */
  emitter?: {
    emit: (event: {
      type: 'tabPress' | 'tabLongPress';
      target: string;
      canPreventDefault?: boolean;
    }) => unknown;
  };
  /** Expo Router SDK 58 / React Navigation tabBar navigation helper. */
  navigateToTab?: (routeKey: string) => void;
  /** Optional scroll-hide visibility factor (0 = hidden below screen, 1 = visible). */
  visibilityFactor?: SharedValue<number>;
  style?: StyleProp<ViewStyle>;
}

const DOCK_HORIZONTAL_PADDING = 6;
const DOCK_VERTICAL_PADDING = 5;
const DOCK_MAX_WIDTH = 360;

interface TabMeta {
  label: string;
  renderIcon: (color: string, active: boolean) => React.ReactNode;
}

function getTabMeta(routeName: string, fallbackTitle?: string): TabMeta {
  const lower = routeName.toLowerCase();
  if (lower === 'search' || lower.includes('search')) {
    return {
      label: fallbackTitle ?? 'Search',
      renderIcon: (color, active) => (
        <Search size={20} color={color} strokeWidth={active ? 2.5 : 2} />
      ),
    };
  }
  if (lower === 'library' || lower.includes('library')) {
    return {
      label: fallbackTitle ?? 'Library',
      renderIcon: (color, active) => (
        <Library size={20} color={color} strokeWidth={active ? 2.5 : 2} />
      ),
    };
  }
  return {
    label: fallbackTitle ?? 'Home',
    renderIcon: (color, active) => (
      <Home size={20} color={color} strokeWidth={active ? 2.5 : 2} />
    ),
  };
}

/**
 * YumaPlayer YDS 2.2 floating translucent/blurred capsule navigation dock.
 * Features:
 * - Animated sliding active pill (`palette.primary` tinted capsule)
 * - Long-press horizontal scrub across tabs with haptic ticks
 * - Scroll-hide `visibilityFactor` support
 * - Static `BlurView` frosted chrome (blur intensity is NEVER animated)
 */
export function FloatingNavIsland({
  state,
  descriptors,
  navigation,
  emitter,
  navigateToTab,
  visibilityFactor,
  style,
}: FloatingNavIslandProps) {
  const { palette, appearance, isDark, haptics } = useTheme();
  const { isTablet, isLargeTablet } = useTabletLayout();
  const insets = useSafeAreaInsets();
  const { progress: sheetProgress } = useBackdropRecession();

  const routeCount = Math.max(1, state.routes.length);
  const [innerWidth, setInnerWidth] = useState(0);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);

  const tabWidth = innerWidth > 0 ? innerWidth / routeCount : 0;
  const activeIndexSV = useSharedValue(state.index);
  const pillWidthScaleSV = useSharedValue(1);
  const dockScaleSV = useSharedValue(1);
  const dockRepelXSV = useSharedValue(0);
  const dockRepelYSV = useSharedValue(0);
  const tabWidthSV = useSharedValue(tabWidth);
  const routeCountSV = useSharedValue(routeCount);
  const isScrubbingSV = useSharedValue(0);
  const lastScrubIndexSV = useSharedValue(state.index);

  const routesRef = useRef(state.routes);
  routesRef.current = state.routes;

  useEffect(() => {
    tabWidthSV.value = tabWidth;
  }, [tabWidth, tabWidthSV]);

  useEffect(() => {
    routeCountSV.value = routeCount;
  }, [routeCount, routeCountSV]);

  useEffect(() => {
    if (isScrubbingSV.value > 0.5) return;
    if (appearance.reduceMotion) {
      activeIndexSV.value = state.index;
    } else {
      activeIndexSV.value = withSpring(state.index, Motion.liquidTabSpring);
    }
  }, [state.index, appearance.reduceMotion, activeIndexSV, isScrubbingSV]);

  const handleTrackLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0) setInnerWidth(nextWidth);
  }, []);

  const navigateToIndex = useCallback(
    (index: number) => {
      const target = routesRef.current[index];
      if (!target) return;
      const emitFn = emitter?.emit ?? navigation?.emit;
      const event = emitFn
        ? emitFn({
            type: 'tabPress',
            target: target.key,
            canPreventDefault: true,
          })
        : null;
      const defaultPrevented =
        typeof event === 'object' &&
        event !== null &&
        'defaultPrevented' in event &&
        Boolean((event as { defaultPrevented?: unknown }).defaultPrevented);
      if (!defaultPrevented && index !== state.index) {
        if (navigateToTab) {
          navigateToTab(target.key);
        } else if (navigation) {
          navigation.navigate(target.name, target.params);
        }
      }
    },
    [emitter, navigateToTab, navigation, state.index]
  );

  const handleSimplePress = useCallback(
    (index: number) => {
      haptics.click();
      navigateToIndex(index);
    },
    [haptics, navigateToIndex]
  );

  const onScrubTick = useCallback(
    (index: number) => {
      haptics.segmentTick();
      setScrubIndex(index);
    },
    [haptics]
  );

  const onScrubStart = useCallback(
    (index: number) => {
      haptics.longPress();
      setScrubIndex(index);
    },
    [haptics]
  );

  const onScrubCommit = useCallback(
    (index: number) => {
      setScrubIndex(null);
      navigateToIndex(index);
    },
    [navigateToIndex]
  );

  const onScrubCancel = useCallback(() => {
    setScrubIndex(null);
  }, []);

  // Long-press horizontal scrub with liquid stretch (1.28x) + 2D anti-magnetic dock repulsion
  // Matches YumaPlayer NavigationTabSelectorState.kt & NavigationBarRepulsionState.kt
  const scrubGesture = usePanGesture({
    activateAfterLongPress: 200,
    minDistance: 0,
    onActivate: (event) => {
      'worklet';
      const tw = tabWidthSV.value;
      const count = routeCountSV.value;
      if (tw <= 0 || count <= 0) return;
      const totalW = tw * count;
      const normX = Math.max(-1, Math.min(1, (event.x - totalW / 2) / Math.max(1, totalW / 2)));
      const rawIdx = Math.floor(event.x / tw);
      const clamped = Math.max(0, Math.min(count - 1, rawIdx));
      isScrubbingSV.value = 1;
      lastScrubIndexSV.value = clamped;
      activeIndexSV.value = withSpring(clamped, Motion.snappySpring);
      dockScaleSV.value = withSpring(1.019, { damping: 24, stiffness: 280 });
      dockRepelXSV.value = withSpring(-normX * 4, { damping: 22, stiffness: 260 });
      dockRepelYSV.value = withSpring(-2, { damping: 22, stiffness: 260 });
      scheduleOnRN(onScrubStart, clamped);
    },
    onUpdate: (event) => {
      'worklet';
      const tw = tabWidthSV.value;
      const count = routeCountSV.value;
      if (tw <= 0 || count <= 0) return;
      const totalW = tw * count;
      const normX = Math.max(-1, Math.min(1, (event.x - totalW / 2) / Math.max(1, totalW / 2)));
      const rawIdx = Math.floor(event.x / tw);
      const clamped = Math.max(0, Math.min(count - 1, rawIdx));
      const continuous = Math.max(0, Math.min(count - 1, event.x / tw - 0.5));
      const frac = continuous - Math.floor(continuous);
      const stretch = 1 + 0.28 * (4 * frac * (1 - frac));
      activeIndexSV.value = continuous;
      pillWidthScaleSV.value = stretch;
      dockRepelXSV.value = -normX * 5;
      if (clamped !== lastScrubIndexSV.value) {
        lastScrubIndexSV.value = clamped;
        scheduleOnRN(onScrubTick, clamped);
      }
    },
    onFinalize: (event) => {
      'worklet';
      if (isScrubbingSV.value < 0.5) return;
      isScrubbingSV.value = 0;
      const targetIdx = lastScrubIndexSV.value;
      pillWidthScaleSV.value = withSpring(1, { damping: 14, stiffness: 320 });
      dockScaleSV.value = withSpring(1, { damping: 10, stiffness: 250 });
      dockRepelXSV.value = withSpring(0, { damping: 12, stiffness: 300 });
      dockRepelYSV.value = withSpring(0, { damping: 12, stiffness: 300 });
      if (!event.canceled) {
        activeIndexSV.value = withSpring(targetIdx, Motion.liquidTabSpring);
        scheduleOnRN(onScrubCommit, targetIdx);
      } else {
        scheduleOnRN(onScrubCancel);
      }
    },
  });

  const containerAnimatedStyle = useAnimatedStyle(() => {
    const vis = visibilityFactor ? Math.min(1, Math.max(0, visibilityFactor.value)) : 1;
    const sheetHide = Math.min(1, Math.max(0, sheetProgress.value * 1.4));
    const effective = vis * (1 - sheetHide);
    return {
      opacity: effective,
      transform: [
        { translateX: dockRepelXSV.value },
        { translateY: (1 - effective) * 96 + dockRepelYSV.value },
        { scale: dockScaleSV.value },
      ],
    };
  });

  const pillAnimatedStyle = useAnimatedStyle(() => {
    const tw = tabWidthSV.value;
    if (tw <= 0) return { opacity: 0 };
    const w = tw * pillWidthScaleSV.value;
    const center = (activeIndexSV.value + 0.5) * tw;
    return {
      opacity: 1,
      width: w,
      transform: [
        { translateX: center - w / 2 },
        { scaleY: 1 + isScrubbingSV.value * 0.05 },
      ],
    };
  });

  // Live BlurView over animated particles causes heavy GPU redraws on Android 12+.
  // Keep native UIBlurEffect on iOS and crisp frosted translucent chrome on Android.
  const useStaticBlur = appearance.showBlurChrome && Platform.OS === 'ios';
  const bottomOffset = Math.max(insets.bottom, 10) + 6;
  const fallbackBg = isDark
    ? hexToRgba(palette.surfaceContainerHigh, 0.9)
    : hexToRgba(palette.surfaceContainerLowest, 0.94);
  const tintOverlay = isDark
    ? hexToRgba(palette.surfaceContainer, 0.62)
    : hexToRgba(palette.surfaceContainerLowest, 0.66);

  const items = useMemo(
    () =>
      state.routes.map((route) => {
        const desc = descriptors?.[route.key];
        const title =
          typeof desc?.options?.tabBarLabel === 'string'
            ? desc.options.tabBarLabel
            : desc?.options?.title;
        return {
          route,
          desc,
          meta: getTabMeta(route.name, title),
        };
      }),
    [state.routes, descriptors]
  );

  const displayedActiveIndex = scrubIndex ?? state.index;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { bottom: bottomOffset },
        containerAnimatedStyle,
        style,
      ]}
    >
      <View
        style={[
          styles.island,
          isTablet && {
            maxWidth: isLargeTablet ? 480 : 420,
          },
          {
            borderColor: palette.glassBorder,
            borderTopColor: hexToRgba(isDark ? '#FFFFFF' : '#141416', isDark ? 0.22 : 0.12),
            shadowColor: '#000000',
          },
        ]}
      >
        {useStaticBlur ? (
          <BlurView
            intensity={isDark ? 42 : 52}
            tint={isDark ? 'dark' : 'light'}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: useStaticBlur ? tintOverlay : fallbackBg },
          ]}
        />

        <GestureDetector gesture={scrubGesture}>
          <View style={styles.track} onLayout={handleTrackLayout}>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.activePill,
                {
                  backgroundColor: hexToRgba(palette.primary, isDark ? 0.24 : 0.18),
                  borderColor: hexToRgba(palette.primary, isDark ? 0.42 : 0.34),
                },
                pillAnimatedStyle,
              ]}
            />

            {items.map(({ route, desc, meta }, index) => {
              const isFocused = displayedActiveIndex === index;
              const iconColor = isFocused ? palette.primary : palette.onSurfaceVariant;
              return (
                <Pressable
                  key={route.key}
                  onPress={() => handleSimplePress(index)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: state.index === index }}
                  accessibilityLabel={desc?.options?.tabBarAccessibilityLabel ?? meta.label}
                  style={[styles.tabButton, isTablet && styles.tabButtonTablet]}
                >
                  {meta.renderIcon(iconColor, isFocused)}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.tabLabel,
                      isTablet && styles.tabLabelTablet,
                      {
                        color: iconColor,
                        fontFamily: isFocused ? FontFamily.semibold : FontFamily.medium,
                      },
                    ]}
                  >
                    {meta.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </GestureDetector>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    alignItems: 'center',
    zIndex: 40,
  },
  island: {
    width: '100%',
    maxWidth: DOCK_MAX_WIDTH,
    height: Spacing.navBarHeight,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 0.75,
    overflow: 'hidden',
    paddingHorizontal: DOCK_HORIZONTAL_PADDING,
    paddingVertical: DOCK_VERTICAL_PADDING,
    elevation: 10,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.32,
    shadowRadius: 18,
  },
  track: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  activePill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 0.75,
  },
  tabButton: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    zIndex: 2,
  },
  tabButtonTablet: {
    flexDirection: 'row',
    gap: 8,
  },
  tabLabel: {
    fontSize: 10.5,
    lineHeight: 13,
    letterSpacing: 0.15,
  },
  tabLabelTablet: {
    fontSize: 13,
    lineHeight: 16,
  },
});
