/**
 * Choreographed YumaPlayer-style Recap story slides.
 *
 * Uses `enter`/`exit` progress SharedValues, `dragX` rubber-band offset,
 * dynamic `RecapPalette` tinting, and `RecapPrimitives` for 60fps UI-thread motion.
 */

import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Calendar,
  ChevronRight,
  Disc3,
  Flame,
  Headphones,
  ListMusic,
  Play,
  Repeat,
  Share2,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react-native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import { YumaGlassCard, YumaPressable } from '@/components/yds';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { ArtistRef, RecapStats, Track } from '@/types/music';

import { type RecapPalette } from './recapPalette';
import {
  RecapGiantWordPlane,
  RecapLineMotion,
  RecapOdometerText,
  RecapSpotlightCard,
  RecapVinylCard,
  ViewShot,
  shareRecapViewPng,
  type RecapShareCardData,
  type ViewShotRef,
} from './RecapPrimitives';

export type RecapSlideId =
  | 'hey'
  | 'journey'
  | 'minutes'
  | 'firstSong'
  | 'weekday'
  | 'rhythm'
  | 'artists'
  | 'songCountdown'
  | 'topSong'
  | 'albumsDeck'
  | 'repeat'
  | 'discoveries'
  | 'genres'
  | 'summary';

export interface RecapSlideConfig {
  id: RecapSlideId;
  durationMs: number;
  previewTrack: Track | null;
  paletteUrl: string | null;
}

const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAYS_FULL = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

function formatDurationCompact(ms: number): string {
  const totalMins = Math.max(0, Math.round(ms / 60_000));
  if (totalMins >= 60) {
    const hrs = Math.floor(totalMins / 60);
    const rem = totalMins % 60;
    return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
  }
  return `${totalMins}m`;
}

function formatDateLabel(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return 'Recently';
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return 'Recently';
  }
}

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h > 12 ? `${h - 12} PM` : `${h} AM`;
}

export function buildRecapShareData(
  stats: RecapStats,
  palette: RecapPalette
): RecapShareCardData {
  const topTrack = stats.topTracks[0]?.track ?? null;
  return {
    periodLabel: stats.periodLabel,
    headlineValue: stats.totalListeningMinutes.toLocaleString(),
    headlineLabel: 'minutes listened',
    topTrackTitle: topTrack?.title ?? null,
    topTrackArtist: topTrack?.artist ?? null,
    topTrackArtworkUrl: topTrack?.thumbnailUrl ?? null,
    topArtists: stats.topArtists.slice(0, 3).map((a) => a.artist.name),
    stats: [
      { label: 'Plays', value: stats.totalPlays.toLocaleString() },
      { label: 'Tracks', value: stats.uniqueTracks.toLocaleString() },
      { label: 'Artists', value: stats.uniqueArtists.toLocaleString() },
    ],
    palette,
  };
}

/**
 * Computes the ordered slide list, skipping any slide whose data is missing.
 */
export function getActiveRecapSlides(stats: RecapStats): RecapSlideConfig[] {
  const top1 = stats.topTracks[0]?.track ?? null;
  const top2 = stats.topTracks[1]?.track ?? null;
  const top3 = stats.topTracks[2]?.track ?? null;
  const firstArtistTrack =
    stats.topArtists[0]
      ? stats.topTracks.find((t) =>
          t.track.artist
            .toLowerCase()
            .includes(stats.topArtists[0].artist.name.toLowerCase())
        )?.track ?? top1
      : top1;

  const slides: RecapSlideConfig[] = [];

  slides.push({
    id: 'hey',
    durationMs: 4800,
    previewTrack: top1,
    paletteUrl: top1?.thumbnailUrl ?? stats.topArtists[0]?.artist.thumbnailUrl ?? null,
  });

  if (stats.joinedAtMs || (stats.allTimePlayTimeMs ?? 0) > 0) {
    slides.push({
      id: 'journey',
      durationMs: 5500,
      previewTrack: top1,
      paletteUrl: top1?.thumbnailUrl ?? null,
    });
  }

  slides.push({
    id: 'minutes',
    durationMs: 5600,
    previewTrack: top1,
    paletteUrl: top1?.thumbnailUrl ?? null,
  });

  if (stats.firstTrack?.track) {
    slides.push({
      id: 'firstSong',
      durationMs: 5800,
      previewTrack: stats.firstTrack.track,
      paletteUrl: stats.firstTrack.track.thumbnailUrl ?? top1?.thumbnailUrl ?? null,
    });
  }

  if (stats.weekdayMs && stats.weekdayMs.some((v) => v > 0)) {
    slides.push({
      id: 'weekday',
      durationMs: 6000,
      previewTrack: top1,
      paletteUrl: top1?.thumbnailUrl ?? null,
    });
  }

  if (stats.hourlyMs && stats.hourlyMs.some((v) => v > 0)) {
    slides.push({
      id: 'rhythm',
      durationMs: 6000,
      previewTrack: top2 ?? top1,
      paletteUrl: (top2 ?? top1)?.thumbnailUrl ?? null,
    });
  }

  if (stats.topArtists.length > 0) {
    slides.push({
      id: 'artists',
      durationMs: 6800,
      previewTrack: firstArtistTrack,
      paletteUrl: stats.topArtists[0].artist.thumbnailUrl ?? firstArtistTrack?.thumbnailUrl ?? null,
    });
  }

  if (stats.topTracks.length >= 2) {
    slides.push({
      id: 'songCountdown',
      durationMs: 6600,
      previewTrack: top2 ?? top3 ?? top1,
      paletteUrl: (top2 ?? top3)?.thumbnailUrl ?? null,
    });
  }

  if (top1) {
    slides.push({
      id: 'topSong',
      durationMs: 7200,
      previewTrack: top1,
      paletteUrl: top1.thumbnailUrl ?? null,
    });
  }

  if (stats.topAlbums.length > 0) {
    const firstAlbum = stats.topAlbums[0];
    slides.push({
      id: 'albumsDeck',
      durationMs: 8200,
      previewTrack: firstAlbum.previewTrack ?? top1,
      paletteUrl: firstAlbum.thumbnailUrl ?? top1?.thumbnailUrl ?? null,
    });
  }

  if (stats.repeatTrack && stats.repeatTrack.plays >= 2) {
    slides.push({
      id: 'repeat',
      durationMs: 6200,
      previewTrack: stats.repeatTrack.track,
      paletteUrl: stats.repeatTrack.track.thumbnailUrl ?? top1?.thumbnailUrl ?? null,
    });
  }

  if ((stats.newTracksCount ?? 0) > 0 && (stats.newTracks?.length ?? 0) > 0) {
    const firstNew = stats.newTracks![0];
    slides.push({
      id: 'discoveries',
      durationMs: 6400,
      previewTrack: firstNew ?? top1,
      paletteUrl: firstNew?.thumbnailUrl ?? top1?.thumbnailUrl ?? null,
    });
  }

  if (stats.topGenres.length > 0) {
    slides.push({
      id: 'genres',
      durationMs: 6000,
      previewTrack: top1,
      paletteUrl: top1?.thumbnailUrl ?? null,
    });
  }

  slides.push({
    id: 'summary',
    durationMs: 0, // Hold summary open
    previewTrack: top1,
    paletteUrl: top1?.thumbnailUrl ?? null,
  });

  return slides;
}

