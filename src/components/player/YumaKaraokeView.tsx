import { LinearGradient } from 'expo-linear-gradient';
import {
  FileUp,
  Languages,
  Minus,
  Plus,
  RefreshCw,
  BookOpen,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { YumaArcLoader, YumaGlassCard, YumaPressable } from '@/components/yds';
import { useAudio, useAudioProgress } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { LyricLine, LyricWord } from '@/types/music';

import { CustomLyricsModal } from './CustomLyricsModal';
import { clampNumber, formatOffsetSeconds } from './utils';

// YumaPlayer YDS 2.2 timing & motion tokens (calibrated for zero jump-ahead sync)
const AUTO_RESUME_MS = 4500;
const OFFSET_STEP_MS = 500;
const RICHSYNC_OFFSET_MS = 40;
const LINE_OFFSET_MS = 0;
const DRIFT_SNAP_THRESHOLD_MS = 180;
const MIN_INSTRUMENTAL_GAP_MS = 5000;
const ANCHOR_RATIO = 0.37;
const SWIPE_LEAD_RATIO = 0.1;
const REST_SCALE = 0.95;
const ACTIVE_SCALE = 1.0;
const SCALE_DURATION_MS = 210;
const OPACITY_DURATION_MS = 220;
const YUMA_EASE = Easing.bezier(0.25, 0.1, 0.25, 1.0);
const INSTRUMENTAL_WAVE_PERIOD_MS = 1800;

interface DisplayLine {
  key: string;
  isInstrumental: boolean;
  timeMs: number;
  endMs: number;
  line?: LyricLine;
  sourceIndex?: number;
}

export interface YumaKaraokeViewProps {
  onClose?: () => void;
  onOpenShareCard?: () => void;
}

function buildDisplayLines(lines: LyricLine[], synced: boolean): DisplayLine[] {
  if (lines.length === 0) return [];
  if (!synced) {
    return lines.map((line, i) => ({
      key: line.id || `plain_${i}`,
      isInstrumental: false,
      timeMs: line.timeMs,
      endMs: line.endMs ?? line.timeMs + 4000,
      line,
      sourceIndex: i,
    }));
  }

  const out: DisplayLine[] = [];
  const first = lines[0];
  if (first.timeMs >= MIN_INSTRUMENTAL_GAP_MS && first.text.trim().length > 0) {
    out.push({
      key: `inst_intro_${first.timeMs}`,
      isInstrumental: true,
      timeMs: 0,
      endMs: first.timeMs,
    });
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1];
    const lastWordEnd =
      line.words && line.words.length > 0
        ? line.words[line.words.length - 1].endMs
        : undefined;
    const rawEnd =
      line.endMs ??
      lastWordEnd ??
      (next && next.timeMs > line.timeMs ? next.timeMs : line.timeMs + 4200);
    const endMs = Math.max(line.timeMs + 200, rawEnd);

    const trimmed = line.text.trim();
    const isSymbolOnly = trimmed.length === 0 || trimmed === '♪' || trimmed === '♫' || trimmed === '...';

    if (isSymbolOnly && next && next.timeMs - line.timeMs >= 2500) {
      out.push({
        key: `inst_sym_${i}_${line.timeMs}`,
        isInstrumental: true,
        timeMs: line.timeMs,
        endMs: next.timeMs,
      });
      continue;
    }

    out.push({
      key: line.id || `line_${i}_${line.timeMs}`,
      isInstrumental: false,
      timeMs: line.timeMs,
      endMs,
      line,
      sourceIndex: i,
    });

    if (next) {
      // Only inject interlude dots when we have a genuine end time (word-synced or explicit endMs)
      // or when the line gap itself is clearly an instrumental break (>= MIN_INSTRUMENTAL_GAP_MS)
      const hasExplicitEnd = Boolean(lastWordEnd !== undefined || line.endMs !== undefined);
      const effectiveEndForGap = hasExplicitEnd ? endMs : line.timeMs + 4200;
      const gapMs = next.timeMs - effectiveEndForGap;
      if (gapMs >= MIN_INSTRUMENTAL_GAP_MS) {
        out.push({
          key: `inst_gap_${i}_${effectiveEndForGap}`,
          isInstrumental: true,
          timeMs: effectiveEndForGap,
          endMs: next.timeMs,
        });
      }
    }
  }

  return out;
}

function distanceOpacity(distance: number, isPast: boolean, userScrolling: boolean): number {
  if (userScrolling) {
    if (distance === 0) return 1;
    if (distance === 1) return 0.78;
    if (distance === 2) return 0.56;
    return 0.4;
  }
  if (distance === 0) return 1;
  if (distance === 1) return isPast ? 0.38 : 0.48;
  if (distance === 2) return isPast ? 0.24 : 0.32;
  return 0.16;
}

