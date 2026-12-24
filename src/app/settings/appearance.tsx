import { router } from 'expo-router';
import {
  ArrowLeft,
  Check,
  Clapperboard,
  Droplets,
  Grid3x3,
  Layers,
  Moon,
  RotateCcw,
  Subtitles,
  Sun,
  Wind,
  Zap,
} from 'lucide-react-native';
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaChip,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
  YumaSwitchRow,
} from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type {
  DefaultOpenTab,
  HomeBackgroundStyle,
  QuickPicksDisplayMode,
  QuickPicksMode,
  ScrubberStyle,
  ThemeMode,
} from '@/types/music';

const THEME_MODES: Array<{ value: ThemeMode; label: string }> = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' },
];

const SEED_SWATCHES = [
  '#F6B0BB', // Yuma Rose
  '#ED5564', // Crimson Coral
  '#7C9AFF', // Periwinkle
  '#38BDF8', // Sky
  '#34D399', // Mint
  '#FBBF24', // Amber
  '#A78BFA', // Lavender
  '#FB7185', // Rose Pink
];

const BACKGROUND_STYLES: Array<{ value: HomeBackgroundStyle; label: string }> = [
  { value: 'solid', label: 'Solid' },
  { value: 'mesh', label: 'Mesh' },
  { value: 'lava', label: 'Lava' },
  { value: 'particles', label: 'Particles' },
  { value: 'aurora', label: 'Aurora' },
];

const QUICK_PICKS_MODES: Array<{ value: QuickPicksMode; label: string }> = [
  { value: 'quick_picks', label: 'Quick Picks' },
  { value: 'last_listen', label: 'Last Listen' },
  { value: 'dont_show', label: 'Hidden' },
];

const QUICK_PICKS_DISPLAY: Array<{ value: QuickPicksDisplayMode; label: string }> = [
  { value: 'carousel', label: 'Carousel' },
  { value: 'card', label: 'Card' },
  { value: 'list', label: 'List' },
];

const OPEN_TABS: Array<{ value: DefaultOpenTab; label: string }> = [
  { value: 'home', label: 'Home' },
  { value: 'search', label: 'Search' },
  { value: 'library', label: 'Library' },
];

const SCRUBBER_STYLES: Array<{ value: ScrubberStyle; label: string }> = [
  { value: 'stardust', label: 'Stardust' },
  { value: 'elastic', label: 'Elastic' },
  { value: 'squiggly', label: 'Squiggly' },
  { value: 'hairline', label: 'Hairline' },
];

