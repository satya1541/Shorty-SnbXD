import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, useColorScheme } from 'react-native';

import {
  DEFAULT_ACCENT_HEX,
  buildYumaPalette,
  extractDominantColor,
} from '@/theme/palette';
import type { AppearanceSettings, YumaPalette } from '@/types/music';

const APPEARANCE_STORAGE_KEY = '@shorty_appearance_v1';

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  themeMode: 'dark',
  pureBlack: false,
  dynamicCoverColor: true,
  seedColorHex: DEFAULT_ACCENT_HEX,
  homeBackground: 'particles',
  quickPicksMode: 'quick_picks',
  quickPicksDisplayMode: 'carousel',
  richCarouselCards: true,
  showHomeCategoryChips: true,
  showTagsInLibrary: true,
  defaultOpenTab: 'home',
  defaultLibraryTab: 'library',
  splashAnimationEnabled: true,
  splashShape: 'constellation',
  swipeSongEnabled: true,
  scrollingTextEnabled: true,
  scrubberStyle: 'stardust',
  reduceMotion: false,
  dotMatrixAccents: false,
  canvasEnabled: true,
  lyricsOffsetMs: 0,
  romanizeLyrics: true,
  showBlurChrome: true,
  showCodecInfo: true,
  ambientGlow: true,
  inlineLyrics: true,
  immersiveMode: false,
  livePlayerBackground: true,
};

export interface YumaHaptics {
  click: () => void;
  light: () => void;
  medium: () => void;
  heavy: () => void;
  selection: () => void;
  toggleOn: () => void;
  toggleOff: () => void;
  segmentTick: () => void;
  longPress: () => void;
  confirm: () => void;
  reject: () => void;
}

function safeHaptic(action: () => Promise<void> | void): void {
  if (Platform.OS === 'web') return;
  try {
    const res = action();
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch {
    // No-op when haptic engine is unavailable
  }
}

function createHaptics(): YumaHaptics {
  const isAndroid = Platform.OS === 'android';
  return {
    click: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Keyboard_Tap)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      ),
    light: () => safeHaptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
    medium: () => safeHaptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
    heavy: () => safeHaptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)),
    selection: () => safeHaptic(() => Haptics.selectionAsync()),
    toggleOn: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Toggle_On)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft)
      ),
    toggleOff: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Toggle_Off)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      ),
    segmentTick: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Segment_Frequent_Tick)
          : Haptics.selectionAsync()
      ),
    longPress: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      ),
    confirm: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm)
          : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      ),
    reject: () =>
      safeHaptic(() =>
        isAndroid
          ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject)
          : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      ),
  };
}

const DEFAULT_HAPTICS = createHaptics();

export interface ThemeContextValue {
  palette: YumaPalette;
  appearance: AppearanceSettings;
  isDark: boolean;
  isHydrated: boolean;
  coverSeedHex: string | null;
  updateAppearance: (patch: Partial<AppearanceSettings>) => void;
  resetAppearance: () => void;
  setCoverArtUrl: (url: string | null | undefined) => void;
  haptics: YumaHaptics;
}

const FALLBACK_PALETTE = buildYumaPalette({
  isDark: true,
  pureBlack: false,
  seedHex: DEFAULT_ACCENT_HEX,
});

const ThemeContext = createContext<ThemeContextValue>({
  palette: FALLBACK_PALETTE,
  appearance: DEFAULT_APPEARANCE_SETTINGS,
  isDark: true,
  isHydrated: false,
  coverSeedHex: null,
  updateAppearance: () => {},
  resetAppearance: () => {},
  setCoverArtUrl: () => {},
  haptics: DEFAULT_HAPTICS,
});

