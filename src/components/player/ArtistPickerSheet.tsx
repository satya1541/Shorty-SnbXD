import { Image } from 'expo-image';
import { ChevronRight, UserRound } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { YumaArcLoader, YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { InnerTube, JioSaavn } from '@/services/api';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Motion, Radius, Spacing } from '@/theme/tokens';
import type { ArtistRef, MusicSource, Track } from '@/types/music';

interface ArtistPickerSheetProps {
  visible: boolean;
  track: Track | null;
  onClose: () => void;
  onSelectArtist: (artist: ArtistRef) => void;
}

// In-memory cache so repeat opens are instant with zero network requests.
const resolvedArtistCache = new Map<string, ArtistRef>();

function normalizeArtistKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function splitArtistNames(raw: string): string[] {
  return raw
    .split(/\s*(?:,|&|\bx\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !/^unknown artist$/i.test(part));
}

export function isNavigableArtistId(id?: string | null): boolean {
  return Boolean(id && id.trim().length > 0 && !id.startsWith('name:'));
}

export function parseTrackArtists(track: Track | null | undefined): ArtistRef[] {
  if (!track) return [];
  const rawList = Array.isArray(track.artists) ? track.artists : [];
  const seen = new Set<string>();
  const out: ArtistRef[] = [];

  const pushUnique = (ref: ArtistRef) => {
    const key = normalizeArtistKey(ref.name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const cached = resolvedArtistCache.get(key);
    if (cached) {
      out.push({
        id: isNavigableArtistId(ref.id) ? ref.id : cached.id,
        name: ref.name.trim(),
        source: ref.source ?? cached.source,
        thumbnailUrl: ref.thumbnailUrl ?? cached.thumbnailUrl ?? null,
      });
    } else {
      out.push({
        id: ref.id ?? '',
        name: ref.name.trim(),
        source: ref.source ?? track.source,
        thumbnailUrl: ref.thumbnailUrl ?? null,
      });
    }
  };

  for (const item of rawList) {
    const name = (item?.name ?? '').trim();
    if (!name) continue;
    const parts = splitArtistNames(name);
    if (parts.length > 1) {
      parts.forEach((p, idx) => {
        pushUnique({
          id: idx === 0 ? item.id : '',
          name: p,
          source: item.source ?? track.source,
          thumbnailUrl: idx === 0 ? item.thumbnailUrl ?? null : null,
        });
      });
    } else {
      pushUnique(item);
    }
  }

  // If `track.artist` display string lists more names than `track.artists`, append them.
  const displayParts = splitArtistNames(track.artist ?? '');
  for (const p of displayParts) {
    pushUnique({
      id: '',
      name: p,
      source: track.source,
      thumbnailUrl: null,
    });
  }

  return out;
}

async function resolveArtistInfo(
  artist: ArtistRef,
  fallbackSource: MusicSource
): Promise<ArtistRef> {
  const key = normalizeArtistKey(artist.name);
  const cached = resolvedArtistCache.get(key);
  if (cached && isNavigableArtistId(cached.id) && cached.thumbnailUrl) {
    return {
      ...artist,
      id: isNavigableArtistId(artist.id) ? artist.id : cached.id,
      source: artist.source ?? cached.source,
      thumbnailUrl: artist.thumbnailUrl ?? cached.thumbnailUrl,
    };
  }

  let found: ArtistRef | null = null;
  let foundIsExact = false;

  if (fallbackSource === 'jiosaavn') {
    const saavnHits = await JioSaavn.searchArtists(artist.name, 3).catch(() => []);
    const exact = saavnHits.find((a) => normalizeArtistKey(a.name) === key) ?? null;
    const match = exact ?? saavnHits[0] ?? null;
    if (match) {
      foundIsExact = Boolean(exact);
      found = {
        id: match.id,
        name: artist.name,
        source: 'jiosaavn',
        thumbnailUrl: match.thumbnailUrl ?? null,
      };
    }
  }

  if (!found) {
    const ytRes = await InnerTube.search(artist.name, 'artists').catch(() => null);
    const ytHits = ytRes?.artists ?? [];
    const exact = ytHits.find((a) => normalizeArtistKey(a.name) === key) ?? null;
    const match = exact ?? ytHits[0] ?? null;
    if (match) {
      foundIsExact = Boolean(exact);
      found = {
        id: match.id,
        name: artist.name,
        source: 'youtube',
        thumbnailUrl: match.thumbnailUrl ?? null,
      };
    }
  }

  if (!found && fallbackSource !== 'jiosaavn') {
    const saavnHits = await JioSaavn.searchArtists(artist.name, 3).catch(() => []);
    const exact = saavnHits.find((a) => normalizeArtistKey(a.name) === key) ?? null;
    const match = exact ?? saavnHits[0] ?? null;
    if (match) {
      foundIsExact = Boolean(exact);
      found = {
        id: match.id,
        name: artist.name,
        source: 'jiosaavn',
        thumbnailUrl: match.thumbnailUrl ?? null,
      };
    }
  }

  // Prefer the exact-match artist-search browseId when available because song credit
  // browseIds on YouTube Music can occasionally point to empty/Topic channels.
  const useFoundId = Boolean(found && isNavigableArtistId(found.id) && (foundIsExact || !isNavigableArtistId(artist.id)));
  const merged: ArtistRef = {
    id: useFoundId ? found!.id : artist.id,
    name: artist.name,
    source: useFoundId
      ? found!.source ?? fallbackSource
      : artist.source ?? found?.source ?? fallbackSource,
    thumbnailUrl: found?.thumbnailUrl ?? artist.thumbnailUrl ?? null,
  };

  if (isNavigableArtistId(merged.id)) {
    resolvedArtistCache.set(key, merged);
  }
  return merged;
}

export function ArtistPickerSheet({
  visible,
  track,
  onClose,
  onSelectArtist,
}: ArtistPickerSheetProps) {
  const insets = useSafeAreaInsets();
  const { palette, appearance, haptics } = useTheme();
  const [resolvedMap, setResolvedMap] = useState<Record<string, ArtistRef>>({});
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const openSeqRef = useRef(0);

  const scrimOpacity = useSharedValue(0);
  const translateY = useSharedValue(280);

  const baseArtists = useMemo(() => parseTrackArtists(track), [track]);
  const artists = useMemo(
    () =>
      baseArtists.map((a) => {
        const key = normalizeArtistKey(a.name);
        const resolved = resolvedMap[key];
        if (!resolved) return a;
        return {
          ...a,
          id: isNavigableArtistId(a.id) ? a.id : resolved.id,
          source: isNavigableArtistId(a.id) ? a.source : resolved.source,
          thumbnailUrl: a.thumbnailUrl ?? resolved.thumbnailUrl ?? null,
        };
      }),
    [baseArtists, resolvedMap]
  );

  useEffect(() => {
    if (!visible || !track) {
      scrimOpacity.value = withTiming(0, { duration: 160 });
      translateY.value = withTiming(280, { duration: 180, easing: Easing.in(Easing.cubic) });
      return;
    }

    const seq = ++openSeqRef.current;

    if (appearance.reduceMotion) {
      scrimOpacity.value = 1;
      translateY.value = 0;
    } else {
      scrimOpacity.value = withTiming(1, { duration: 180 });
      translateY.value = withSpring(0, Motion.sheetSpring);
    }

    // Lazily enrich only artists missing a real ID or avatar while the sheet is open.
    const needsLookup = baseArtists.filter(
      (a) => !isNavigableArtistId(a.id) || !a.thumbnailUrl
    );
    if (needsLookup.length === 0) return;

    let cancelled = false;
    void Promise.all(
      needsLookup.map(async (item) => {
        const resolved = await resolveArtistInfo(item, track.source);
        if (cancelled || seq !== openSeqRef.current) return;
        const itemKey = normalizeArtistKey(item.name);
        setResolvedMap((prev) => ({ ...prev, [itemKey]: resolved }));
      })
    );

    return () => {
      cancelled = true;
    };
  }, [appearance.reduceMotion, baseArtists, scrimOpacity, track, translateY, visible]);

  const scrimAnimStyle = useAnimatedStyle(() => ({
    opacity: scrimOpacity.value,
  }));

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const handlePick = useCallback(
    async (artist: ArtistRef) => {
      if (!track || resolvingKey) return;
      haptics.click();
      if (isNavigableArtistId(artist.id)) {
        onClose();
        onSelectArtist(artist);
        return;
      }
      const key = normalizeArtistKey(artist.name);
      setResolvingKey(key);
      try {
        const resolved = await resolveArtistInfo(artist, track.source);
        if (isNavigableArtistId(resolved.id)) {
          onClose();
          onSelectArtist(resolved);
        }
      } finally {
        setResolvingKey(null);
      }
    },
    [haptics, onClose, onSelectArtist, resolvingKey, track]
  );

  if (!visible || !track) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: palette.scrim },
            scrimAnimStyle,
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surfaceContainer,
              borderColor: palette.glassBorder,
              paddingBottom: Math.max(insets.bottom, Spacing.md) + 6,
            },
            sheetAnimStyle,
          ]}
        >
          <View
            style={[
              styles.handle,
              { backgroundColor: hexToRgba(palette.onSurface, 0.28) },
            ]}
          />
          <Text style={[styles.heading, { color: palette.onSurface }]}>Artists</Text>

          <ScrollView
            showsVerticalScrollIndicator={false}
            style={styles.list}
            contentContainerStyle={styles.listContent}
          >
            {artists.map((artist) => {
              const key = normalizeArtistKey(artist.name);
              const isBusy = resolvingKey === key;
              return (
                <YumaPressable
                  key={key}
                  onPress={() => void handlePick(artist)}
                  style={[
                    styles.row,
                    { backgroundColor: hexToRgba(palette.onSurface, 0.06) },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open artist ${artist.name}`}
                >
                  {artist.thumbnailUrl ? (
                    <Image
                      source={{ uri: artist.thumbnailUrl }}
                      cachePolicy="memory-disk"
                      style={styles.avatar}
                      contentFit="cover"
                    />
                  ) : (
                    <View
                      style={[
                        styles.avatarFallback,
                        { backgroundColor: palette.surfaceContainerHigh },
                      ]}
                    >
                      <UserRound size={20} color={palette.onSurfaceVariant} />
                    </View>
                  )}

                  <Text
                    numberOfLines={1}
                    style={[styles.name, { color: palette.onSurface }]}
                  >
                    {artist.name}
                  </Text>

                  {isBusy ? (
                    <YumaArcLoader size="sm" color={palette.primary} />
                  ) : (
                    <ChevronRight
                      size={18}
                      color={hexToRgba(palette.onSurface, 0.55)}
                    />
                  )}
                </YumaPressable>
              );
            })}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '55%',
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    borderCurve: 'continuous',
    borderTopWidth: 0.75,
    borderLeftWidth: 0.5,
    borderRightWidth: 0.5,
    paddingTop: 10,
    paddingHorizontal: Spacing.md,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: Radius.pill,
    alignSelf: 'center',
    marginBottom: Spacing.sm + 4,
  },
  heading: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
    marginBottom: Spacing.sm + 4,
    paddingHorizontal: 2,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: 8,
    paddingBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  avatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    flex: 1,
    fontFamily: FontFamily.semibold,
    fontSize: 15,
  },
});