// ─── Animated Active Word with Progressive Left-to-Right Sweep ───

interface SweepWordProps {
  word: LyricWord;
  clockMs: SharedValue<number>;
  isBackground?: boolean;
  dimColor: string;
  litColor: string;
  glowColor: string;
  reduceMotion: boolean;
  trailingSpace: boolean;
}

const SweepWord = React.memo(function SweepWord({
  word,
  clockMs,
  isBackground,
  dimColor,
  litColor,
  glowColor,
  reduceMotion,
  trailingSpace,
}: SweepWordProps) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const wordWidthSV = useSharedValue(0);

  const startMs = word.startMs;
  const endMs = Math.max(word.startMs + 60, word.endMs);
  const durMs = Math.max(60, endMs - startMs);
  const leadMs = durMs * SWIPE_LEAD_RATIO;

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0 && Math.abs(w - wordWidthSV.value) > 0.5) {
        wordWidthSV.value = w;
        setMeasuredWidth(w);
      }
    },
    [wordWidthSV]
  );

  const sweepClipStyle = useAnimatedStyle(() => {
    const t = clockMs.value;
    const raw = (t - startMs + leadMs) / durMs;
    const progress = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
    const w = wordWidthSV.value;
    return {
      width: w > 0 ? w * progress : progress >= 1 ? undefined : 0,
      opacity: progress <= 0 ? 0 : 1,
    };
  });

  const liftStyle = useAnimatedStyle(() => {
    if (reduceMotion) return {};
    const t = clockMs.value;
    if (t < startMs || t > endMs + 280) {
      return { transform: [{ translateY: 0 }, { scale: 1 }] };
    }
    const p = Math.min(1, Math.max(0, (t - startMs) / durMs));
    // Smooth sine crest lift during active word, settles cleanly to rest
    const crest = t <= endMs ? Math.sin(p * Math.PI) : Math.max(0, 1 - (t - endMs) / 280);
    return {
      transform: [
        { translateY: -2.0 * crest },
        { scale: 1 + 0.045 * crest },
      ],
    };
  });

  const textStyle = useMemo(
    () => [
      styles.wordText,
      isBackground ? styles.bgLineText : null,
      { fontFamily: FontFamily.extrabold },
    ],
    [isBackground]
  );

  const label = word.text;

  return (
    <Animated.View
      style={[
        styles.wordContainer,
        trailingSpace ? styles.wordGap : null,
        liftStyle,
      ]}
    >
      <Text
        onLayout={handleLayout}
        numberOfLines={1}
        style={[textStyle, { color: dimColor }]}
      >
        {label}
      </Text>

      {measuredWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.sweepOverlay, sweepClipStyle]}
        >
          <Text
            numberOfLines={1}
            style={[
              textStyle,
              {
                color: litColor,
                width: measuredWidth + 2,
              },
            ]}
          >
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
});

// ─── Instrumental / Interlude Break Dots (YumaPlayer drawInstrumentalBreak) ───

interface InstrumentalDotProps {
  index: number;
  startMs: number;
  endMs: number;
  clockMs: SharedValue<number>;
  color: string;
  isActive: boolean;
  reduceMotion: boolean;
}

const InstrumentalDot = React.memo(function InstrumentalDot({
  index,
  startMs,
  endMs,
  clockMs,
  color,
  isActive,
  reduceMotion,
}: InstrumentalDotProps) {
  const durMs = Math.max(1000, endMs - startMs);

  const dotStyle = useAnimatedStyle(() => {
    const t = clockMs.value;
    const elapsed = Math.max(0, t - startMs);
    const p = Math.min(1, elapsed / durMs);
    const fill = Math.min(1, Math.max(0, p * 3 - index));

    if (!isActive) {
      return {
        opacity: 0.24,
        transform: [{ translateY: 0 }, { scale: 0.88 }],
      };
    }

    if (reduceMotion) {
      return {
        opacity: 0.3 + 0.7 * fill,
        transform: [{ translateY: 0 }, { scale: 0.9 + 0.12 * fill }],
      };
    }

    const phase = (2 * Math.PI * elapsed) / INSTRUMENTAL_WAVE_PERIOD_MS + index * 1.0;
    const wave = Math.sin(phase);
    const collapseLead = 260;
    const remaining = endMs - t;
    const collapse = remaining < collapseLead && remaining >= 0 ? remaining / collapseLead : 1;
    const floatDy = wave * 2.2;
    const scale = (1 + 0.14 * wave * (0.4 + 0.6 * fill)) * Math.max(0.01, collapse);
    const opacity = (0.28 + 0.72 * fill) * Math.max(0, collapse);

    return {
      opacity,
      transform: [{ translateY: floatDy }, { scale }],
    };
  });

  return (
    <Animated.View
      style={[
        styles.instrumentalDot,
        { backgroundColor: color },
        dotStyle,
      ]}
    />
  );
});