function sanitizeAppearance(raw: unknown): AppearanceSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_APPEARANCE_SETTINGS;
  const obj = raw as Partial<AppearanceSettings>;
  return {
    themeMode:
      obj.themeMode === 'dark' || obj.themeMode === 'light' || obj.themeMode === 'system'
        ? obj.themeMode
        : DEFAULT_APPEARANCE_SETTINGS.themeMode,
    pureBlack:
      typeof obj.pureBlack === 'boolean'
        ? obj.pureBlack
        : DEFAULT_APPEARANCE_SETTINGS.pureBlack,
    dynamicCoverColor:
      typeof obj.dynamicCoverColor === 'boolean'
        ? obj.dynamicCoverColor
        : DEFAULT_APPEARANCE_SETTINGS.dynamicCoverColor,
    seedColorHex:
      typeof obj.seedColorHex === 'string' && obj.seedColorHex.trim().length > 0
        ? obj.seedColorHex.trim()
        : DEFAULT_APPEARANCE_SETTINGS.seedColorHex,
    homeBackground:
      obj.homeBackground === 'solid' ||
      obj.homeBackground === 'mesh' ||
      obj.homeBackground === 'lava' ||
      obj.homeBackground === 'particles' ||
      obj.homeBackground === 'aurora'
        ? obj.homeBackground
        : DEFAULT_APPEARANCE_SETTINGS.homeBackground,
    quickPicksMode:
      obj.quickPicksMode === 'quick_picks' ||
      obj.quickPicksMode === 'last_listen' ||
      obj.quickPicksMode === 'dont_show'
        ? obj.quickPicksMode
        : DEFAULT_APPEARANCE_SETTINGS.quickPicksMode,
    quickPicksDisplayMode:
      obj.quickPicksDisplayMode === 'carousel' ||
      obj.quickPicksDisplayMode === 'card' ||
      obj.quickPicksDisplayMode === 'list'
        ? obj.quickPicksDisplayMode
        : DEFAULT_APPEARANCE_SETTINGS.quickPicksDisplayMode,
    richCarouselCards:
      typeof obj.richCarouselCards === 'boolean'
        ? obj.richCarouselCards
        : DEFAULT_APPEARANCE_SETTINGS.richCarouselCards,
    showHomeCategoryChips:
      typeof obj.showHomeCategoryChips === 'boolean'
        ? obj.showHomeCategoryChips
        : DEFAULT_APPEARANCE_SETTINGS.showHomeCategoryChips,
    showTagsInLibrary:
      typeof obj.showTagsInLibrary === 'boolean'
        ? obj.showTagsInLibrary
        : DEFAULT_APPEARANCE_SETTINGS.showTagsInLibrary,
    defaultOpenTab:
      obj.defaultOpenTab === 'home' ||
      obj.defaultOpenTab === 'search' ||
      obj.defaultOpenTab === 'library'
        ? obj.defaultOpenTab
        : DEFAULT_APPEARANCE_SETTINGS.defaultOpenTab,
    defaultLibraryTab:
      obj.defaultLibraryTab === 'library' ||
      obj.defaultLibraryTab === 'playlists' ||
      obj.defaultLibraryTab === 'artists' ||
      obj.defaultLibraryTab === 'albums' ||
      obj.defaultLibraryTab === 'local' ||
      obj.defaultLibraryTab === 'downloads'
        ? obj.defaultLibraryTab
        : DEFAULT_APPEARANCE_SETTINGS.defaultLibraryTab,
    splashAnimationEnabled:
      typeof obj.splashAnimationEnabled === 'boolean'
        ? obj.splashAnimationEnabled
        : DEFAULT_APPEARANCE_SETTINGS.splashAnimationEnabled,
    splashShape:
      obj.splashShape === 'constellation' ||
      obj.splashShape === 'alternate' ||
      obj.splashShape === 'minimal'
        ? obj.splashShape
        : DEFAULT_APPEARANCE_SETTINGS.splashShape,
    swipeSongEnabled:
      typeof obj.swipeSongEnabled === 'boolean'
        ? obj.swipeSongEnabled
        : DEFAULT_APPEARANCE_SETTINGS.swipeSongEnabled,
    scrollingTextEnabled:
      typeof obj.scrollingTextEnabled === 'boolean'
        ? obj.scrollingTextEnabled
        : DEFAULT_APPEARANCE_SETTINGS.scrollingTextEnabled,
    scrubberStyle:
      obj.scrubberStyle === 'stardust' ||
      obj.scrubberStyle === 'elastic' ||
      obj.scrubberStyle === 'squiggly' ||
      obj.scrubberStyle === 'hairline'
        ? obj.scrubberStyle
        : DEFAULT_APPEARANCE_SETTINGS.scrubberStyle,
    reduceMotion:
      typeof obj.reduceMotion === 'boolean'
        ? obj.reduceMotion
        : DEFAULT_APPEARANCE_SETTINGS.reduceMotion,
    dotMatrixAccents:
      typeof obj.dotMatrixAccents === 'boolean'
        ? obj.dotMatrixAccents
        : DEFAULT_APPEARANCE_SETTINGS.dotMatrixAccents,
    canvasEnabled:
      typeof obj.canvasEnabled === 'boolean'
        ? obj.canvasEnabled
        : DEFAULT_APPEARANCE_SETTINGS.canvasEnabled,
    lyricsOffsetMs:
      typeof obj.lyricsOffsetMs === 'number' && Number.isFinite(obj.lyricsOffsetMs)
        ? obj.lyricsOffsetMs
        : DEFAULT_APPEARANCE_SETTINGS.lyricsOffsetMs,
    romanizeLyrics:
      typeof obj.romanizeLyrics === 'boolean'
        ? obj.romanizeLyrics
        : DEFAULT_APPEARANCE_SETTINGS.romanizeLyrics,
    showBlurChrome:
      typeof obj.showBlurChrome === 'boolean'
        ? obj.showBlurChrome
        : DEFAULT_APPEARANCE_SETTINGS.showBlurChrome,
    showCodecInfo:
      typeof obj.showCodecInfo === 'boolean'
        ? obj.showCodecInfo
        : DEFAULT_APPEARANCE_SETTINGS.showCodecInfo,
    ambientGlow:
      typeof obj.ambientGlow === 'boolean'
        ? obj.ambientGlow
        : DEFAULT_APPEARANCE_SETTINGS.ambientGlow,
    inlineLyrics:
      typeof obj.inlineLyrics === 'boolean'
        ? obj.inlineLyrics
        : DEFAULT_APPEARANCE_SETTINGS.inlineLyrics,
    immersiveMode:
      typeof obj.immersiveMode === 'boolean'
        ? obj.immersiveMode
        : DEFAULT_APPEARANCE_SETTINGS.immersiveMode,
    livePlayerBackground:
      typeof obj.livePlayerBackground === 'boolean'
        ? obj.livePlayerBackground
        : DEFAULT_APPEARANCE_SETTINGS.livePlayerBackground,
  };
}

