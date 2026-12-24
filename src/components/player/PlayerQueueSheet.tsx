import { Image } from 'expo-image';
import {
  ChevronDown,
  Equal,
  Infinity as InfinityIcon,
  Music2,
  Trash2,
} from 'lucide-react-native';
import React, { useCallback, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  StyleSheet,
  Text,
  View,
  type GestureResponderHandlers,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { YumaArcLoader, YumaPressable } from '@/components/yds';
import { useAudio } from '@/contexts/AudioContext';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { Track } from '@/types/music';

import { formatTime } from './utils';

const ROW_HEIGHT = 64;

export interface PlayerQueueSheetProps {
  onClose?: () => void;
  /** PanHandlers attached to the queue header so dragging down closes smoothly like YumaPlayer. */
  headerPanHandlers?: GestureResponderHandlers;
}

/**
 * Exact YumaPlayer Up Next Queue (reference video 02:44–02:53):
 * - Single clean header bar: `v` | title + `N songs • Xh Ym Zs` | `∞` Automix pill | clear button
 * - Borderless transparent rows directly over the blurred album-art backdrop
 * - Soft rounded highlight pill on the active track with equalizer bars
 * - Right-side `=` reorder handle (tap moves up/down cleanly)
 */
export function PlayerQueueSheet({ onClose, headerPanHandlers }: PlayerQueueSheetProps) {
  const { palette, haptics } = useTheme();
  const {
    currentTrack,
    queue,
    currentIndex,
    isPlaying,
    queueTitle,
    autoLoadMore,
    infiniteQueueLoading,
    playQueueList,
    moveQueueItem,
    clearQueue,
    startRadio,
  } = useAudio();

  const [confirmClear, setConfirmClear] = useState(false);
  const scrollOffsetRef = useRef(0);

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
  }, []);

  const handleJump = useCallback(
    (index: number) => {
      haptics.click();
      playQueueList(queue, index, queueTitle ?? undefined);
    },
    [haptics, playQueueList, queue, queueTitle]
  );

  const handleReorderTap = useCallback(
    (index: number) => {
      haptics.segmentTick();
      if (index >= queue.length - 1 && index > 0) {
        moveQueueItem(index, index - 1);
      } else if (index < queue.length - 1) {
        moveQueueItem(index, index + 1);
      }
    },
    [haptics, moveQueueItem, queue.length]
  );

  const handleStartRadio = useCallback(() => {
    if (!currentTrack) return;
    haptics.confirm();
    startRadio(currentTrack);
  }, [currentTrack, haptics, startRadio]);

  const handleClearPress = useCallback(() => {
    if (!confirmClear) {
      haptics.light();
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    haptics.medium();
    setConfirmClear(false);
    clearQueue();
    onClose?.();
  }, [clearQueue, confirmClear, haptics, onClose]);

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<Track>) => {
      const isCurrent = index === currentIndex;

      return (
        <View
          style={[
            styles.row,
            isCurrent
              ? {
                  backgroundColor: 'rgba(255,255,255,0.14)',
                  borderRadius: 16,
                }
              : null,
          ]}
        >
          <YumaPressable
            haptic={false}
            onPress={() => handleJump(index)}
            pressedScale={0.98}
            style={styles.rowMain}
            accessibilityRole="button"
            accessibilityLabel={`${item.title} by ${item.artist}`}
          >
            <View style={styles.artWrap}>
              {item.thumbnailUrl ? (
                <Image
                  source={{ uri: item.thumbnailUrl }}
                  recyclingKey={item.id}
                  cachePolicy="memory-disk"
                  style={styles.art}
                  contentFit="cover"
                  transition={120}
                />
              ) : (
                <View
                  style={[
                    styles.artFallback,
                    { backgroundColor: 'rgba(255,255,255,0.08)' },
                  ]}
                >
                  <Music2 size={18} color="rgba(255,255,255,0.5)" />
                </View>
              )}
              {isCurrent ? (
                <View style={styles.playingBadge}>
                  <View style={[styles.eqBar, { height: isPlaying ? 12 : 5 }]} />
                  <View style={[styles.eqBar, { height: isPlaying ? 17 : 8 }]} />
                  <View style={[styles.eqBar, { height: isPlaying ? 10 : 5 }]} />
                </View>
              ) : null}
            </View>

            <View style={styles.textCol}>
              <View style={styles.titleLine}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.title,
                    {
                      color: isCurrent ? '#FFFFFF' : 'rgba(255,255,255,0.92)',
                      fontFamily: isCurrent ? FontFamily.bold : FontFamily.semibold,
                    },
                  ]}
                >
                  {item.title}
                </Text>
                {item.userQueued ? (
                  <View style={[styles.nextChip, { backgroundColor: hexToRgba(palette.primary, 0.28) }]}>
                    <Text style={[styles.nextChipText, { color: '#FFFFFF' }]}>NEXT</Text>
                  </View>
                ) : null}
              </View>

              <Text numberOfLines={1} style={styles.artist}>
                {item.artist}
                {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
              </Text>
            </View>
          </YumaPressable>

          <YumaPressable
            onPress={() => handleReorderTap(index)}
            style={styles.handleBtn}
            hitSlop={6}
            accessibilityLabel="Reorder track"
          >
            <Equal size={18} color="rgba(255,255,255,0.48)" />
          </YumaPressable>
        </View>
      );
    },
    [currentIndex, handleJump, handleReorderTap, isPlaying, palette.primary]
  );

  const totalDurationSec = queue.reduce(
    (sum, t) => sum + (Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : 0),
    0
  );
  const totalHours = Math.floor(totalDurationSec / 3600);
  const totalMins = Math.floor((totalDurationSec % 3600) / 60);
  const totalSecs = Math.floor(totalDurationSec % 60);
  const totalDurationLabel =
    totalHours > 0
      ? `${totalHours}h ${totalMins}m ${totalSecs}s`
      : `${totalMins}m ${totalSecs}s`;

  return (
    <View style={styles.container}>
      {/* Single sleek YumaPlayer 02:46 header bar — draggable downward to return to Player */}
      <View style={styles.header} {...(headerPanHandlers ?? {})}>
        <YumaPressable
          onPress={onClose}
          style={styles.headerIconBtn}
          accessibilityLabel="Close queue"
          hitSlop={8}
        >
          <ChevronDown size={25} color="#FFFFFF" />
        </YumaPressable>

        <YumaPressable
          haptic={false}
          onPress={onClose}
          style={styles.headerText}
          accessibilityRole="button"
        >
          <Text numberOfLines={1} style={styles.heading}>
            {queueTitle || 'Up Next'}
          </Text>
          <Text numberOfLines={1} style={styles.subText}>
            {queue.length} {queue.length === 1 ? 'song' : 'songs'}
            {totalDurationSec > 0 ? ` • ${totalDurationLabel}` : ''}
          </Text>
        </YumaPressable>

        <YumaPressable
          onPress={handleStartRadio}
          disabled={!currentTrack}
          style={[
            styles.automixPill,
            {
              backgroundColor: autoLoadMore
                ? 'rgba(255,255,255,0.16)'
                : 'rgba(255,255,255,0.08)',
            },
          ]}
          accessibilityLabel="Start or refresh radio automix"
        >
          {infiniteQueueLoading ? (
            <YumaArcLoader size="xs" color="#FFFFFF" />
          ) : (
            <InfinityIcon size={16} color="#FFFFFF" />
          )}
        </YumaPressable>

        <YumaPressable
          onPress={handleClearPress}
          disabled={queue.length === 0}
          style={[
            styles.headerIconBtn,
            confirmClear ? { backgroundColor: hexToRgba(palette.error, 0.28) } : null,
          ]}
          accessibilityLabel={confirmClear ? 'Confirm clear queue' : 'Clear queue'}
        >
          <Trash2
            size={18}
            color={confirmClear ? palette.error : 'rgba(255,255,255,0.82)'}
          />
        </YumaPressable>
      </View>

      {queue.length === 0 ? (
        <View style={styles.empty}>
          <Music2 size={36} color="rgba(255,255,255,0.5)" />
          <Text style={styles.emptyTitle}>Your queue is empty</Text>
          <Text style={styles.emptySub}>
            Play a song to start radio mix recommendations.
          </Text>
        </View>
      ) : (
        <FlatList
          data={queue}
          keyExtractor={(item, idx) => `${item.id}_${idx}`}
          renderItem={renderItem}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContent}
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          initialScrollIndex={
            currentIndex > 0 && currentIndex < queue.length ? Math.max(0, currentIndex - 1) : 0
          }
          getItemLayout={(_data, index) => ({
            length: ROW_HEIGHT,
            offset: ROW_HEIGHT * index,
            index,
          })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: 10,
    gap: 8,
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  heading: {
    fontFamily: FontFamily.bold,
    fontSize: 16.5,
    lineHeight: 20,
    color: '#FFFFFF',
  },
  subText: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    lineHeight: 15,
    color: 'rgba(255,255,255,0.68)',
    fontVariant: ['tabular-nums'],
  },
  automixPill: {
    width: 38,
    height: 32,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: Spacing.sm + 4,
    paddingTop: 4,
    paddingBottom: Spacing.xxl + 24,
  },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 10,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  artWrap: {
    width: 48,
    height: 48,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
    position: 'relative',
  },
  art: {
    width: '100%',
    height: '100%',
  },
  artFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playingBadge: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.48)',
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 3,
    paddingBottom: 15,
  },
  eqBar: {
    width: 3,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 14.5,
    lineHeight: 19,
    flexShrink: 1,
  },
  artist: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 16,
    color: 'rgba(255,255,255,0.68)',
    fontVariant: ['tabular-nums'],
  },
  nextChip: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: Radius.pill,
  },
  nextChipText: {
    fontFamily: FontFamily.bold,
    fontSize: 9,
    letterSpacing: 0.4,
  },
  handleBtn: {
    width: 36,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingBottom: Spacing.xxl,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    color: '#FFFFFF',
  },
  emptySub: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    color: 'rgba(255,255,255,0.65)',
    textAlign: 'center',
    maxWidth: 240,
  },
});
