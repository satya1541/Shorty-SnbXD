/**
 * Yuma Design System (YDS) 2.2 tokens for Shorty.
 * Ported from YumaPlayer-main `docs/design/YDS.md`, `SettingsDimensions.kt`,
 * `SheetMotionTokens.kt`, `YumaMotion.kt`, and `Type.kt`.
 */

import { Doto_800ExtraBold } from '@expo-google-fonts/doto/800ExtraBold';
import { Poppins_400Regular } from '@expo-google-fonts/poppins/400Regular';
import { Poppins_500Medium } from '@expo-google-fonts/poppins/500Medium';
import { Poppins_600SemiBold } from '@expo-google-fonts/poppins/600SemiBold';
import { Poppins_700Bold } from '@expo-google-fonts/poppins/700Bold';
import { Poppins_800ExtraBold } from '@expo-google-fonts/poppins/800ExtraBold';
import type { TextStyle } from 'react-native';
import type { WithSpringConfig } from 'react-native-reanimated';

export type YumaSegmentPosition = 'single' | 'first' | 'middle' | 'last';

export const Spacing = {
  segmentGap: 1.5,
  section: 12,
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  rowMinHeight: 72,
  primaryActionHeight: 56,
  minTouchTarget: 48,
  iconBoxSize: 46,
  navBarHeight: 68,
} as const;

export const Radius = {
  segmentInner: 5,
  sm: 12,
  md: 16,
  segmentOuter: 22,
  sheetList: 24,
  sheet: 28,
  pill: 9999,
} as const;

export const GlassBorderThickness = 0.5;

/** Top and bottom border gradient alphas per segmented row position (YDS 2.2). */
export const GlassAlphas: Record<YumaSegmentPosition, readonly [number, number]> = {
  single: [0.2, 0.04],
  first: [0.2, 0.08],
  middle: [0.08, 0.08],
  last: [0.08, 0.04],
} as const;

export function getSegmentPosition(index: number, count: number): YumaSegmentPosition {
  if (count <= 1) return 'single';
  if (index <= 0) return 'first';
  if (index >= count - 1) return 'last';
  return 'middle';
}

export interface SegmentCornerRadii {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomRightRadius: number;
  borderBottomLeftRadius: number;
}

export function getSegmentRadii(position: YumaSegmentPosition): SegmentCornerRadii {
  const outer = Radius.segmentOuter;
  const inner = Radius.segmentInner;
  switch (position) {
    case 'single':
      return {
        borderTopLeftRadius: outer,
        borderTopRightRadius: outer,
        borderBottomRightRadius: outer,
        borderBottomLeftRadius: outer,
      };
    case 'first':
      return {
        borderTopLeftRadius: outer,
        borderTopRightRadius: outer,
        borderBottomRightRadius: inner,
        borderBottomLeftRadius: inner,
      };
    case 'middle':
      return {
        borderTopLeftRadius: inner,
        borderTopRightRadius: inner,
        borderBottomRightRadius: inner,
        borderBottomLeftRadius: inner,
      };
    case 'last':
      return {
        borderTopLeftRadius: inner,
        borderTopRightRadius: inner,
        borderBottomRightRadius: outer,
        borderBottomLeftRadius: outer,
      };
  }
}

export const FontFamily = {
  regular: 'Poppins_400Regular',
  medium: 'Poppins_500Medium',
  semibold: 'Poppins_600SemiBold',
  bold: 'Poppins_700Bold',
  extrabold: 'Poppins_800ExtraBold',
  doto: 'Doto_800ExtraBold',
} as const;

/** Font asset map ready for `expo-font` `useFonts(POPPINS_FONT_ASSETS)`. */
export const POPPINS_FONT_ASSETS = {
  Poppins_400Regular,
  Poppins_500Medium,
  Poppins_600SemiBold,
  Poppins_700Bold,
  Poppins_800ExtraBold,
  Doto_800ExtraBold,
} as const;