export interface RecapSlideProps {
  slideId: RecapSlideId;
  stats: RecapStats;
  palette: RecapPalette;
  enter: SharedValue<number>;
  exit: SharedValue<number>;
  dragX: SharedValue<number>;
  reduceMotion: boolean;
  userName?: string | null;
  userAvatarUrl?: string | null;
  sharing?: boolean;
  onPlayTrack: (track: Track) => void;
  onOpenArtist?: (artist: ArtistRef) => void;
  onPreviewTrack: (track: Track | null) => void;
  onSelectPalette: (url: string | null | undefined) => void;
  onSetAutoAdvancePaused: (paused: boolean) => void;
  onShareCard: () => void;
  onShareText: () => void;
  onClose: () => void;
}

export function RecapSlideView(props: RecapSlideProps) {
  switch (props.slideId) {
    case 'hey':
      return <HeySlide {...props} />;
    case 'journey':
      return <JourneySlide {...props} />;
    case 'minutes':
      return <MinutesCascadeSlide {...props} />;
    case 'firstSong':
      return <FirstSongSlide {...props} />;
    case 'weekday':
      return <WeekdaySlide {...props} />;
    case 'rhythm':
      return <RhythmSlide {...props} />;
    case 'artists':
      return <ArtistsSlide {...props} />;
    case 'songCountdown':
      return <SongCountdownSlide {...props} />;
    case 'topSong':
      return <TopSongSlide {...props} />;
    case 'albumsDeck':
      return <AlbumsDeckSlide {...props} />;
    case 'repeat':
      return <RepeatSlide {...props} />;
    case 'discoveries':
      return <DiscoveriesSlide {...props} />;
    case 'genres':
      return <GenresSlide {...props} />;
    case 'summary':
      return <EndSummarySlide {...props} />;
  }
}

// ---------------------------------------------------------------------------
// 1. HeySlide
// ---------------------------------------------------------------------------
function HeySlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  userName,
  userAvatarUrl,
}: RecapSlideProps) {
  const firstName = userName?.trim().split(' ')[0] || 'listener';

  const avatarStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { opacity: 1, transform: [{ scale: 1 }] };
    const s = interpolate(enter.value, [0, 0.65, 1], [0.45, 1.08, 1], Extrapolation.CLAMP);
    const o = interpolate(enter.value, [0, 0.35], [0, 1], Extrapolation.CLAMP);
    return {
      opacity: o * (1 - exit.value),
      transform: [{ scale: s }, { translateX: dragX.value * 0.25 }],
    };
  });

  const [wordRotation, setWordRotation] = useState(90);
  React.useEffect(() => {
    if (reduceMotion) return;
    const id = requestAnimationFrame(() => setWordRotation(0));
    return () => cancelAnimationFrame(id);
  }, [reduceMotion]);

  return (
    <View style={styles.slideRoot}>
      <RecapGiantWordPlane
        word="SHORTY"
        rows={6}
        color={palette.accent}
        alpha={0.14}
        rotation={reduceMotion ? 0 : wordRotation}
        reduceMotion={reduceMotion}
      />

      <View style={styles.centerContent}>
        <Animated.View style={[styles.heyAvatarWrap, { borderColor: palette.accent }, avatarStyle]}>
          {userAvatarUrl ? (
            <Image source={{ uri: userAvatarUrl }} style={styles.heyAvatar} contentFit="cover" />
          ) : (
            <View style={[styles.heyAvatarFallback, { backgroundColor: hexToRgba(palette.accent, 0.25) }]}>
              <Headphones size={40} color="#FFFFFF" />
            </View>
          )}
        </Animated.View>

        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <View style={[styles.eyebrowPill, { backgroundColor: hexToRgba(palette.accent, 0.2), borderColor: hexToRgba(palette.accent, 0.45) }]}>
            <Sparkles size={13} color={palette.accent} />
            <Text style={[styles.eyebrowText, { color: palette.accent }]}>
              {stats.periodLabel.toUpperCase()} RECAP
            </Text>
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.heyTitle}>Hey, {firstName}</Text>
        </RecapLineMotion>

        <RecapLineMotion index={2} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.heySub}>
            Your music left a mark. Ready to rewind your soundtrack?
          </Text>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2. JourneySlide