export default function AppearanceSettingsScreen() {
  const { palette, appearance, isDark, updateAppearance, resetAppearance, haptics } = useTheme();

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.topBar}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/settings');
            }}
            style={[styles.iconButton, { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder }]}
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.topTitleWrap}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>
              Appearance & Motion
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              YDS 2.2 palette, canvas & ergonomics
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Theme */}
          <View style={styles.section}>
            <SectionHeader title="Theme Mode" />
            <YumaSegmentGroup>
              <YumaGlassCard style={styles.chipsCard}>
                <View style={styles.chipWrap}>
                  {THEME_MODES.map((opt) => (
                    <YumaChip
                      key={opt.value}
                      label={opt.label}
                      selected={appearance.themeMode === opt.value}
                      onPress={() => {
                        haptics.selection();
                        updateAppearance({ themeMode: opt.value });
                      }}
                    />
                  ))}
                </View>
              </YumaGlassCard>

              {isDark ? (
                <YumaSwitchRow
                  title="Pure Black OLED"
                  description="True #000000 canvas for OLED battery savings"
                  icon={<Moon size={22} color={palette.primary} />}
                  checked={appearance.pureBlack}
                  onCheckedChange={(checked) => updateAppearance({ pureBlack: checked })}
                />
              ) : null}

              <YumaSwitchRow
                title="Dynamic Cover Color"
                description="Tint entire UI from the active track artwork"
                icon={<Droplets size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={appearance.dynamicCoverColor}
                onCheckedChange={(checked) =>
                  updateAppearance({ dynamicCoverColor: checked })
                }
              />

              <YumaGlassCard style={styles.chipsCard}>
                <Text style={[styles.subLabel, { color: palette.onSurfaceVariant }]}>
                  {appearance.dynamicCoverColor
                    ? 'Fallback Seed Accent'
                    : 'Seed Accent Color'}
                </Text>
                <View style={styles.swatchRow}>
                  {SEED_SWATCHES.map((hex) => {
                    const selected =
                      appearance.seedColorHex.toUpperCase() === hex.toUpperCase();
                    return (
                      <YumaPressable
                        key={hex}
                        onPress={() => {
                          haptics.selection();
                          updateAppearance({ seedColorHex: hex });
                        }}
                        style={[
                          styles.swatch,
                          {
                            backgroundColor: hex,
                            borderColor: selected ? palette.onSurface : 'transparent',
                            borderWidth: selected ? 2.5 : 0,
                          },
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Select color ${hex}`}
                      >
                        {selected ? <Check size={16} color="#141416" /> : null}
                      </YumaPressable>
                    );
                  })}
                </View>
              </YumaGlassCard>
            </YumaSegmentGroup>
          </View>

          {/* Animated Background */}
          <View style={styles.section}>
            <SectionHeader title="Home Animated Background" subtitle="UI-thread Reanimated ambient layer" />
            <YumaGlassCard style={styles.chipsCard}>
              <View style={styles.chipWrap}>
                {BACKGROUND_STYLES.map((opt) => (
                  <YumaChip
                    key={opt.value}
                    label={opt.label}
                    selected={appearance.homeBackground === opt.value}
                    onPress={() => {
                      haptics.selection();
                      updateAppearance({ homeBackground: opt.value });
                    }}
                  />
                ))}
              </View>
            </YumaGlassCard>
          </View>

          {/* Quick Picks Mode & Display (video 04:00) */}
          <View style={styles.section}>
            <SectionHeader title="Quick Picks Display" />
            <YumaGlassCard style={styles.chipsCard}>
              <Text style={[styles.subLabel, { color: palette.onSurfaceVariant }]}>
                Display Style
              </Text>
              <View style={styles.chipWrap}>
                {QUICK_PICKS_DISPLAY.map((opt) => (
                  <YumaChip
                    key={opt.value}
                    label={opt.label}
                    selected={appearance.quickPicksDisplayMode === opt.value}
                    onPress={() => {
                      haptics.selection();
                      updateAppearance({ quickPicksDisplayMode: opt.value });
                    }}
                  />
                ))}
              </View>
              <Text style={[styles.subLabel, { color: palette.onSurfaceVariant, marginTop: 4 }]}>
                Data Source
              </Text>
              <View style={styles.chipWrap}>
                {QUICK_PICKS_MODES.map((opt) => (
                  <YumaChip
                    key={opt.value}
                    label={opt.label}
                    selected={appearance.quickPicksMode === opt.value}
                    onPress={() => {
                      haptics.selection();
                      updateAppearance({ quickPicksMode: opt.value });
                    }}
                  />
                ))}
              </View>
            </YumaGlassCard>
          </View>

          {/* Splash Screen Intro */}
          <View style={styles.section}>
            <SectionHeader title="Splash Screen" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Splash screen animation"
                description="Show animated Shorty icon intro on launch"
                icon={<Zap size={22} color={palette.primary} />}
                checked={appearance.splashAnimationEnabled}
                onCheckedChange={(checked) =>
                  updateAppearance({ splashAnimationEnabled: checked })
                }
              />
            </YumaSegmentGroup>
          </View>

          {/* Default Open Tab (video 04:00) */}
          <View style={styles.section}>
            <SectionHeader title="Default Open Tab" />
            <YumaGlassCard style={styles.chipsCard}>
              <View style={styles.chipWrap}>
                {OPEN_TABS.map((opt) => (
                  <YumaChip
                    key={opt.value}
                    label={opt.label}
                    selected={appearance.defaultOpenTab === opt.value}
                    onPress={() => {
                      haptics.selection();
                      updateAppearance({ defaultOpenTab: opt.value });
                    }}
                  />
                ))}
              </View>
            </YumaGlassCard>
          </View>

          {/* Player Interface Toggles (video 02:34–02:39 + 04:00–04:01) */}
          <View style={styles.section}>
            <SectionHeader title="Player & Misc" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Live Player Background"
                description="Fluid animated gradient backdrop"
                icon={<Clapperboard size={22} color={palette.primary} />}
                checked={appearance.livePlayerBackground}
                onCheckedChange={(checked) =>
                  updateAppearance({ livePlayerBackground: checked })
                }
              />
              <YumaSwitchRow
                title="Codec Info Pill"
                description="Show audio format and bitrate above controls"
                icon={<Grid3x3 size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={appearance.showCodecInfo}
                onCheckedChange={(checked) => updateAppearance({ showCodecInfo: checked })}
              />
              <YumaSwitchRow
                title="Inline Lyrics"
                description="Show current lyric line above seekbar"
                icon={<Subtitles size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={appearance.inlineLyrics}
                onCheckedChange={(checked) => updateAppearance({ inlineLyrics: checked })}
              />
              <YumaSwitchRow
                title="Show home category chips"
                description="Show mood & genre chips on Home"
                icon={<Sun size={22} color={palette.primary} />}
                checked={appearance.showHomeCategoryChips}
                onCheckedChange={(checked) =>
                  updateAppearance({ showHomeCategoryChips: checked })
                }
              />
              <YumaSwitchRow
                title="Rich carousel cards"
                description="Show recommendations and playlists in Hero"
                icon={<Layers size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={appearance.richCarouselCards}
                onCheckedChange={(checked) =>
                  updateAppearance({ richCarouselCards: checked })
                }
              />
              <YumaSwitchRow
                title="Scrolling text"
                description="Automatic marquee scrolling for long titles"
                icon={<Wind size={22} color={palette.primary} />}
                checked={appearance.scrollingTextEnabled}
                onCheckedChange={(checked) =>
                  updateAppearance({ scrollingTextEnabled: checked })
                }
              />
              <YumaSwitchRow
                title="Swipe song left/right"
                description="Swipe tracks to queue or play next"
                icon={<Grid3x3 size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={appearance.swipeSongEnabled}
                onCheckedChange={(checked) =>
                  updateAppearance({ swipeSongEnabled: checked })
                }
              />
            </YumaSegmentGroup>
          </View>

          {/* Scrubber Style */}
          <View style={styles.section}>
            <SectionHeader title="Player Scrubber Style" />
            <YumaGlassCard style={styles.chipsCard}>
              <View style={styles.chipWrap}>
                {SCRUBBER_STYLES.map((opt) => (
                  <YumaChip
                    key={opt.value}
                    label={opt.label}
                    selected={appearance.scrubberStyle === opt.value}
                    onPress={() => {
                      haptics.selection();
                      updateAppearance({ scrubberStyle: opt.value });
                    }}
                  />
                ))}
              </View>
            </YumaGlassCard>
          </View>

          {/* Effects & Accessibility */}
          <View style={styles.section}>
            <SectionHeader title="Visual Effects & Motion" />
            <YumaSegmentGroup>
              <YumaSwitchRow
                title="Motion Canvas"
                description="Looping animated visuals behind the player"
                icon={<Clapperboard size={22} color={palette.primary} />}
                checked={appearance.canvasEnabled}
                onCheckedChange={(checked) => updateAppearance({ canvasEnabled: checked })}
              />
              <YumaSwitchRow
                title="Frosted Blur Chrome"
                description="Static frosted blur on dock and overlays"
                icon={<Sun size={22} color={palette.secondary} />}
                iconBackgroundColor={hexToRgba(palette.secondary, 0.14)}
                checked={appearance.showBlurChrome}
                onCheckedChange={(checked) => updateAppearance({ showBlurChrome: checked })}
              />
              <YumaSwitchRow
                title="Dot-Matrix Accents"
                description="Subtle retro hardware texture highlights"
                icon={<Grid3x3 size={22} color={palette.tertiary} />}
                iconBackgroundColor={hexToRgba(palette.tertiary, 0.14)}
                checked={appearance.dotMatrixAccents}
                onCheckedChange={(checked) =>
                  updateAppearance({ dotMatrixAccents: checked })
                }
              />
              <YumaSwitchRow
                title="Reduce Motion"
                description="Disable spring stretches and ambient loops"
                icon={<Wind size={22} color={palette.primary} />}
                checked={appearance.reduceMotion}
                onCheckedChange={(checked) => updateAppearance({ reduceMotion: checked })}
              />
            </YumaSegmentGroup>
          </View>

          {/* Reset */}
          <YumaSegmentGroup>
            <YumaPreferenceRow
              title="Reset Appearance"
              description="Restore default YDS 2.2 dark rose-gold theme"
              icon={<RotateCcw size={20} color={palette.error} />}
              iconBackgroundColor={hexToRgba(palette.error, 0.14)}
              onPress={() => {
                haptics.medium();
                resetAppearance();
              }}
            />
          </YumaSegmentGroup>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeArea: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: Radius.sm,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitleWrap: { flex: 1 },
  topTitle: { fontFamily: FontFamily.bold, fontSize: 18 },
  topSubtitle: { fontFamily: FontFamily.regular, fontSize: 12 },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: 160,
    gap: Spacing.lg,
  },
  section: { gap: Spacing.sm },
  chipsCard: { padding: Spacing.md, gap: Spacing.sm },
  subLabel: { fontFamily: FontFamily.medium, fontSize: 12.5 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  swatchRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm + 2 },
  swatch: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
