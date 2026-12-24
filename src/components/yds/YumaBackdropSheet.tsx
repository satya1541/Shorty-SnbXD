import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';
import { Motion } from '@/theme/tokens';

export interface BackdropRecessionSetOpenOptions {
  /** Skip triggering the default spring when the caller already launched a UI-thread animation. */
  skipAnimation?: boolean;
}

export interface BackdropRecessionContextValue {
  /** Normalized expansion progress: 0 = rest, 1 = fully recessed sheet open. */
  progress: SharedValue<number>;
  /** Whether a backdrop-recessing sheet is currently open. */
  isOpen: boolean;
  /** Imperatively set recession progress (0..1) from sheet drag gestures. */
  setProgress: (value: number) => void;
  /** Smoothly spring to open (1) or closed (0). */
  setOpen: (open: boolean, options?: BackdropRecessionSetOpenOptions) => void;
}

const BackdropRecessionContext = createContext<BackdropRecessionContextValue | null>(null);

export interface BackdropRecessionProviderProps {
  children: React.ReactNode;
}

/**
 * Coordinates YumaPlayer's modal sheet backdrop recession:
 * opening the Full Player sheet scales the underlying app shell to `0.92`
 * with `borderRadius: 28` and a subtle scrim overlay.
 */
export function BackdropRecessionProvider({ children }: BackdropRecessionProviderProps) {
  const { appearance } = useTheme();
  const progress = useSharedValue(0);
  const [isOpen, setIsOpen] = useState(false);

  const setProgress = useCallback(
    (value: number) => {
      const clamped = Math.min(1, Math.max(0, value));
      progress.value = clamped;
    },
    [progress]
  );

  const setOpen = useCallback(
    (open: boolean, options?: BackdropRecessionSetOpenOptions) => {
      setIsOpen(open);
      if (options?.skipAnimation) {
        return;
      }
      const target = open ? 1 : 0;
      if (appearance.reduceMotion) {
        progress.value = target;
        return;
      }
      progress.value = withSpring(target, Motion.sheetSpring);
    },
    [appearance.reduceMotion, progress]
  );

  const value = useMemo<BackdropRecessionContextValue>(
    () => ({
      progress,
      isOpen,
      setProgress,
      setOpen,
    }),
    [progress, isOpen, setProgress, setOpen]
  );

  return (
    <BackdropRecessionContext.Provider value={value}>
      {children}
    </BackdropRecessionContext.Provider>
  );
}

/**
 * Hook for Full Player / modal sheets to drive backdrop recession on the root shell.
 * Throws if used outside `BackdropRecessionProvider` unless called with fallback.
 */
export function useBackdropRecession(): BackdropRecessionContextValue {
  const context = useContext(BackdropRecessionContext);
  if (!context) {
    throw new Error('useBackdropRecession must be used inside BackdropRecessionProvider');
  }
  return context;
}

export interface YumaBackdropShellProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Wraps the active navigation stack / tab shell so it scales to `0.92` with
 * rounded `28px` corners and a dimming scrim when the Full Player sheet opens.
 */
export function YumaBackdropShell({ children, style }: YumaBackdropShellProps) {
  const { appearance } = useTheme();
  const { progress, isOpen } = useBackdropRecession();

  const shellAnimatedStyle = useAnimatedStyle(() => {
    if (appearance.reduceMotion) {
      return {
        transform: [{ scale: 1 }],
        borderRadius: 0,
      };
    }
    const p = Math.min(1, Math.max(0, progress.value));
    const scale = 1 - Motion.backdropDelta * p;
    const borderRadius = Motion.backdropRadius * p;
    return {
      transform: [{ scale }],
      borderRadius,
    };
  });

  const scrimAnimatedStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.value));
    return {
      opacity: p * Motion.scrimMaxAlpha,
    };
  });

  return (
    <View style={[styles.outer, style]}>
      <Animated.View
        renderToHardwareTextureAndroid={isOpen}
        style={[styles.shell, shellAnimatedStyle]}
      >
        {children}
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.scrim, scrimAnimatedStyle]}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  shell: {
    flex: 1,
    overflow: 'hidden',
  },
  scrim: {
    backgroundColor: '#000000',
  },
});