// ---------------------------------------------------------------------------
function JourneySlide({ stats, palette, enter, exit, dragX, reduceMotion }: RecapSlideProps) {
  const allTimeMins = Math.max(
    stats.totalListeningMinutes,
    Math.round((stats.allTimePlayTimeMs ?? 0) / 60_000)
  );
  const progress = Math.max(0, Math.min(100, stats.monthProgressPct ?? 100));

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <View style={[styles.eyebrowPill, { backgroundColor: hexToRgba('#FFFFFF', 0.1) }]}>
            <Calendar size={13} color={palette.accent} />
            <Text style={styles.eyebrowTextLight}>YOUR JOURNEY</Text>
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.bodyMutedCenter}>
            Listening since{' '}
            <Text style={styles.bodyStrong}>{formatDateLabel(stats.joinedAtMs)}</Text>
          </Text>
        </RecapLineMotion>

        <RecapLineMotion index={2} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <View style={styles.bigMetricBlock}>
            <RecapOdometerText
              text={allTimeMins.toLocaleString()}
              style={[styles.heroNumber, { color: '#FFFFFF' }]}
              reduceMotion={reduceMotion}
            />
            <Text style={[styles.heroUnit, { color: palette.accent }]}>
              all-time minutes
            </Text>
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={3} count={4} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(255,255,255,0.08)" style={styles.journeyBarCard}>
            <View style={styles.journeyBarHeader}>
              <Text style={styles.journeyBarLabel}>{stats.periodLabel} progress</Text>
              <Text style={[styles.journeyBarPct, { color: palette.accent }]}>
                {Math.round(progress)}%
              </Text>
            </View>
            <View style={styles.journeyTrack}>
              <View
                style={[
                  styles.journeyFill,
                  { width: `${progress}%`, backgroundColor: palette.accent },
                ]}
              />
            </View>
          </YumaGlassCard>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3. MinutesCascadeSlide
