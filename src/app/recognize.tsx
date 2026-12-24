import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  ArrowLeft,
  AudioWaveform,
  Disc3,
  Info,
  Mic,
  Play,
  Trash2,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  SectionHeader,
  YumaGlassCard,
  YumaPreferenceRow,
  YumaPressable,
  YumaSegmentGroup,
} from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { songDao } from '@/db';
import { recognizeAudioSample } from '@/services/api';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { ShazamMatch, Track } from '@/types/music';

import { captureAudioFingerprint, isNativeAvailable } from '../../modules/shorty-native';

function PulseRing({
  active,
  delayMs,
  color,
  reduceMotion,
}: {
  active: boolean;
  delayMs: number;
  color: string;
  reduceMotion: boolean;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!active || reduceMotion) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = withDelay(
      delayMs,
      withRepeat(
        withTiming(1, { duration: 1900, easing: Easing.out(Easing.cubic) }),
        -1,
        false
      )
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [active, delayMs, progress, reduceMotion]);

  const style = useAnimatedStyle(() => ({
    opacity: active ? (1 - progress.value) * 0.55 : 0,
    transform: [{ scale: 1 + progress.value * 1.45 }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        {
          borderColor: color,
          backgroundColor: hexToRgba(color, 0.08),
        },
        style,
      ]}
    />
  );
}

function matchToTrack(match: ShazamMatch): Track {
  return {
    id: match.youtubeId || `shazam_${match.id}`,
    youtubeId: match.youtubeId ?? null,
    title: match.title,
    artist: match.artist,
    artists: [{ id: match.artist.toLowerCase().replace(/\s+/g, '_'), name: match.artist }],
    albumName: match.album ?? null,
    durationSec: 0,
    thumbnailUrl: match.thumbnailUrl ?? null,
    source: 'youtube',
  };
}

export default function RecognizeScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { playTrack } = useAudio();

  const nativeSupported = isNativeAvailable();
  const [isListening, setIsListening] = useState(false);
  const [statusText, setStatusText] = useState(
    nativeSupported ? 'Tap to identify any song playing nearby' : 'Preview mode — native mic capture requires dev build'
  );
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lastMatch, setLastMatch] = useState<ShazamMatch | null>(null);
  const [history, setHistory] = useState<ShazamMatch[]>([]);

  const loadHistory = useCallback(async () => {
    try {
      const items = await songDao.getShazamHistory(30);
      setHistory(items);
    } catch {
      setHistory([]);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleListen = useCallback(async () => {
    if (isListening) return;
    haptics.medium();
    setErrorText(null);
    setLastMatch(null);
    setIsListening(true);
    setStatusText('Listening for 5 seconds...');

    try {
      const capture = await captureAudioFingerprint(5000);
      if (!capture.ok || !capture.base64Pcm) {
        setStatusText('Microphone fingerprinting unavailable');
        setErrorText(
          capture.error ??
            'Install a custom development build (npx expo run:android) to enable native audio fingerprinting in Shorty.'
        );
        haptics.reject();
        return;
      }

      setStatusText('Matching audio fingerprint...');
      const result = await recognizeAudioSample(capture.base64Pcm, capture.sampleRate, {
        sampleDurationMs: capture.durationMs || 5000,
      });

      if (!result.ok || !result.match) {
        setStatusText('No match found');
        setErrorText(result.error ?? 'Try moving closer to the speaker and tap again.');
        haptics.reject();
        return;
      }

      setLastMatch(result.match);
      setStatusText('Song recognized!');
      haptics.confirm();
      await songDao.saveShazamMatch(result.match);
      await loadHistory();
    } catch (err) {
      setStatusText('Recognition failed');
      setErrorText(err instanceof Error ? err.message : 'Unexpected error while recognizing.');
      haptics.reject();
    } finally {
      setIsListening(false);
    }
  }, [haptics, isListening, loadHistory]);

  const handleClearHistory = useCallback(async () => {
    haptics.light();
    await songDao.clearShazamHistory();
    setHistory([]);
  }, [haptics]);

  const handlePlayMatch = useCallback(
    async (match: ShazamMatch) => {
      haptics.click();
      await playTrack(matchToTrack(match));
    },
    [haptics, playTrack]
  );

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Header */}
        <View style={styles.topBar}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/');
            }}
            style={[styles.iconButton, { backgroundColor: palette.glassBackground, borderColor: palette.glassBorder }]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.topTitleWrap}>
            <Text style={[styles.topTitle, { color: palette.onSurface }]}>
              Music Recognition
            </Text>
            <Text style={[styles.topSubtitle, { color: palette.onSurfaceVariant }]}>
              Shazam-powered song identifier
            </Text>
          </View>
          <View style={[styles.statusPill, { backgroundColor: hexToRgba(nativeSupported ? '#4ADE80' : palette.primary, 0.16) }]}>
            <Text style={[styles.statusPillText, { color: nativeSupported ? '#4ADE80' : palette.primary }]}>
              {nativeSupported ? 'Native' : 'Expo Go'}
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Pulse Stage */}
          <View style={styles.stage}>
            <PulseRing
              active={isListening}
              delayMs={0}
              color={palette.primary}
              reduceMotion={appearance.reduceMotion}
            />
            <PulseRing
              active={isListening}
              delayMs={620}
              color={palette.secondary}
              reduceMotion={appearance.reduceMotion}
            />
            <PulseRing
              active={isListening}
              delayMs={1240}
              color={palette.primary}
              reduceMotion={appearance.reduceMotion}
            />

            <YumaPressable
              onPress={() => void handleListen()}
              disabled={isListening}
              style={[
                styles.listenOrb,
                {
                  backgroundColor: isListening ? palette.secondary : palette.primary,
                  shadowColor: palette.primary,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Tap to recognize song"
            >
              {isListening ? (
                <AudioWaveform size={44} color={palette.onPrimary} />
              ) : (
                <Mic size={44} color={palette.onPrimary} />
              )}
            </YumaPressable>
          </View>

          <Text style={[styles.stageStatus, { color: palette.onSurface }]}>
            {statusText}
          </Text>

          {/* Expo Go Guidance Card */}
          {!nativeSupported ? (
            <YumaGlassCard
              backgroundColor={hexToRgba(palette.primary, 0.1)}
              borderColor={hexToRgba(palette.primary, 0.35)}
              style={styles.infoCard}
            >
              <Info size={20} color={palette.primary} />
              <View style={styles.infoTextWrap}>
                <Text style={[styles.infoTitle, { color: palette.onSurface }]}>
                  Development Build Required for Mic Capture
                </Text>
                <Text style={[styles.infoDesc, { color: palette.onSurfaceVariant }]}>
                  Expo Go does not bundle the native `ShortyNative` PCM audio fingerprinter. Run `npx expo run:android` (or EAS dev build) to unlock live recognition.
                </Text>
              </View>
            </YumaGlassCard>
          ) : null}

          {errorText && nativeSupported ? (
            <YumaGlassCard
              backgroundColor={hexToRgba(palette.error, 0.12)}
              borderColor={hexToRgba(palette.error, 0.35)}
              style={styles.infoCard}
            >
              <Info size={20} color={palette.error} />
              <Text style={[styles.infoDesc, { color: palette.error, flex: 1 }]}>
                {errorText}
              </Text>
            </YumaGlassCard>
          ) : null}

          {/* Last Match Highlight */}
          {lastMatch ? (
            <YumaGlassCard style={styles.matchCard}>
              {lastMatch.thumbnailUrl ? (
                <Image
                  source={{ uri: lastMatch.thumbnailUrl }}
                  style={styles.matchArt}
                  contentFit="cover"
                />
              ) : (
                <View style={[styles.matchArt, { backgroundColor: palette.surfaceContainerHigh, alignItems: 'center', justifyContent: 'center' }]}>
                  <Disc3 size={28} color={palette.primary} />
                </View>
              )}
              <View style={styles.matchTextWrap}>
                <Text style={[styles.matchBadge, { color: palette.primary }]}>
                  MATCH FOUND
                </Text>
                <Text numberOfLines={1} style={[styles.matchTitle, { color: palette.onSurface }]}>
                  {lastMatch.title}
                </Text>
                <Text numberOfLines={1} style={[styles.matchArtist, { color: palette.onSurfaceVariant }]}>
                  {lastMatch.artist}
                </Text>
              </View>
              <YumaPressable
                onPress={() => void handlePlayMatch(lastMatch)}
                style={[styles.playCircle, { backgroundColor: palette.primary }]}
              >
                <Play size={18} color={palette.onPrimary} fill={palette.onPrimary} />
              </YumaPressable>
            </YumaGlassCard>
          ) : null}

          {/* History */}
          <View style={styles.historySection}>
            <SectionHeader
              title="Recent Matches"
              subtitle={history.length > 0 ? `${history.length} saved` : 'No history yet'}
              actionLabel={history.length > 0 ? 'Clear' : undefined}
              onActionPress={history.length > 0 ? () => void handleClearHistory() : undefined}
            />

            {history.length === 0 ? (
              <YumaGlassCard style={styles.emptyHistory}>
                <Trash2 size={0} color="transparent" />
                <Text style={[styles.emptyHistoryText, { color: palette.onSurfaceVariant }]}>
                  Songs you identify will appear here for 1-tap playback.
                </Text>
              </YumaGlassCard>
            ) : (
              <YumaSegmentGroup>
                {history.map((item) => (
                  <YumaPreferenceRow
                    key={`${item.id}_${item.matchedAt}`}
                    title={item.title}
                    description={`${item.artist}${item.album ? ` • ${item.album}` : ''}`}
                    onPress={() => void handlePlayMatch(item)}
                    icon={
                      item.thumbnailUrl ? (
                        <Image
                          source={{ uri: item.thumbnailUrl }}
                          style={styles.historyArt}
                          contentFit="cover"
                        />
                      ) : (
                        <Disc3 size={20} color={palette.primary} />
                      )
                    }
                    trailing={
                      <View style={[styles.historyPlay, { backgroundColor: hexToRgba(palette.primary, 0.16) }]}>
                        <Play size={14} color={palette.primary} fill={palette.primary} />
                      </View>
                    }
                  />
                ))}
              </YumaSegmentGroup>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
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
  topTitleWrap: {
    flex: 1,
  },
  topTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
  },
  topSubtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.pill,
  },
  statusPillText: {
    fontFamily: FontFamily.semibold,
    fontSize: 11.5,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 160,
    gap: Spacing.md,
  },
  stage: {
    height: 260,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  ring: {
    position: 'absolute',
    width: 132,
    height: 132,
    borderRadius: 66,
    borderWidth: 2,
  },
  listenOrb: {
    width: 128,
    height: 128,
    borderRadius: 64,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 10,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 20,
  },
  stageStatus: {
    fontFamily: FontFamily.semibold,
    fontSize: 16,
    textAlign: 'center',
    marginTop: -Spacing.sm,
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
  },
  infoTextWrap: {
    flex: 1,
    gap: 4,
  },
  infoTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
  },
  infoDesc: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 18,
  },
  matchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  matchArt: {
    width: 68,
    height: 68,
    borderRadius: Radius.md,
  },
  matchTextWrap: {
    flex: 1,
    gap: 2,
  },
  matchBadge: {
    fontFamily: FontFamily.bold,
    fontSize: 10.5,
    letterSpacing: 0.8,
  },
  matchTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 17,
  },
  matchArtist: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
  },
  playCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historySection: {
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  emptyHistory: {
    padding: Spacing.lg,
    alignItems: 'center',
  },
  emptyHistoryText: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    textAlign: 'center',
  },
  historyArt: {
    width: Spacing.iconBoxSize,
    height: Spacing.iconBoxSize,
    borderRadius: Radius.sm,
  },
  historyPlay: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