interface InstrumentalBreakRowProps {
  startMs: number;
  endMs: number;
  clockMs: SharedValue<number>;
  color: string;
  isActive: boolean;
  reduceMotion: boolean;
}

const InstrumentalBreakRow = React.memo(function InstrumentalBreakRow({
  startMs,
  endMs,
  clockMs,
  color,
  isActive,
  reduceMotion,
}: InstrumentalBreakRowProps) {
  return (
    <View style={styles.instrumentalRow}>
      {[0, 1, 2].map((i) => (
        <InstrumentalDot
          key={i}
          index={i}
          startMs={startMs}
          endMs={endMs}
          clockMs={clockMs}
          color={color}
          isActive={isActive}
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  );
});

// ─── Animated Focus Wrapper per Line ───

interface KaraokeLineBlockProps {
  item: DisplayLine;
  isSynced: boolean;
  isWordSynced: boolean;
  isActive: boolean;
  isPast: boolean;
  targetOpacity: number;
  clockMs: SharedValue<number>;
  activeColor: string;
  litColor: string;
  sungColor: string;
  dimColor: string;
  glowColor: string;
  romanizeEnabled: boolean;
  showTranslations: boolean;
  primaryColor: string;
  onSurfaceVariant: string;
  reduceMotion: boolean;
  onPress: (timeMs: number) => void;
  onLayoutY: (key: string, y: number) => void;
}

const KaraokeLineBlock = React.memo(function KaraokeLineBlock({
  item,
  isSynced,
  isWordSynced,
  isActive,
  isPast,
  targetOpacity,
  clockMs,
  activeColor,
  litColor,
  sungColor,
  dimColor,
  glowColor,
  romanizeEnabled,
  showTranslations,
  primaryColor,
  onSurfaceVariant,
  reduceMotion,
  onPress,
  onLayoutY,
}: KaraokeLineBlockProps) {
  const scaleSV = useSharedValue(isActive ? ACTIVE_SCALE : REST_SCALE);
  const opacitySV = useSharedValue(targetOpacity);

  useEffect(() => {
    const nextScale = !isSynced ? 1 : isActive ? ACTIVE_SCALE : REST_SCALE;
    if (reduceMotion) {
      scaleSV.value = nextScale;
      opacitySV.value = targetOpacity;
    } else {
      scaleSV.value = withTiming(nextScale, {
        duration: SCALE_DURATION_MS,
        easing: YUMA_EASE,
      });
      opacitySV.value = withTiming(targetOpacity, {
        duration: OPACITY_DURATION_MS,
        easing: YUMA_EASE,
      });
    }
  }, [isActive, isSynced, opacitySV, reduceMotion, scaleSV, targetOpacity]);

  const animBlockStyle = useAnimatedStyle(() => ({
    opacity: opacitySV.value,
    transform: [{ scale: scaleSV.value }],
  }));

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      onLayoutY(item.key, e.nativeEvent.layout.y);
    },
    [item.key, onLayoutY]
  );

  if (item.isInstrumental) {
    return (
      <Animated.View
        onLayout={handleLayout}
        style={[styles.instrumentalWrap, animBlockStyle]}
      >
        <InstrumentalBreakRow
          startMs={item.timeMs}
          endMs={item.endMs}
          clockMs={clockMs}
          color={litColor}
          isActive={isActive}
          reduceMotion={reduceMotion}
        />
      </Animated.View>
    );
  }

  const line = item.line!;
  const hasWords = isWordSynced && Array.isArray(line.words) && line.words.length > 0;
  const lineTextColor = !isSynced
    ? sungColor
    : isActive
      ? litColor
      : isPast
        ? hexToRgba(sungColor, 0.86)
        : hexToRgba(sungColor, 0.62);

  return (
    <Pressable
      onPress={() => onPress(item.timeMs)}
      onLayout={handleLayout}
      accessibilityRole="button"
      accessibilityLabel={line.text}
    >
      <Animated.View
        style={[
          styles.lineBlock,
          line.isBackground ? styles.bgLineBlock : null,
          { transformOrigin: 'left center' },
          animBlockStyle,
        ]}
      >
        {isActive && hasWords && line.words ? (
          <View style={styles.wordWrap}>
            {line.words.map((word, idx) => (
              <SweepWord
                key={`${idx}_${word.startMs}`}
                word={word}
                clockMs={clockMs}
                isBackground={line.isBackground}
                dimColor={dimColor}
                litColor={litColor}
                glowColor={glowColor}
                reduceMotion={reduceMotion}
                trailingSpace={idx < line.words!.length - 1}
              />
            ))}
          </View>
        ) : (
          <Text
            style={[
              styles.lineText,
              line.isBackground ? styles.bgLineText : null,
              {
                color: lineTextColor,
                fontFamily: isActive ? FontFamily.extrabold : FontFamily.bold,
              },
            ]}
          >
            {line.text || '♪'}
          </Text>
        )}

        {romanizeEnabled && line.romanized ? (
          <Text
            style={[
              styles.romanizedText,
              {
                color: isActive
                  ? 'rgba(255,255,255,0.68)'
                  : 'rgba(255,255,255,0.34)',
              },
            ]}
          >
            {line.romanized}
          </Text>
        ) : null}

        {showTranslations && line.translated ? (
          <Text
            style={[
              styles.translatedText,
              {
                color: isActive
                  ? 'rgba(255,255,255,0.82)'
                  : 'rgba(255,255,255,0.42)',
              },
            ]}
          >
            {line.translated}
          </Text>
        ) : null}
      </Animated.View>
    </Pressable>
  );
});

/**
 * YumaPlayer YDS 2.2 Word-by-Word Karaoke Lyrics View.
 * - UI-thread drift-corrected clock (`clockMs`) for silky 60fps word sweeps
 * - Progressive left-to-right clip reveal across every word with subtle lift & glow
 * - Instrumental/interlude 3-dot wave indicator for gaps >= 5s
 * - Distance-based opacity & scale focus falloff matching YumaPlayer tokens
 * - Graceful line-synced fallback with animated progress hairline
 * - 3-tier display (original + romanized pill + translated)
 * - Tap-to-seek, manual scroll pause + Resume Sync pill, offset -/+ 0.5s, Translate, Explain AI
 */
export function YumaKaraokeView({ onClose, onOpenShareCard }: YumaKaraokeViewProps) {
  const { palette, appearance, haptics } = useTheme();
  const {
    currentTrack,
    currentLyrics,
    isLoadingLyrics,
    isPlaying,
    playbackSettings,
    seekTo,
    loadLyricsForCurrent,
    translateCurrentLyrics,
    explainCurrentLyrics,
    updateLyricsOffset,
    saveCustomLyrics,
    removeCustomLyrics,
  } = useAudio();
  const { positionSec } = useAudioProgress();

  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const lineOffsetsRef = useRef<Record<string, number>>({});
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [userScrolling, setUserScrolling] = useState(false);
  const [containerHeight, setContainerHeight] = useState(400);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const [isTranslating, setIsTranslating] = useState(false);
  const [showTranslations, setShowTranslations] = useState(true);

  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const offsetMs = currentLyrics?.offsetMs ?? appearance.lyricsOffsetMs ?? 0;
  const leadMs = currentLyrics?.wordSynced ? RICHSYNC_OFFSET_MS : LINE_OFFSET_MS;
  const effectiveMs = Math.max(0, positionSec * 1000 + offsetMs + leadMs);
  const rawSpeed = playbackSettings?.playbackSpeed ?? 1;
  const playbackSpeed = clampNumber(rawSpeed, 0.5, 2.0);
  const reduceMotion = appearance.reduceMotion;

  // Drift-corrected UI-thread karaoke clock matching YumaLyricsClock.kt
  const clockMs = useSharedValue(effectiveMs);

  useEffect(() => {
    if (!isPlaying || reduceMotion) {
      cancelAnimation(clockMs);
      clockMs.value = effectiveMs;
      return;
    }

    const drift = Math.abs(effectiveMs - clockMs.value);
    if (drift > DRIFT_SNAP_THRESHOLD_MS) {
      cancelAnimation(clockMs);
      clockMs.value = effectiveMs;
    }

    const lookAheadMs = 180;
    clockMs.value = withTiming(effectiveMs + lookAheadMs * playbackSpeed, {
      duration: lookAheadMs,
      easing: Easing.linear,
    });
  }, [clockMs, effectiveMs, isPlaying, playbackSpeed, reduceMotion]);

  // Reset clock cleanly on track switch
  useEffect(() => {
    cancelAnimation(clockMs);
    clockMs.value = effectiveMs;
    lineOffsetsRef.current = {};
    setAiExplanation(null);
    setAiError(null);
    setUserScrolling(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLyrics?.trackId, currentLyrics?.provider]);

  useEffect(() => {
    return () => {
      cancelAnimation(clockMs);
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    };
  }, [clockMs]);

  const rawLines: LyricLine[] = useMemo(() => currentLyrics?.lines ?? [], [currentLyrics]);
  const displayLines = useMemo(
    () => buildDisplayLines(rawLines, Boolean(currentLyrics?.synced)),
    [currentLyrics?.synced, rawLines]
  );

  const activeDisplayIndex = useMemo(() => {
    if (!currentLyrics?.synced || displayLines.length === 0) return -1;
    let found = -1;
    for (let i = 0; i < displayLines.length; i += 1) {
      if (effectiveMs >= displayLines[i].timeMs) {
        found = i;
      } else {
        break;
      }
    }
    return found;
  }, [currentLyrics?.synced, displayLines, effectiveMs]);

  const hasTranslations = useMemo(
    () => rawLines.some((l) => Boolean(l.translated && l.translated.trim().length > 0)),
    [rawLines]
  );

  const scrollToActive = useCallback(
    (index: number, animated = true) => {
      if (index < 0 || index >= displayLines.length) return;
      const key = displayLines[index].key;
      const y = lineOffsetsRef.current[key];
      if (y === undefined || !scrollRef.current) return;
      const targetY = Math.max(0, y - containerHeight * ANCHOR_RATIO);
      scrollRef.current.scrollTo({ y: targetY, animated });
    },
    [containerHeight, displayLines]
  );

  useEffect(() => {
    if (userScrolling || activeDisplayIndex < 0) return;
    scrollToActive(activeDisplayIndex, !reduceMotion);
  }, [activeDisplayIndex, reduceMotion, scrollToActive, userScrolling]);

  const scheduleAutoResume = useCallback(() => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      setUserScrolling(false);
    }, AUTO_RESUME_MS);
  }, []);

  const handleScrollBeginDrag = useCallback(() => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    setUserScrolling(true);
  }, []);

  const handleScrollEnd = useCallback(
    (_e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scheduleAutoResume();
    },
    [scheduleAutoResume]
  );

  const handleResumeSync = useCallback(() => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    setUserScrolling(false);
    haptics.click();
    if (activeDisplayIndex >= 0) {
      scrollToActive(activeDisplayIndex, !reduceMotion);
    }
  }, [activeDisplayIndex, haptics, reduceMotion, scrollToActive]);

  const handleSeekTime = useCallback(
    (timeMs: number) => {
      if (!currentLyrics?.synced) return;
      haptics.segmentTick();
      const targetSec = Math.max(0, (timeMs - offsetMs) / 1000);
      cancelAnimation(clockMs);
      clockMs.value = Math.max(0, timeMs + leadMs);
      seekTo(targetSec);
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
      setUserScrolling(false);
    },
    [clockMs, currentLyrics?.synced, haptics, leadMs, offsetMs, seekTo]
  );

  const handleLineLayout = useCallback((key: string, y: number) => {
    lineOffsetsRef.current[key] = y;
  }, []);

  const handleOffsetAdjust = useCallback(
    (deltaMs: number) => {
      haptics.segmentTick();
      const next = clampNumber(offsetMs + deltaMs, -5000, 5000);
      updateLyricsOffset(next);
    },
    [haptics, offsetMs, updateLyricsOffset]
  );

  const handleTranslate = useCallback(async () => {
    if (hasTranslations) {
      haptics.click();
      setShowTranslations((v) => !v);
      return;
    }
    if (isTranslating) return;
    haptics.medium();
    setIsTranslating(true);
    try {
      await translateCurrentLyrics();
      setShowTranslations(true);
    } catch {
      // Errors handled gracefully inside context
    } finally {
      setIsTranslating(false);
    }
  }, [hasTranslations, haptics, isTranslating, translateCurrentLyrics]);

  const handleExplainAi = useCallback(async () => {
    haptics.medium();
    setAiModalOpen(true);
    if (aiExplanation && !aiError) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const result = await explainCurrentLyrics();
      if (result && result.trim().length > 0) {
        setAiExplanation(result.trim());
      } else {
        setAiError(
          'Add an AI provider key in Settings -> Lyrics & AI to generate lyric explanations.'
        );
      }
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Unable to generate explanation right now.'
      );
    } finally {
      setAiLoading(false);
    }
  }, [aiError, aiExplanation, explainCurrentLyrics, haptics]);

  const handleReloadLyrics = useCallback(() => {
    haptics.click();
    loadLyricsForCurrent();
  }, [haptics, loadLyricsForCurrent]);

  const sungColor = '#FFFFFF';
  const litColor = '#FFFFFF';
  const dimColor = 'rgba(255,255,255,0.34)';
  const glowColor = 'transparent';

  return (
    <View style={styles.container}>
      {/* Clean full-bleed lyrics stage (no duplicate header bar — exact match to video 02:06–02:21) */}
      <View
        style={styles.stage}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0) setContainerHeight(h);
        }}
      >
        {isLoadingLyrics ? (
          <View style={styles.centerState}>
            <YumaArcLoader size="lg" color={palette.primary} />
            <Text style={[styles.stateText, { color: palette.onSurfaceVariant }]}>
              Fetching synced lyrics…
            </Text>
          </View>
        ) : !currentLyrics || (rawLines.length === 0 && !currentLyrics.plainText) ? (
          <View style={styles.centerState}>
            <Text style={[styles.stateTitle, { color: palette.onSurface }]}>
              No lyrics found yet
            </Text>
            <Text style={[styles.stateText, { color: palette.onSurfaceVariant }]}>
              Retry the lyrics waterfall or upload your own .lrc / .txt file.
            </Text>
            <View style={{ flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs }}>
              <YumaPressable
                onPress={handleReloadLyrics}
                style={[
                  styles.retryBtn,
                  { backgroundColor: hexToRgba(palette.onSurface, 0.12) },
                ]}
              >
                <RefreshCw size={15} color={palette.onSurface} />
                <Text style={[styles.retryText, { color: palette.onSurface }]}>Retry</Text>
              </YumaPressable>
              <YumaPressable
                onPress={() => {
                  haptics.click();
                  setUploadModalOpen(true);
                }}
                style={[
                  styles.retryBtn,
                  { backgroundColor: hexToRgba(palette.primary, 0.22) },
                ]}
              >
                <FileUp size={15} color={palette.primary} />
                <Text style={[styles.retryText, { color: palette.primary }]}>Upload Lyrics</Text>
              </YumaPressable>
            </View>
          </View>
        ) : !currentLyrics.synced && currentLyrics.plainText && rawLines.length === 0 ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            <Text style={[styles.plainText, { color: palette.onSurface }]}>
              {currentLyrics.plainText}
            </Text>
          </ScrollView>
        ) : (
          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={handleScrollEnd}
            onMomentumScrollEnd={handleScrollEnd}
            scrollEventThrottle={32}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingTop: Math.max(Spacing.lg, containerHeight * 0.14),
                paddingBottom: containerHeight * 0.52,
              },
            ]}
          >
            {displayLines.map((item, index) => {
              const isSynced = currentLyrics.synced;
              const isActive = isSynced && index === activeDisplayIndex;
              const isPast = isSynced && activeDisplayIndex >= 0 && index < activeDisplayIndex;
              const dist =
                !isSynced
                  ? 0
                  : activeDisplayIndex >= 0
                    ? Math.abs(index - activeDisplayIndex)
                    : index + 1;
              const targetOpacity = !isSynced
                ? 1
                : distanceOpacity(dist, isPast, userScrolling);

              return (
                <KaraokeLineBlock
                  key={item.key}
                  item={item}
                  isSynced={isSynced}
                  isWordSynced={currentLyrics.wordSynced}
                  isActive={isActive}
                  isPast={isPast}
                  targetOpacity={targetOpacity}
                  clockMs={clockMs}
                  activeColor={palette.primary}
                  litColor={litColor}
                  sungColor={sungColor}
                  dimColor={dimColor}
                  glowColor={glowColor}
                  romanizeEnabled={appearance.romanizeLyrics}
                  showTranslations={showTranslations}
                  primaryColor={palette.primary}
                  onSurfaceVariant={palette.onSurfaceVariant}
                  reduceMotion={reduceMotion}
                  onPress={handleSeekTime}
                  onLayoutY={handleLineLayout}
                />
              );
            })}
          </ScrollView>
        )}

        {/* Top & bottom soft gradient edge fades so scrolling lyrics melt smoothly */}
        <LinearGradient
          pointerEvents="none"
          colors={[
            hexToRgba(palette.background, palette.isDark ? 0.62 : 0.72),
            hexToRgba(palette.background, 0),
          ]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 44,
          }}
        />
        <LinearGradient
          pointerEvents="none"
          colors={[
            hexToRgba(palette.background, 0),
            hexToRgba(palette.background, palette.isDark ? 0.68 : 0.76),
          ]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: 68,
          }}
        />

        {/* Resume Auto-Scroll Pill */}
        {userScrolling && currentLyrics?.synced ? (
          <YumaPressable
            onPress={handleResumeSync}
            style={[
              styles.resumePill,
              {
                backgroundColor: palette.primary,
                shadowColor: '#000000',
              },
            ]}
          >
            <Text style={[styles.resumeText, { color: palette.onPrimary }]}>
              Resume Sync
            </Text>
          </YumaPressable>
        ) : null}
      </View>

      {currentLyrics?.provider === 'lrcred' ? (
        <View style={{ alignItems: 'center', marginBottom: 4 }}>
          <Pressable
            onPress={() => {
              void Linking.openURL('https://lrc.red');
            }}
            accessibilityRole="link"
            accessibilityLabel="Lyrics provided by lrc.red"
            hitSlop={8}
          >
            <Text
              style={{
                fontFamily: FontFamily.medium,
                fontSize: 11,
                color: hexToRgba(palette.onSurfaceVariant, 0.78),
                textDecorationLine: 'underline',
              }}
            >
              Lyrics by lrc.red
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Bottom Action Bar: Offset -/+ 0.5s | Translate | Explain with AI */}
      <View style={styles.controlsBar}>
        <View
          style={[
            styles.offsetGroup,
            {
              backgroundColor: hexToRgba(palette.onSurface, 0.08),
              borderColor: palette.glassBorder,
            },
          ]}
        >
          <YumaPressable
            onPress={() => handleOffsetAdjust(-OFFSET_STEP_MS)}
            style={styles.offsetBtn}
            accessibilityLabel="Delay lyrics by 0.5 seconds"
          >
            <Minus size={14} color={palette.onSurface} />
          </YumaPressable>
          <Text style={[styles.offsetLabel, { color: palette.onSurface }]}>
            {formatOffsetSeconds(offsetMs)}
          </Text>
          <YumaPressable
            onPress={() => handleOffsetAdjust(OFFSET_STEP_MS)}
            style={styles.offsetBtn}
            accessibilityLabel="Advance lyrics by 0.5 seconds"
          >
            <Plus size={14} color={palette.onSurface} />
          </YumaPressable>
        </View>

        <View style={styles.actionPills}>
          {currentLyrics?.provider === 'custom' ? (
            <YumaPressable
              onPress={() => {
                haptics.click();
                setUploadModalOpen(true);
              }}
              style={[
                styles.actionPill,
                {
                  backgroundColor: hexToRgba(palette.primary, 0.18),
                  borderColor: hexToRgba(palette.primary, 0.4),
                },
              ]}
              accessibilityLabel="Edit custom lyrics"
            >
              <FileUp size={14} color={palette.primary} />
            </YumaPressable>
          ) : null}
          <YumaPressable
            onPress={handleTranslate}
            disabled={rawLines.length === 0 || isTranslating}
            style={[
              styles.actionPill,
              {
                backgroundColor:
                  hasTranslations && showTranslations
                    ? hexToRgba(palette.primary, 0.24)
                    : hexToRgba(palette.onSurface, 0.08),
                borderColor:
                  hasTranslations && showTranslations
                    ? hexToRgba(palette.primary, 0.44)
                    : palette.glassBorder,
              },
            ]}
          >
            {isTranslating ? (
              <YumaArcLoader size={13} color={palette.primary} />
            ) : (
              <Languages
                size={14}
                color={
                  hasTranslations && showTranslations
                    ? palette.primary
                    : palette.onSurface
                }
              />
            )}
            <Text
              style={[
                styles.actionLabel,
                {
                  color:
                    hasTranslations && showTranslations
                      ? palette.primary
                      : palette.onSurface,
                },
              ]}
            >
              {hasTranslations ? (showTranslations ? 'Translated' : 'Original') : 'Translate'}
            </Text>
          </YumaPressable>

          <YumaPressable
            onPress={handleExplainAi}
            disabled={rawLines.length === 0}
            style={[
              styles.actionPill,
              {
                backgroundColor: hexToRgba(palette.secondary, 0.18),
                borderColor: hexToRgba(palette.secondary, 0.36),
              },
            ]}
          >
            <BookOpen size={14} color={palette.secondary} />
            <Text style={[styles.actionLabel, { color: palette.secondary }]}>
              Explain AI
            </Text>
          </YumaPressable>
        </View>
      </View>

      {/* Explain with AI Modal */}
      <Modal
        visible={aiModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAiModalOpen(false)}
      >
        <View style={[styles.modalScrim, { backgroundColor: palette.scrim }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setAiModalOpen(false)}
          />
          <YumaGlassCard
            borderRadius={Radius.sheet}
            backgroundColor={palette.surfaceContainerHigh}
            style={styles.aiSheet}
          >
            <View style={styles.aiHeader}>
              <View style={styles.aiTitleRow}>
                <BookOpen size={18} color={palette.primary} />
                <Text style={[styles.aiTitle, { color: palette.onSurface }]}>
                  Lyric Meaning
                </Text>
              </View>
              <YumaPressable
                onPress={() => setAiModalOpen(false)}
                style={[
                  styles.iconPill,
                  { backgroundColor: hexToRgba(palette.onSurface, 0.08) },
                ]}
              >
                <X size={16} color={palette.onSurface} />
              </YumaPressable>
            </View>

            {currentTrack ? (
              <Text
                numberOfLines={1}
                style={[styles.aiTrackSub, { color: palette.onSurfaceVariant }]}
              >
                {currentTrack.title} — {currentTrack.artist}
              </Text>
            ) : null}

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={styles.aiBody}
              contentContainerStyle={styles.aiBodyContent}
            >
              {aiLoading ? (
                <View style={styles.aiCenter}>
                  <YumaArcLoader size="sm" color={palette.primary} />
                  <Text style={[styles.stateText, { color: palette.onSurfaceVariant }]}>
                    Analyzing themes and metaphors…
                  </Text>
                </View>
              ) : aiError ? (
                <Text style={[styles.aiParagraph, { color: palette.error }]}>
                  {aiError}
                </Text>
              ) : (
                <Text style={[styles.aiParagraph, { color: palette.onSurface }]}>
                  {aiExplanation}
                </Text>
              )}
            </ScrollView>
          </YumaGlassCard>
        </View>
      </Modal>

      <CustomLyricsModal
        visible={uploadModalOpen}
        trackTitle={currentTrack?.title}
        initialText={
          currentLyrics?.provider === 'custom'
            ? currentLyrics.plainText || currentLyrics.lines.map((l) => l.text).join('\n')
            : ''
        }
        canRemove={currentLyrics?.provider === 'custom'}
        onClose={() => setUploadModalOpen(false)}
        onSave={async (rawText) => {
          await saveCustomLyrics(rawText);
        }}
        onRemove={async () => {
          await removeCustomLyrics();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.xs,
    gap: Spacing.sm,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
  },
  heading: {
    fontFamily: FontFamily.bold,
    fontSize: 20,
    lineHeight: 26,
  },
  providerBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  providerText: {
    fontFamily: FontFamily.semibold,
    fontSize: 9.5,
    letterSpacing: 0.4,
  },
  iconPill: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    position: 'relative',
  },
  scrollContent: {
    paddingHorizontal: 6,
    gap: 22,
  },
  lineBlock: {
    gap: 3,
    paddingVertical: 2,
  },
  bgLineBlock: {
    paddingLeft: 14,
  },
  wordWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
  },
  wordContainer: {
    position: 'relative',
  },
  wordGap: {
    marginRight: 6.5,
  },
  wordText: {
    fontSize: 23,
    lineHeight: 30,
    letterSpacing: -0.3,
  },
  sweepOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  lineText: {
    fontSize: 23,
    lineHeight: 30,
    letterSpacing: -0.3,
  },
  bgLineText: {
    fontSize: 18,
    lineHeight: 24,
    fontStyle: 'italic',
  },
  lineProgressTrack: {
    height: 3,
    width: 96,
    borderRadius: Radius.pill,
    overflow: 'hidden',
    marginTop: 2,
  },
  lineProgressFill: {
    height: '100%',
    width: '100%',
    borderRadius: Radius.pill,
  },
  instrumentalWrap: {
    paddingVertical: 10,
    paddingHorizontal: 2,
  },
  instrumentalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 22,
  },
  instrumentalDot: {
    width: 10,
    height: 10,
    borderRadius: Radius.pill,
  },
  romanizedPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 2.5,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    marginTop: 1,
  },
  romanizedText: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  translatedText: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    lineHeight: 19,
  },
  plainText: {
    fontFamily: FontFamily.semibold,
    fontSize: 18,
    lineHeight: 30,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  stateTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 17,
  },
  stateText: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    textAlign: 'center',
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: Radius.pill,
    marginTop: 6,
  },
  retryText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  resumePill: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 14,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    elevation: 6,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  resumeText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.sm + 4,
  },
  offsetGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 0.5,
    height: 36,
    paddingHorizontal: 4,
  },
  offsetBtn: {
    width: 28,
    height: 28,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offsetLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    minWidth: 40,
    textAlign: 'center',
  },
  actionPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 0.5,
  },
  actionLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  modalScrim: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  aiSheet: {
    maxHeight: '68%',
    padding: Spacing.md + 4,
  },
  aiHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  aiTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  aiTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
  },
  aiTrackSub: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
    marginTop: 2,
    marginBottom: Spacing.sm,
  },
  aiBody: {
    maxHeight: 340,
  },
  aiBodyContent: {
    paddingVertical: Spacing.xs,
  },
  aiCenter: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.lg,
  },
  aiParagraph: {
    fontFamily: FontFamily.regular,
    fontSize: 14.5,
    lineHeight: 22,
  },
});