// ---------------------------------------------------------------------------
function MinutesCascadeSlide({ stats, palette, enter, exit, dragX, reduceMotion }: RecapSlideProps) {
  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={5} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>YOU SPENT</Text>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={5} dragX={dragX} reduceMotion={reduceMotion}>
          <RecapOdometerText
            text={stats.totalListeningMinutes.toLocaleString()}
            style={styles.heroNumberXL}
            reduceMotion={reduceMotion}
          />
        </RecapLineMotion>

        <RecapLineMotion index={2} count={5} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={[styles.heroUnit, { color: palette.accent }]}>
            minutes with your headphones on
          </Text>
        </RecapLineMotion>

        <RecapLineMotion index={3} count={5} dragX={dragX} reduceMotion={reduceMotion} style={styles.statGridRow}>
          <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(255,255,255,0.08)" style={styles.statTile}>
            <TrendingUp size={18} color={palette.accent} />
            <RecapOdometerText
              text={stats.totalPlays.toLocaleString()}
              style={styles.statValue}
              reduceMotion={reduceMotion}
            />
            <Text style={styles.statLabel}>Plays</Text>
          </YumaGlassCard>

          <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(255,255,255,0.08)" style={styles.statTile}>
            <Disc3 size={18} color={palette.textColors[1] ?? '#FFFFFF'} />
            <RecapOdometerText
              text={stats.uniqueTracks.toLocaleString()}
              style={styles.statValue}
              reduceMotion={reduceMotion}
            />
            <Text style={styles.statLabel}>Tracks</Text>
          </YumaGlassCard>

          <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(255,255,255,0.08)" style={styles.statTile}>
            <Headphones size={18} color={palette.textColors[2] ?? '#FFFFFF'} />
            <RecapOdometerText
              text={stats.uniqueArtists.toLocaleString()}
              style={styles.statValue}
              reduceMotion={reduceMotion}
            />
            <Text style={styles.statLabel}>Artists</Text>
          </YumaGlassCard>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 4. FirstSongSlide
// ---------------------------------------------------------------------------
function FirstSongSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onPlayTrack,
}: RecapSlideProps) {
  const first = stats.firstTrack;
  if (!first?.track) return null;

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>WHERE IT BEGAN</Text>
          <Text style={styles.slideHeading}>Your first play</Text>
          <Text style={styles.slideSub}>{formatDateLabel(first.timestamp)}</Text>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaPressable onPress={() => onPlayTrack(first.track)}>
            <RecapSpotlightCard
              title={first.track.title}
              subtitle={first.track.artist}
              artworkUrl={first.track.thumbnailUrl}
              badge="FIRST SONG"
              accentColor={palette.accent}
              footer={
                <View style={styles.playInlineRow}>
                  <Play size={14} color={palette.accent} fill={palette.accent} />
                  <Text style={[styles.playInlineText, { color: palette.accent }]}>
                    Tap to play full track
                  </Text>
                </View>
              }
            />
          </YumaPressable>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 5. WeekdaySlide
// ---------------------------------------------------------------------------
function WeekdaySlide({ stats, palette, enter, exit, dragX, reduceMotion }: RecapSlideProps) {
  const values = useMemo(() => {
    const raw = stats.weekdayMs ?? [0, 0, 0, 0, 0, 0, 0];
    return raw.length === 7 ? raw : [0, 0, 0, 0, 0, 0, 0];
  }, [stats.weekdayMs]);

  const peakIdx = useMemo(() => {
    let best = 0;
    for (let i = 1; i < 7; i += 1) {
      if (values[i] > values[best]) best = i;
    }
    return best;
  }, [values]);

  const maxVal = Math.max(1, ...values);

  return (
    <View style={styles.slideRoot}>
      <RecapGiantWordPlane
        word={WEEKDAYS_FULL[peakIdx].toUpperCase()}
        rows={5}
        color={palette.accent}
        alpha={0.11}
        reduceMotion={reduceMotion}
      />

      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>PEAK DAY</Text>
          <Text style={[styles.slideHeadingXL, { color: '#FFFFFF' }]}>
            {WEEKDAYS_FULL[peakIdx]}s
          </Text>
          <Text style={styles.slideSub}>
            {formatDurationCompact(values[peakIdx])} listened on your favorite day
          </Text>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(0,0,0,0.34)" style={styles.chartCard}>
            <View style={styles.weekdayBars}>
              {values.map((ms, idx) => {
                const ratio = Math.max(0.08, ms / maxVal);
                const isPeak = idx === peakIdx;
                return (
                  <View key={WEEKDAYS_SHORT[idx]} style={styles.weekdayCol}>
                    <View style={styles.weekdayBarTrack}>
                      <View
                        style={[
                          styles.weekdayBarFill,
                          {
                            height: `${Math.round(ratio * 100)}%`,
                            backgroundColor: isPeak ? palette.accent : hexToRgba('#FFFFFF', 0.28),
                          },
                        ]}
                      />
                    </View>
                    <Text
                      style={[
                        styles.weekdayLabel,
                        { color: isPeak ? palette.accent : 'rgba(255,255,255,0.62)' },
                      ]}
                    >
                      {WEEKDAYS_SHORT[idx].slice(0, 1)}
                    </Text>
                  </View>
                );
              })}
            </View>
          </YumaGlassCard>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 6. RhythmSlide
// ---------------------------------------------------------------------------
function RhythmSlide({ stats, palette, enter, exit, dragX, reduceMotion }: RecapSlideProps) {
  const values = useMemo(() => {
    const raw = stats.hourlyMs ?? new Array<number>(24).fill(0);
    return raw.length === 24 ? raw : new Array<number>(24).fill(0);
  }, [stats.hourlyMs]);

  const peakHour = useMemo(() => {
    let best = 0;
    for (let i = 1; i < 24; i += 1) {
      if (values[i] > values[best]) best = i;
    }
    return best;
  }, [values]);

  const maxVal = Math.max(1, ...values);
  const streak = stats.longestStreakDays ?? 0;

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>24-HOUR RHYTHM</Text>
          <Text style={styles.slideHeadingXL}>{formatHourLabel(peakHour)}</Text>
          <Text style={styles.slideSub}>was your loudest hour</Text>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={4} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(0,0,0,0.34)" style={styles.chartCard}>
            <View style={styles.hourlyBars}>
              {values.map((ms, hr) => {
                const ratio = Math.max(0.06, ms / maxVal);
                const isPeak = hr === peakHour;
                return (
                  <View key={hr} style={styles.hourlyCol}>
                    <View
                      style={[
                        styles.hourlyBar,
                        {
                          height: `${Math.round(ratio * 100)}%`,
                          backgroundColor: isPeak ? palette.accent : hexToRgba('#FFFFFF', 0.25 + ratio * 0.35),
                        },
                      ]}
                    />
                  </View>
                );
              })}
            </View>
            <View style={styles.hourlyAxis}>
              <Text style={styles.axisText}>12a</Text>
              <Text style={styles.axisText}>6a</Text>
              <Text style={styles.axisText}>12p</Text>
              <Text style={styles.axisText}>6p</Text>
              <Text style={styles.axisText}>11p</Text>
            </View>
          </YumaGlassCard>
        </RecapLineMotion>

        {streak > 0 ? (
          <RecapLineMotion index={2} count={4} dragX={dragX} reduceMotion={reduceMotion}>
            <View style={[styles.streakPill, { backgroundColor: hexToRgba(palette.accent, 0.2), borderColor: hexToRgba(palette.accent, 0.45) }]}>
              <Flame size={16} color={palette.accent} />
              <Text style={styles.streakText}>
                Longest streak: <Text style={{ color: palette.accent, fontFamily: FontFamily.extrabold }}>{streak} {streak === 1 ? 'day' : 'days'}</Text>
              </Text>
            </View>
          </RecapLineMotion>
        ) : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 7. ArtistsSlide
// ---------------------------------------------------------------------------
function ArtistsSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onOpenArtist,
}: RecapSlideProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const topArtist = stats.topArtists[0];
  const bubbles = stats.topArtists.slice(0, 5);

  if (!topArtist) return null;

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>TOP ARTIST</Text>
          <View style={styles.artistBubbleRow}>
            {bubbles.map((item, idx) => {
              const size = idx === 0 ? 78 : idx < 3 ? 56 : 44;
              return (
                <View
                  key={item.artist.id || item.artist.name}
                  style={[
                    styles.artistBubble,
                    {
                      width: size,
                      height: size,
                      borderRadius: size / 2,
                      borderColor: idx === 0 ? palette.accent : 'rgba(255,255,255,0.28)',
                      transform: [{ translateY: idx % 2 === 0 ? -6 : 8 }],
                    },
                  ]}
                >
                  {item.artist.thumbnailUrl ? (
                    <Image
                      source={{ uri: item.artist.thumbnailUrl }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                    />
                  ) : (
                    <Text style={styles.bubbleInitial}>
                      {item.artist.name.slice(0, 1).toUpperCase()}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={4} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaPressable
            onPress={() => onOpenArtist?.(topArtist.artist)}
            disabled={!onOpenArtist}
          >
            <RecapSpotlightCard
              title={topArtist.artist.name}
              subtitle={`${topArtist.playCount} plays • ${formatDurationCompact(topArtist.playTimeMs)}`}
              artworkUrl={topArtist.artist.thumbnailUrl}
              badge="#1 ARTIST"
              accentColor={palette.accent}
            />
          </YumaPressable>
        </RecapLineMotion>

        {stats.topArtists.length > 1 ? (
          <RecapLineMotion index={2} count={4} dragX={dragX} reduceMotion={reduceMotion}>
            <YumaPressable
              onPress={() => setDrawerOpen(true)}
              style={[styles.secondaryGlassBtn, { borderColor: hexToRgba('#FFFFFF', 0.22) }]}
            >
              <ListMusic size={15} color="#FFFFFF" />
              <Text style={styles.secondaryGlassBtnText}>View Top {Math.min(10, stats.topArtists.length)} Artists</Text>
              <ChevronRight size={15} color="rgba(255,255,255,0.7)" />
            </YumaPressable>
          </RecapLineMotion>
        ) : null}
      </View>

      <Modal visible={drawerOpen} transparent animationType="slide" onRequestClose={() => setDrawerOpen(false)}>
        <View style={styles.drawerBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDrawerOpen(false)} />
          <View style={styles.drawerSheet}>
            <View style={styles.drawerHeader}>
              <Text style={styles.drawerTitle}>Top Artists</Text>
              <YumaPressable onPress={() => setDrawerOpen(false)} style={styles.drawerClose}>
                <X size={18} color="#FFFFFF" />
              </YumaPressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
              {stats.topArtists.slice(0, 10).map((item, idx) => (
                <YumaPressable
                  key={item.artist.id || item.artist.name}
                  onPress={() => {
                    setDrawerOpen(false);
                    onOpenArtist?.(item.artist);
                  }}
                  style={styles.drawerRow}
                >
                  <Text style={[styles.drawerRank, { color: palette.accent }]}>{idx + 1}</Text>
                  {item.artist.thumbnailUrl ? (
                    <Image source={{ uri: item.artist.thumbnailUrl }} style={styles.drawerAvatar} contentFit="cover" />
                  ) : (
                    <View style={[styles.drawerAvatar, { backgroundColor: hexToRgba(palette.accent, 0.22), alignItems: 'center', justifyContent: 'center' }]}>
                      <Text style={styles.bubbleInitial}>{item.artist.name.slice(0, 1).toUpperCase()}</Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={styles.drawerRowTitle}>{item.artist.name}</Text>
                    <Text numberOfLines={1} style={styles.drawerRowSub}>
                      {item.playCount} plays • {formatDurationCompact(item.playTimeMs)}
                    </Text>
                  </View>
                </YumaPressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 8. SongCountdownSlide (#3 and #2)
// ---------------------------------------------------------------------------
function SongCountdownSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onPlayTrack,
}: RecapSlideProps) {
  const rank3 = stats.topTracks[2];
  const rank2 = stats.topTracks[1];

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>ALMOST #1</Text>
          <Text style={styles.slideHeading}>Your runner-ups</Text>
        </RecapLineMotion>

        <View style={{ width: '100%', gap: Spacing.sm }}>
          {rank3 ? (
            <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion}>
              <YumaPressable onPress={() => onPlayTrack(rank3.track)}>
                <YumaGlassCard borderRadius={Radius.segmentOuter} backgroundColor="rgba(0,0,0,0.36)" style={styles.countdownRow}>
                  <Text style={[styles.countdownRank, { color: 'rgba(255,255,255,0.6)' }]}>#3</Text>
                  {rank3.track.thumbnailUrl ? (
                    <Image source={{ uri: rank3.track.thumbnailUrl }} style={styles.countdownArt} contentFit="cover" />
                  ) : (
                    <View style={[styles.countdownArt, styles.artFallback]}>
                      <Disc3 size={20} color="#FFFFFF" />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={1} style={styles.countdownTitle}>{rank3.track.title}</Text>
                    <Text numberOfLines={1} style={styles.countdownSub}>{rank3.track.artist}</Text>
                    <Text style={[styles.countdownMeta, { color: palette.accent }]}>
                      {rank3.playCount} plays • {formatDurationCompact(rank3.playTimeMs)}
                    </Text>
                  </View>
                  <Play size={16} color="#FFFFFF" fill="#FFFFFF" />
                </YumaGlassCard>
              </YumaPressable>
            </RecapLineMotion>
          ) : null}

          {rank2 ? (
            <RecapLineMotion index={2} count={3} dragX={dragX} reduceMotion={reduceMotion}>
              <YumaPressable onPress={() => onPlayTrack(rank2.track)}>
                <RecapSpotlightCard
                  title={rank2.track.title}
                  subtitle={`${rank2.track.artist} • ${rank2.playCount} plays`}
                  artworkUrl={rank2.track.thumbnailUrl}
                  badge="#2 TRACK"
                  accentColor={palette.accent}
                  artworkSize={84}
                />
              </YumaPressable>
            </RecapLineMotion>
          ) : null}
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 9. TopSongSlide (-30° tilted drifting cover grid + #1 spotlight)
// ---------------------------------------------------------------------------
function TopSongSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onPlayTrack,
}: RecapSlideProps) {
  const top = stats.topTracks[0];
  const gridUrls = useMemo(() => {
    const urls = stats.topTracks
      .map((t) => t.track.thumbnailUrl)
      .filter((u): u is string => Boolean(u));
    if (urls.length === 0) return [];
    const filled: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      filled.push(urls[i % urls.length]);
    }
    return filled;
  }, [stats.topTracks]);

  if (!top) return null;

  return (
    <View style={styles.slideRoot}>
      {gridUrls.length > 0 ? (
        <View pointerEvents="none" style={styles.tiltedGridWrap}>
          <View style={styles.tiltedGrid}>
            {gridUrls.map((uri, idx) => (
              <Image
                key={`${uri}_${idx}`}
                source={{ uri }}
                style={styles.tiltedTile}
                contentFit="cover"
              />
            ))}
          </View>
          <LinearGradient
            colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0.82)']}
            style={StyleSheet.absoluteFill}
          />
        </View>
      ) : null}

      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <View style={[styles.eyebrowPill, { backgroundColor: hexToRgba(palette.accent, 0.25), borderColor: hexToRgba(palette.accent, 0.55) }]}>
            <Text style={[styles.eyebrowText, { color: palette.accent }]}>#1 SONG OF {stats.periodLabel.toUpperCase()}</Text>
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaPressable onPress={() => onPlayTrack(top.track)}>
            <RecapSpotlightCard
              title={top.track.title}
              subtitle={top.track.artist}
              artworkUrl={top.track.thumbnailUrl}
              badge={`${top.playCount} PLAYS`}
              accentColor={palette.accent}
              artworkSize={140}
              footer={
                <View style={styles.playInlineRow}>
                  <Play size={14} color={palette.accent} fill={palette.accent} />
                  <Text style={[styles.playInlineText, { color: palette.accent }]}>
                    {formatDurationCompact(top.playTimeMs)} listened • Tap to play
                  </Text>
                </View>
              }
            />
          </YumaPressable>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 10. AlbumsDeckSlide (horizontal swipeable deck pausing timer)
// ---------------------------------------------------------------------------
function AlbumsDeckSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onPlayTrack,
  onPreviewTrack,
  onSelectPalette,
  onSetAutoAdvancePaused,
}: RecapSlideProps) {
  const { width } = useWindowDimensions();
  const albums = stats.topAlbums.slice(0, 5);
  const [activeIdx, setActiveIdx] = useState(0);
  const cardWidth = Math.max(240, Math.min(320, width - 72));
  const lastIdxRef = useRef(0);

  const handleMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const idx = Math.max(
        0,
        Math.min(albums.length - 1, Math.round(e.nativeEvent.contentOffset.x / (cardWidth + 14)))
      );
      if (idx !== lastIdxRef.current) {
        lastIdxRef.current = idx;
        setActiveIdx(idx);
        const album = albums[idx];
        if (album) {
          onSelectPalette(album.thumbnailUrl ?? null);
          if (album.previewTrack) onPreviewTrack(album.previewTrack);
        }
      }
      onSetAutoAdvancePaused(false);
    },
    [albums, cardWidth, onPreviewTrack, onSelectPalette, onSetAutoAdvancePaused]
  );

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={2} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>TOP ALBUMS</Text>
          <Text style={styles.slideHeading}>Albums on rotation</Text>
          <Text style={styles.slideSub}>Swipe to explore & hear a preview</Text>
        </RecapLineMotion>

        <View style={{ width: '100%', height: 290, marginTop: Spacing.md }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={cardWidth + 14}
            decelerationRate="fast"
            contentContainerStyle={{ paddingHorizontal: (width - cardWidth) / 2, gap: 14 }}
            onScrollBeginDrag={() => onSetAutoAdvancePaused(true)}
            onScrollEndDrag={() => onSetAutoAdvancePaused(false)}
            onMomentumScrollEnd={handleMomentumEnd}
          >
            {albums.map((album, idx) => (
              <YumaPressable
                key={album.albumId || `${album.title}_${idx}`}
                onPress={() => {
                  if (album.previewTrack) onPlayTrack(album.previewTrack);
                }}
                style={[styles.albumDeckCard, { width: cardWidth }]}
              >
                {album.thumbnailUrl ? (
                  <Image source={{ uri: album.thumbnailUrl }} style={styles.albumDeckArt} contentFit="cover" />
                ) : (
                  <View style={[styles.albumDeckArt, styles.artFallback]}>
                    <Disc3 size={48} color="rgba(255,255,255,0.6)" />
                  </View>
                )}
                <LinearGradient
                  colors={['transparent', 'rgba(0,0,0,0.88)']}
                  style={styles.albumDeckOverlay}
                >
                  <Text style={[styles.albumRankBadge, { color: palette.accent }]}>
                    #{idx + 1} ALBUM
                  </Text>
                  <Text numberOfLines={1} style={styles.albumDeckTitle}>{album.title}</Text>
                  <Text numberOfLines={1} style={styles.albumDeckSub}>
                    {album.artist} • {formatDurationCompact(album.playTimeMs)}
                  </Text>
                </LinearGradient>
              </YumaPressable>
            ))}
          </ScrollView>
        </View>

        <View style={styles.dotRow}>
          {albums.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  width: i === activeIdx ? 18 : 6,
                  backgroundColor: i === activeIdx ? palette.accent : 'rgba(255,255,255,0.32)',
                },
              ]}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 11. RepeatSlide
// ---------------------------------------------------------------------------
function RepeatSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onPlayTrack,
}: RecapSlideProps) {
  const rep = stats.repeatTrack;
  if (!rep) return null;

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <View style={[styles.eyebrowPill, { backgroundColor: hexToRgba(palette.accent, 0.2), borderColor: hexToRgba(palette.accent, 0.45) }]}>
            <Repeat size={13} color={palette.accent} />
            <Text style={[styles.eyebrowText, { color: palette.accent }]}>ON REPEAT</Text>
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={4} dragX={dragX} reduceMotion={reduceMotion}>
          <RecapOdometerText
            text={`${rep.plays}×`}
            style={styles.heroNumberXL}
            reduceMotion={reduceMotion}
          />
          <Text style={styles.slideSub}>in a single day ({formatDateLabel(rep.dayStartMs)})</Text>
        </RecapLineMotion>

        <RecapLineMotion index={2} count={4} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%' }}>
          <YumaPressable onPress={() => onPlayTrack(rep.track)}>
            <RecapSpotlightCard
              title={rep.track.title}
              subtitle={rep.track.artist}
              artworkUrl={rep.track.thumbnailUrl}
              accentColor={palette.accent}
              artworkSize={88}
            />
          </YumaPressable>
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 12. DiscoveriesSlide
// ---------------------------------------------------------------------------
function DiscoveriesSlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  onPlayTrack,
}: RecapSlideProps) {
  const count = stats.newTracksCount ?? 0;
  const tracks = (stats.newTracks ?? []).slice(0, 4);
  const strip = (stats.newTracks ?? []).slice(0, 6);

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>NEW DISCOVERIES</Text>
          <RecapOdometerText
            text={count.toLocaleString()}
            style={styles.heroNumber}
            reduceMotion={reduceMotion}
          />
          <Text style={styles.slideSub}>fresh tracks added to your rotation</Text>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion}>
          <View style={styles.coverStrip}>
            {strip.map((t, idx) => (
              <View
                key={`${t.id}_${idx}`}
                style={[styles.coverStripItem, { marginLeft: idx === 0 ? 0 : -14 }]}
              >
                {t.thumbnailUrl ? (
                  <Image source={{ uri: t.thumbnailUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
                ) : (
                  <View style={[StyleSheet.absoluteFill, styles.artFallback]}>
                    <Disc3 size={16} color="#FFFFFF" />
                  </View>
                )}
              </View>
            ))}
          </View>
        </RecapLineMotion>

        <RecapLineMotion index={2} count={3} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%', gap: 8 }}>
          {tracks.map((t) => (
            <YumaPressable key={t.id} onPress={() => onPlayTrack(t)}>
              <YumaGlassCard borderRadius={Radius.md} backgroundColor="rgba(0,0,0,0.34)" style={styles.discoveryRow}>
                {t.thumbnailUrl ? (
                  <Image source={{ uri: t.thumbnailUrl }} style={styles.discoveryArt} contentFit="cover" />
                ) : (
                  <View style={[styles.discoveryArt, styles.artFallback]}>
                    <Disc3 size={16} color="#FFFFFF" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={styles.countdownTitle}>{t.title}</Text>
                  <Text numberOfLines={1} style={styles.countdownSub}>{t.artist}</Text>
                </View>
                <Play size={14} color={palette.accent} fill={palette.accent} />
              </YumaGlassCard>
            </YumaPressable>
          ))}
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 13. GenresSlide
// ---------------------------------------------------------------------------
function GenresSlide({ stats, palette, enter, exit, dragX, reduceMotion }: RecapSlideProps) {
  const genres = stats.topGenres.slice(0, 8);

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={2} dragX={dragX} reduceMotion={reduceMotion}>
          <Text style={styles.kicker}>YOUR SOUND</Text>
          <Text style={styles.slideHeading}>Genre aura</Text>
          <Text style={styles.slideSub}>The moods that shaped your listening</Text>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={2} dragX={dragX} reduceMotion={reduceMotion} style={styles.genreWrap}>
          {genres.map((g, i) => {
            const isHero = i === 0;
            const isMid = i < 3;
            return (
              <View
                key={g.genre}
                style={[
                  styles.genrePill,
                  {
                    backgroundColor: isHero
                      ? hexToRgba(palette.accent, 0.34)
                      : hexToRgba('#FFFFFF', isMid ? 0.14 : 0.08),
                    borderColor: isHero
                      ? palette.accent
                      : hexToRgba('#FFFFFF', 0.24),
                    paddingHorizontal: isHero ? 22 : isMid ? 16 : 13,
                    paddingVertical: isHero ? 12 : 9,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.genrePillText,
                    { fontSize: isHero ? 20 : isMid ? 15.5 : 13.5 },
                  ]}
                >
                  {g.genre}
                </Text>
              </View>
            );
          })}
        </RecapLineMotion>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 14. EndSummarySlide
// ---------------------------------------------------------------------------
function EndSummarySlide({
  stats,
  palette,
  enter,
  exit,
  dragX,
  reduceMotion,
  sharing,
  onShareCard,
  onShareText,
  onClose,
}: RecapSlideProps) {
  const shareData = useMemo(() => buildRecapShareData(stats, palette), [palette, stats]);
  const cardRef = useRef<ViewShotRef | null>(null);
  const [capturing, setCapturing] = useState(false);

  const handleSharePng = useCallback(async () => {
    if (capturing || sharing) return;
    setCapturing(true);
    try {
      const result = await shareRecapViewPng(cardRef, shareData);
      if (result === 'failed') {
        onShareCard();
      }
    } finally {
      setCapturing(false);
    }
  }, [capturing, onShareCard, shareData, sharing]);

  return (
    <View style={styles.slideRoot}>
      <View style={styles.centerContent}>
        <RecapLineMotion index={0} count={3} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%', alignItems: 'center' }}>
          <ViewShot
            ref={cardRef}
            options={{ format: 'png', quality: 1, result: 'tmpfile', width: 1080 }}
          >
            <RecapVinylCard data={shareData} interactiveTilt={!reduceMotion} />
          </ViewShot>
        </RecapLineMotion>

        <RecapLineMotion index={1} count={3} dragX={dragX} reduceMotion={reduceMotion} style={{ width: '100%', gap: 10 }}>
          <YumaPressable
            onPress={() => void handleSharePng()}
            disabled={sharing || capturing}
            style={[styles.primaryShareBtn, { backgroundColor: palette.accent }]}
          >
            <Share2 size={18} color="#0D0D10" />
            <Text style={styles.primaryShareBtnText}>
              {sharing || capturing ? 'Generating card…' : 'Share Recap Card'}
            </Text>
          </YumaPressable>

          <View style={styles.summarySecondaryRow}>
            <YumaPressable
              onPress={onShareText}
              style={styles.summarySecondaryBtn}
            >
              <Text style={styles.summarySecondaryText}>Share as text</Text>
            </YumaPressable>
            <YumaPressable
              onPress={onClose}
              style={styles.summarySecondaryBtn}
            >
              <Text style={styles.summarySecondaryText}>Done</Text>
            </YumaPressable>
          </View>
        </RecapLineMotion>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slideRoot: {
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  centerContent: {
    flex: 1,
    paddingHorizontal: Spacing.lg,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Spacing.md,
    paddingTop: 72,
    paddingBottom: 56,
  },
  eyebrowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  eyebrowText: {
    fontFamily: FontFamily.bold,
    fontSize: 11.5,
    letterSpacing: 1.2,
  },
  eyebrowTextLight: {
    fontFamily: FontFamily.bold,
    fontSize: 11.5,
    letterSpacing: 1.2,
    color: '#FFFFFF',
  },
  heyAvatarWrap: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 3,
    overflow: 'hidden',
    marginBottom: Spacing.xs,
  },
  heyAvatar: {
    width: '100%',
    height: '100%',
  },
  heyAvatarFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heyTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 38,
    lineHeight: 44,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.6,
  },
  heySub: {
    fontFamily: FontFamily.medium,
    fontSize: 15,
    lineHeight: 22,
    color: 'rgba(255,255,255,0.78)',
    textAlign: 'center',
    maxWidth: 280,
  },
  kicker: {
    fontFamily: FontFamily.bold,
    fontSize: 12,
    letterSpacing: 1.6,
    color: 'rgba(255,255,255,0.68)',
    textAlign: 'center',
  },
  slideHeading: {
    fontFamily: FontFamily.extrabold,
    fontSize: 30,
    lineHeight: 36,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  slideHeadingXL: {
    fontFamily: FontFamily.extrabold,
    fontSize: 44,
    lineHeight: 50,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.8,
  },
  slideSub: {
    fontFamily: FontFamily.medium,
    fontSize: 14,
    color: 'rgba(255,255,255,0.72)',
    textAlign: 'center',
    marginTop: 2,
  },
  bodyMutedCenter: {
    fontFamily: FontFamily.medium,
    fontSize: 15,
    color: 'rgba(255,255,255,0.72)',
    textAlign: 'center',
  },
  bodyStrong: {
    fontFamily: FontFamily.bold,
    color: '#FFFFFF',
  },
  bigMetricBlock: {
    alignItems: 'center',
    marginVertical: Spacing.xs,
  },
  heroNumber: {
    fontFamily: FontFamily.extrabold,
    fontSize: 60,
    lineHeight: 68,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  heroNumberXL: {
    fontFamily: FontFamily.extrabold,
    fontSize: 72,
    lineHeight: 80,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  heroUnit: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
    textAlign: 'center',
  },
  journeyBarCard: {
    width: '100%',
    padding: Spacing.md,
    gap: 10,
  },
  journeyBarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  journeyBarLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
    color: 'rgba(255,255,255,0.82)',
  },
  journeyBarPct: {
    fontFamily: FontFamily.extrabold,
    fontSize: 14,
  },
  journeyTrack: {
    height: 8,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  journeyFill: {
    height: '100%',
    borderRadius: Radius.pill,
  },
  statGridRow: {
    flexDirection: 'row',
    width: '100%',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  statTile: {
    flex: 1,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.xs,
    alignItems: 'center',
    gap: 6,
  },
  statValue: {
    fontFamily: FontFamily.extrabold,
    fontSize: 22,
    color: '#FFFFFF',
  },
  statLabel: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    color: 'rgba(255,255,255,0.68)',
  },
  playInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  playInlineText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
  },
  chartCard: {
    width: '100%',
    padding: Spacing.md,
  },
  weekdayBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 150,
    gap: 8,
  },
  weekdayCol: {
    flex: 1,
    alignItems: 'center',
    gap: 8,
    height: '100%',
  },
  weekdayBarTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 8,
    overflow: 'hidden',
  },
  weekdayBarFill: {
    width: '100%',
    borderRadius: 8,
  },
  weekdayLabel: {
    fontFamily: FontFamily.bold,
    fontSize: 12,
  },
  hourlyBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 128,
    gap: 3,
  },
  hourlyCol: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
  },
  hourlyBar: {
    width: '100%',
    borderRadius: 3,
  },
  hourlyAxis: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  axisText: {
    fontFamily: FontFamily.medium,
    fontSize: 10.5,
    color: 'rgba(255,255,255,0.5)',
  },
  streakPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  streakText: {
    fontFamily: FontFamily.medium,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  artistBubbleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginVertical: Spacing.xs,
  },
  artistBubble: {
    borderWidth: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleInitial: {
    fontFamily: FontFamily.extrabold,
    fontSize: 18,
    color: '#FFFFFF',
  },
  secondaryGlassBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 0.75,
  },
  secondaryGlassBtnText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
    color: '#FFFFFF',
  },
  drawerBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  drawerSheet: {
    maxHeight: '72%',
    backgroundColor: '#121216',
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  drawerTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 20,
    color: '#FFFFFF',
  },
  drawerClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
  },
  drawerRank: {
    fontFamily: FontFamily.extrabold,
    fontSize: 16,
    width: 24,
    textAlign: 'center',
  },
  drawerAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  drawerRowTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  drawerRowSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.62)',
  },
  countdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.sm + 4,
    gap: Spacing.sm + 2,
  },
  countdownRank: {
    fontFamily: FontFamily.extrabold,
    fontSize: 20,
    width: 32,
  },
  countdownArt: {
    width: 56,
    height: 56,
    borderRadius: Radius.sm,
  },
  artFallback: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  countdownSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.68)',
  },
  countdownMeta: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  tiltedGridWrap: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  tiltedGrid: {
    position: 'absolute',
    width: '155%',
    left: '-27%',
    top: '-10%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    transform: [{ rotate: '-30deg' }],
    opacity: 0.45,
  },
  tiltedTile: {
    width: 118,
    height: 118,
    borderRadius: 14,
  },
  albumDeckCard: {
    height: 280,
    borderRadius: Radius.sheetList,
    overflow: 'hidden',
    backgroundColor: '#17171C',
  },
  albumDeckArt: {
    width: '100%',
    height: '100%',
  },
  albumDeckOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: Spacing.md,
    paddingTop: 48,
    paddingBottom: Spacing.md,
    gap: 2,
  },
  albumRankBadge: {
    fontFamily: FontFamily.bold,
    fontSize: 11,
    letterSpacing: 1.2,
  },
  albumDeckTitle: {
    fontFamily: FontFamily.extrabold,
    fontSize: 20,
    color: '#FFFFFF',
  },
  albumDeckSub: {
    fontFamily: FontFamily.medium,
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    height: 6,
    borderRadius: 3,
  },
  coverStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: Spacing.xs,
  },
  coverStripItem: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#0D0D12',
    overflow: 'hidden',
  },
  discoveryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    gap: 12,
  },
  discoveryArt: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  genreWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    maxWidth: 340,
  },
  genrePill: {
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  genrePillText: {
    fontFamily: FontFamily.bold,
    color: '#FFFFFF',
  },
  primaryShareBtn: {
    width: '100%',
    height: 52,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryShareBtnText: {
    fontFamily: FontFamily.extrabold,
    fontSize: 15,
    color: '#0D0D10',
  },
  summarySecondaryRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  summarySecondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summarySecondaryText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
});