export interface ThemeProviderProps {
  children: React.ReactNode;
  initialAppearance?: Partial<AppearanceSettings>;
}

export function ThemeProvider({ children, initialAppearance }: ThemeProviderProps) {
  const systemScheme = useColorScheme();
  const [appearance, setAppearance] = useState<AppearanceSettings>(() => ({
    ...DEFAULT_APPEARANCE_SETTINGS,
    ...initialAppearance,
  }));
  const [isHydrated, setIsHydrated] = useState(false);
  const [coverSeedHex, setCoverSeedHex] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const lastCoverUrlRef = useRef<string | null>(null);

  // Hydrate persisted appearance settings
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(APPEARANCE_STORAGE_KEY)
      .then((raw) => {
        if (!mounted) return;
        if (raw) {
          try {
            const parsed: unknown = JSON.parse(raw);
            setAppearance(sanitizeAppearance(parsed));
          } catch {
            // Keep defaults when JSON is corrupt
          }
        }
      })
      .catch(() => {
        // Fallback gracefully when native storage is unavailable
      })
      .finally(() => {
        if (mounted) setIsHydrated(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const persistAppearance = useCallback((next: AppearanceSettings) => {
    AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const updateAppearance = useCallback(
    (patch: Partial<AppearanceSettings>) => {
      setAppearance((prev) => {
        const next = { ...prev, ...patch };
        persistAppearance(next);
        return next;
      });
    },
    [persistAppearance]
  );

  const resetAppearance = useCallback(() => {
    setAppearance(DEFAULT_APPEARANCE_SETTINGS);
    persistAppearance(DEFAULT_APPEARANCE_SETTINGS);
  }, [persistAppearance]);

  const setCoverArtUrl = useCallback(
    (url: string | null | undefined) => {
      const normalized = url?.trim() ?? '';
      if (!normalized) {
        requestIdRef.current += 1;
        lastCoverUrlRef.current = null;
        setCoverSeedHex(null);
        return;
      }
      if (normalized === lastCoverUrlRef.current && coverSeedHex !== null) {
        return;
      }
      lastCoverUrlRef.current = normalized;

      if (!appearance.dynamicCoverColor) {
        setCoverSeedHex(null);
        return;
      }

      const reqId = ++requestIdRef.current;
      extractDominantColor(normalized)
        .then((hex) => {
          if (reqId !== requestIdRef.current) return;
          setCoverSeedHex(hex);
        })
        .catch(() => {
          if (reqId === requestIdRef.current) setCoverSeedHex(null);
        });
    },
    [appearance.dynamicCoverColor, coverSeedHex]
  );

  // Re-extract or clear cover color when toggle changes
  useEffect(() => {
    if (!appearance.dynamicCoverColor) {
      requestIdRef.current += 1;
      setCoverSeedHex(null);
      return;
    }
    const url = lastCoverUrlRef.current;
    if (url) {
      const reqId = ++requestIdRef.current;
      extractDominantColor(url)
        .then((hex) => {
          if (reqId === requestIdRef.current) setCoverSeedHex(hex);
        })
        .catch(() => {});
    }
  }, [appearance.dynamicCoverColor]);

  const isDark = useMemo(() => {
    if (appearance.themeMode === 'system') {
      return systemScheme !== 'light';
    }
    return appearance.themeMode === 'dark';
  }, [appearance.themeMode, systemScheme]);

  const palette = useMemo(() => {
    const activeSeed =
      appearance.dynamicCoverColor && coverSeedHex
        ? coverSeedHex
        : appearance.seedColorHex || DEFAULT_ACCENT_HEX;
    return buildYumaPalette({
      isDark,
      pureBlack: isDark && appearance.pureBlack,
      seedHex: activeSeed,
    });
  }, [isDark, appearance.pureBlack, appearance.dynamicCoverColor, appearance.seedColorHex, coverSeedHex]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      palette,
      appearance,
      isDark,
      isHydrated,
      coverSeedHex: appearance.dynamicCoverColor ? coverSeedHex : null,
      updateAppearance,
      resetAppearance,
      setCoverArtUrl,
      haptics: DEFAULT_HAPTICS,
    }),
    [
      palette,
      appearance,
      isDark,
      isHydrated,
      coverSeedHex,
      updateAppearance,
      resetAppearance,
      setCoverArtUrl,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
