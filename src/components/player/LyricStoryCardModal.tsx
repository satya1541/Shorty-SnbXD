import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import { Check, Copy, Music2, Palette, Share2, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { YumaGlassCard, YumaPressable } from '@/components/yds';
import { useAudio, useAudioProgress } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

const MAX_SELECTED_LINES = 4;

type CardStyleId = 'cover' | 'oled' | 'rosegold' | 'midnight';

interface CardStylePreset {
  id: CardStyleId;
  label: string;
  colors: readonly [string, string, string];
  textColor: string;
  subTextColor: string;
  badgeColor: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildShareSvg(
  lines: string[],
  title: string,
  artist: string,
  colors: readonly [string, string, string],
  textColor: string
): string {
  const quoteMarkup = lines
    .map(
      (line, idx) =>
        `<text x="72" y="${360 + idx * 64}" font-family="sans-serif" font-size="40" font-weight="700" fill="${textColor}">${escapeXml(line.slice(0, 44))}</text>`
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${colors[0]}"/>
      <stop offset="55%" stop-color="${colors[1]}"/>
      <stop offset="100%" stop-color="${colors[2]}"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="1080" rx="64" fill="url(#bg)"/>
  <text x="72" y="130" font-family="sans-serif" font-size="28" font-weight="700" fill="${textColor}" opacity="0.65">SHORTY • LYRIC CARD</text>
  ${quoteMarkup}
  <text x="72" y="880" font-family="sans-serif" font-size="38" font-weight="700" fill="${textColor}">${escapeXml(title.slice(0, 38))}</text>
  <text x="72" y="932" font-family="sans-serif" font-size="28" font-weight="500" fill="${textColor}" opacity="0.72">${escapeXml(artist.slice(0, 46))}</text>
</svg>`;
}

export interface LyricStoryCardModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Lyric Story Card generator modal.
 * - Pick up to 4 lyric lines
 * - Cycle card gradient style (`Cover Dynamic` / `OLED` / `Rose Gold` / `Midnight`)
 * - Share via `expo-sharing` / native `Share` / clipboard copy fallback
 */
export function LyricStoryCardModal({ visible, onClose }: LyricStoryCardModalProps) {
  const { palette, haptics } = useTheme();
  const insets = useSafeAreaInsets();
  const { currentTrack, currentLyrics } = useAudio();
  const { positionSec } = useAudioProgress();

  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [styleIndex, setStyleIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);

  const presets = useMemo<CardStylePreset[]>(
    () => [
      {
        id: 'cover',
        label: 'Cover Dynamic',
        colors: [palette.gradientStops[0], palette.gradientStops[1], palette.surfaceContainerLowest],
        textColor: '#F7F7F9',
        subTextColor: 'rgba(247, 247, 249, 0.72)',
        badgeColor: palette.primary,
      },
      {
        id: 'oled',
        label: 'OLED',
        colors: ['#000000', '#0D0D10', '#18181D'],
        textColor: '#FFFFFF',
        subTextColor: 'rgba(255, 255, 255, 0.66)',
        badgeColor: '#FFFFFF',
      },
      {
        id: 'rosegold',
        label: 'Rose Gold',
        colors: ['#2C141D', '#7A3D4C', '#C97C8A'],
        textColor: '#FFF5F7',
        subTextColor: 'rgba(255, 245, 247, 0.76)',
        badgeColor: '#F6B0BB',
      },
      {
        id: 'midnight',
        label: 'Midnight',
        colors: ['#0A0F24', '#1A2B4C', '#344C7E'],
        textColor: '#F2F6FF',
        subTextColor: 'rgba(242, 246, 255, 0.72)',
        badgeColor: '#89B4FA',
      },
    ],
    [palette.gradientStops, palette.primary, palette.surfaceContainerLowest]
  );

  const selectableLines = useMemo(() => {
    const raw = currentLyrics?.lines ?? [];
    return raw.filter((l) => {
      const t = l.text?.trim();
      return Boolean(t && t !== '♪' && t !== '♫' && t !== '...');
    });
  }, [currentLyrics?.lines]);

  const positionSecRef = useRef(positionSec);
  const selectableLinesRef = useRef(selectableLines);
  const lyricsSyncedRef = useRef(currentLyrics?.synced);
  const lyricsOffsetMsRef = useRef(currentLyrics?.offsetMs ?? 0);

  useEffect(() => {
    positionSecRef.current = positionSec;
    selectableLinesRef.current = selectableLines;
    lyricsSyncedRef.current = currentLyrics?.synced;
    lyricsOffsetMsRef.current = currentLyrics?.offsetMs ?? 0;
  }, [positionSec, selectableLines, currentLyrics?.synced, currentLyrics?.offsetMs]);

  // Seed default selected lines around current playback position when opened
  useEffect(() => {
    if (!visible) return;
    setCopied(false);
    const lines = selectableLinesRef.current;
    if (lines.length === 0) {
      setSelectedIndices([]);
      return;
    }
    const ms = positionSecRef.current * 1000 + lyricsOffsetMsRef.current;
    let activeIdx = 0;
    if (lyricsSyncedRef.current) {
      for (let i = 0; i < lines.length; i += 1) {
        if (ms >= lines[i].timeMs) activeIdx = i;
        else break;
      }
    }
    const nextIdx = Math.min(lines.length - 1, activeIdx + 1);
    setSelectedIndices(activeIdx === nextIdx ? [activeIdx] : [activeIdx, nextIdx]);
  }, [visible, currentLyrics?.trackId]);

  const activePreset = presets[styleIndex % presets.length];

  const chosenLines = useMemo(() => {
    const sorted = [...selectedIndices].sort((a, b) => a - b);
    const texts = sorted
      .map((idx) => selectableLines[idx]?.text)
      .filter((t): t is string => Boolean(t));
    if (texts.length > 0) return texts;
    return [currentTrack?.title ?? 'Now Playing'];
  }, [currentTrack?.title, selectableLines, selectedIndices]);

  const toggleLine = useCallback(
    (index: number) => {
      setSelectedIndices((prev) => {
        if (prev.includes(index)) {
          haptics.light();
          return prev.filter((i) => i !== index);
        }
        if (prev.length >= MAX_SELECTED_LINES) {
          haptics.reject();
          return prev;
        }
        haptics.segmentTick();
        return [...prev, index].sort((a, b) => a - b);
      });
    },
    [haptics]
  );

  const cycleStyle = useCallback(() => {
    haptics.selection();
    setStyleIndex((i) => (i + 1) % presets.length);
  }, [haptics, presets.length]);

  const formattedShareText = useMemo(() => {
    const quote = chosenLines.map((l) => `"${l}"`).join('\n');
    const byline = currentTrack ? `— ${currentTrack.title} • ${currentTrack.artist}` : '';
    return `${quote}\n\n${byline}`.trim();
  }, [chosenLines, currentTrack]);

  const handleCopy = useCallback(async () => {
    haptics.confirm();
    try {
      await Clipboard.setStringAsync(formattedShareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Silently ignore clipboard denial
    }
  }, [formattedShareText, haptics]);

  const handleShare = useCallback(async () => {
    if (sharing) return;
    setSharing(true);
    haptics.medium();
    try {
      if (Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
        const svg = buildShareSvg(
          chosenLines,
          currentTrack?.title ?? 'Shorty',
          currentTrack?.artist ?? '',
          activePreset.colors,
          activePreset.textColor
        );
        const file = new File(Paths.cache, `shorty_lyric_card_${Date.now()}.svg`);
        file.create({ overwrite: true });
        file.write(svg);
        await Sharing.shareAsync(file.uri, {
          mimeType: 'image/svg+xml',
          dialogTitle: 'Share Lyric Story Card',
        });
      } else {
        await Share.share({ message: formattedShareText });
      }
    } catch {
      try {
        await Share.share({ message: formattedShareText });
      } catch {
        await Clipboard.setStringAsync(formattedShareText).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 2200);
      }
    } finally {
      setSharing(false);
    }
  }, [
    activePreset.colors,
    activePreset.textColor,
    chosenLines,
    currentTrack?.artist,
    currentTrack?.title,
    formattedShareText,
    haptics,
    sharing,
  ]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: palette.scrim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <YumaGlassCard
          borderRadius={Radius.sheet}
          backgroundColor={palette.surfaceContainer}
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, Spacing.md) },
          ]}
        >
          <View style={styles.header}>
            <View>
              <Text style={[styles.heading, { color: palette.onSurface }]}>
                Share Lyric Card
              </Text>
              <Text style={[styles.sub, { color: palette.onSurfaceVariant }]}>
                Pick up to {MAX_SELECTED_LINES} lines ({selectedIndices.length}/{MAX_SELECTED_LINES})
              </Text>
            </View>
            <YumaPressable
              onPress={onClose}
              style={[
                styles.closeBtn,
                { backgroundColor: hexToRgba(palette.onSurface, 0.09) },
              ]}
            >
              <X size={18} color={palette.onSurface} />
            </YumaPressable>
          </View>

          {/* Story Card Preview */}
          <View style={styles.previewWrap}>
            <LinearGradient
              colors={activePreset.colors}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.card}
            >
              <View style={styles.cardHeader}>
                {currentTrack?.thumbnailUrl ? (
                  <Image
                    source={{ uri: currentTrack.thumbnailUrl }}
                    style={styles.cardArt}
                    contentFit="cover"
                  />
                ) : (
                  <View
                    style={[
                      styles.cardArtFallback,
                      { backgroundColor: hexToRgba('#FFFFFF', 0.14) },
                    ]}
                  >
                    <Music2 size={18} color={activePreset.textColor} />
                  </View>
                )}
                <View style={styles.cardMeta}>
                  <Text
                    numberOfLines={1}
                    style={[styles.cardTitle, { color: activePreset.textColor }]}
                  >
                    {currentTrack?.title ?? 'Now Playing'}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.cardArtist, { color: activePreset.subTextColor }]}
                  >
                    {currentTrack?.artist ?? 'Shorty'}
                  </Text>
                </View>
              </View>

              <View style={styles.cardQuotes}>
                {chosenLines.map((line, i) => (
                  <Text
                    key={`${i}_${line.slice(0, 8)}`}
                    style={[styles.quoteText, { color: activePreset.textColor }]}
                  >
                    {line}
                  </Text>
                ))}
              </View>

              <View style={styles.cardFooter}>
                <Text style={[styles.watermark, { color: activePreset.subTextColor }]}>
                  SHORTY
                </Text>
                <View
                  style={[
                    styles.styleChip,
                    { backgroundColor: hexToRgba(activePreset.badgeColor, 0.2) },
                  ]}
                >
                  <Text style={[styles.styleChipText, { color: activePreset.badgeColor }]}>
                    {activePreset.label}
                  </Text>
                </View>
              </View>
            </LinearGradient>
          </View>

          {/* Line Picker */}
          {selectableLines.length > 0 ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              style={styles.picker}
              contentContainerStyle={styles.pickerContent}
            >
              {selectableLines.map((line, idx) => {
                const selected = selectedIndices.includes(idx);
                return (
                  <YumaPressable
                    key={line.id || `${idx}_${line.timeMs}`}
                    haptic={false}
                    onPress={() => toggleLine(idx)}
                    style={[
                      styles.pickerRow,
                      {
                        backgroundColor: selected
                          ? hexToRgba(palette.primary, 0.2)
                          : hexToRgba(palette.onSurface, 0.05),
                        borderColor: selected ? palette.primary : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.pickerText,
                        {
                          color: selected ? palette.onSurface : palette.onSurfaceVariant,
                          fontFamily: selected ? FontFamily.semibold : FontFamily.regular,
                        },
                      ]}
                    >
                      {line.text}
                    </Text>
                    {selected ? <Check size={16} color={palette.primary} /> : null}
                  </YumaPressable>
                );
              })}
            </ScrollView>
          ) : (
            <View style={styles.noLyricsNote}>
              <Text style={[styles.sub, { color: palette.onSurfaceVariant }]}>
                No lyrics loaded for this track — sharing song details card.
              </Text>
            </View>
          )}

          {/* Action Row */}
          <View style={styles.actions}>
            <YumaPressable
              onPress={cycleStyle}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: hexToRgba(palette.onSurface, 0.08),
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              <Palette size={16} color={palette.onSurface} />
              <Text style={[styles.secondaryText, { color: palette.onSurface }]}>
                Style
              </Text>
            </YumaPressable>

            <YumaPressable
              onPress={handleCopy}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: hexToRgba(palette.onSurface, 0.08),
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              {copied ? (
                <Check size={16} color={palette.primary} />
              ) : (
                <Copy size={16} color={palette.onSurface} />
              )}
              <Text
                style={[
                  styles.secondaryText,
                  { color: copied ? palette.primary : palette.onSurface },
                ]}
              >
                {copied ? 'Copied' : 'Copy'}
              </Text>
            </YumaPressable>

            <YumaPressable
              onPress={handleShare}
              disabled={sharing}
              style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
            >
              <Share2 size={16} color={palette.onPrimary} />
              <Text style={[styles.primaryText, { color: palette.onPrimary }]}>
                {sharing ? 'Sharing…' : 'Share Card'}
              </Text>
            </YumaPressable>
          </View>
        </YumaGlassCard>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '88%',
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.md,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.sm + 4,
  },
  heading: {
    fontFamily: FontFamily.bold,
    fontSize: 19,
  },
  sub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewWrap: {
    marginBottom: Spacing.sm + 4,
  },
  card: {
    borderRadius: Radius.sheetList,
    borderCurve: 'continuous',
    padding: Spacing.md + 4,
    minHeight: 204,
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardArt: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  cardArtFallback: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardMeta: {
    flex: 1,
  },
  cardTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
  },
  cardArtist: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
  },
  cardQuotes: {
    gap: 4,
  },
  quoteText: {
    fontFamily: FontFamily.extrabold,
    fontSize: 18,
    lineHeight: 25,
    letterSpacing: -0.2,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  watermark: {
    fontFamily: FontFamily.bold,
    fontSize: 11,
    letterSpacing: 1.6,
  },
  styleChip: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  styleChipText: {
    fontFamily: FontFamily.semibold,
    fontSize: 10.5,
  },
  picker: {
    maxHeight: 200,
    marginBottom: Spacing.sm + 4,
  },
  pickerContent: {
    gap: 6,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  pickerText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  noLyricsNote: {
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 48,
    paddingHorizontal: 14,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 0.5,
  },
  secondaryText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 48,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  primaryText: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
  },
});