export const Typography: Record<string, TextStyle> = {
  displayLarge: {
    fontFamily: FontFamily.extrabold,
    fontSize: 57,
    lineHeight: 64,
    letterSpacing: -0.5,
  },
  displayMedium: {
    fontFamily: FontFamily.extrabold,
    fontSize: 45,
    lineHeight: 52,
    letterSpacing: -0.25,
  },
  displaySmall: {
    fontFamily: FontFamily.bold,
    fontSize: 36,
    lineHeight: 44,
    letterSpacing: 0,
  },
  headlineLarge: {
    fontFamily: FontFamily.bold,
    fontSize: 32,
    lineHeight: 40,
    letterSpacing: 0,
  },
  headlineMedium: {
    fontFamily: FontFamily.bold,
    fontSize: 28,
    lineHeight: 36,
    letterSpacing: 0,
  },
  headlineSmall: {
    fontFamily: FontFamily.semibold,
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: 0,
  },
  titleLarge: {
    fontFamily: FontFamily.bold,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: 0,
  },
  titleMedium: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    lineHeight: 22,
    letterSpacing: 0.15,
  },
  titleSmall: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.1,
  },
  bodyLarge: {
    fontFamily: FontFamily.regular,
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 0.25,
  },
  bodyMedium: {
    fontFamily: FontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.15,
  },
  bodySmall: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.25,
  },
  labelLarge: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.1,
  },
  labelMedium: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.4,
  },
  labelSmall: {
    fontFamily: FontFamily.medium,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.4,
  },
};

/**
 * Reanimated v4 spring & timing presets mapped from YumaPlayer's
 * `SettingsAnimations`, `YumaMotion`, and `SheetMotionTokens`.
 */
export const Motion = {
  pressScale: 0.96,
  switchPressScale: 0.93,
  backdropScale: 0.92,
  backdropDelta: 0.08,
  backdropRadius: 28,
  scrimMaxAlpha: 0.5,
  pressDownDurationMs: 60,
  stackTransitionMs: 350,

  pressSpring: {
    damping: 18,
    stiffness: 380,
    mass: 0.9,
  } satisfies WithSpringConfig,

  snappySpring: {
    damping: 20,
    stiffness: 420,
    mass: 0.9,
  } satisfies WithSpringConfig,

  sheetSpring: {
    damping: 28,
    stiffness: 200,
    mass: 1,
    overshootClamping: true,
  } satisfies WithSpringConfig,

  /** Matches YumaGooSwitch TrailDamping (0.48) & TrailStiffness (175). */
  gooTrailSpring: {
    damping: 12.7,
    stiffness: 175,
    mass: 1,
  } satisfies WithSpringConfig,

  chipMorphSpring: {
    damping: 22,
    stiffness: 320,
    mass: 1,
  } satisfies WithSpringConfig,

  liquidTabSpring: {
    damping: 26,
    stiffness: 340,
    mass: 1,
  } satisfies WithSpringConfig,

  morphSpring: {
    damping: 24,
    stiffness: 260,
    mass: 1,
  } satisfies WithSpringConfig,

  navBarSpring: {
    damping: 28,
    stiffness: 320,
    mass: 1,
  } satisfies WithSpringConfig,
} as const;

export const SwitchTokens = {
  width: 50,
  height: 28,
  thumbInset: 4,
  borderWidth: 0.5,
  ledDotDiameter: 5,
  disabledAlpha: 0.38,
  uncheckedTrackAlpha: 0.14,
  checkedTrackAlpha: 0.24,
  checkedBorderAlpha: 0.5,
  uncheckedDotAlpha: 0.38,
} as const;

export const SliderTokens = {
  height: 40,
  trackHeight: 8,
  thumbRadius: 11,
  thumbInnerRadius: 4,
  maxStretch: 12,
  disabledAlpha: 0.38,
  stardustCount: 16,
} as const;

export const ChipTokens = {
  height: 36,
  unselectedRadius: 18,
  selectedRadius: 12,
  paddingHorizontal: 14,
  iconSpacing: 6,
} as const;

export const RowTokens = {
  paddingHorizontal: 18,
  paddingVertical: 12,
  iconSize: 22,
  iconSpacing: 16,
  textSpacing: 2,
  chevronSize: 18,
  chevronAlpha: 0.32,
  disabledAlpha: 0.5,
  iconBgAlpha: 0.12,
} as const;

export const HeaderTokens = {
  barWidth: 3,
  barHeight: 18,
  barRadius: 2,
  gap: 10,
} as const;
