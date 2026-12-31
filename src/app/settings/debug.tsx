import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import {
  ArrowLeft,
  Bug,
  Check,
  Copy,
  Download,
  Trash2,
} from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AnimatedHomeBackground,
  YumaGlassCard,
  YumaGooSwitch,
  YumaPressable,
} from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { useTabletLayout } from '@/hooks/useTabletLayout';
import {
  buildPlaybackDebugJsonExport,
  clearPlaybackDebugLogs,
  formatDebugTime,
  formatPlaybackDebugReport,
  getPlaybackDebugLogs,
  hydratePlaybackDebugEnabled,
  isPlaybackDebugEnabled,
  setPlaybackDebugEnabled,
  subscribePlaybackDebugEnabled,
  subscribePlaybackDebugLogs,
  type DebugLogEntry,
  type DebugLogTag,
} from '@/services/diagnostics/playbackDebugLog';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

type FilterMode = 'all' | 'errors' | 'timing' | 'resolve' | 'player' | 'app';

const FILTERS: Array<{ key: FilterMode; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'errors', label: 'Errors' },
  { key: 'timing', label: 'TTFS' },
  { key: 'resolve', label: 'Resolve' },
  { key: 'player', label: 'Player' },
  { key: 'app', label: 'Search/Like' },
];

function tagColor(tag: DebugLogTag, primary: string): string {
  switch (tag) {
    case 'ERROR':
      return '#F87171';
    case 'FALLBACK':
      return '#FBBF24';
    case 'TTFS':
      return '#A78BFA';
    case 'RESOLVE':
    case 'INNERTUBE':
    case 'SAAVN':
    case 'FLAC':
      return primary;
    case 'PLAYER':
    case 'SLOT':
    case 'PRELOAD':
    case 'LOCKSCREEN':
      return '#34D399';
    case 'SKIP':
    case 'EOF':
    case 'QUEUE':
      return '#60A5FA';
    case 'SEARCH':
    case 'LIKE':
    case 'NETWORK':
      return '#FB923C';
    case 'RECAP':
      return '#F472B6';
  }
}

export default function PlaybackDebugScreen() {
  const { palette, appearance, haptics } = useTheme();
  const { isTablet, isLargeTablet } = useTabletLayout();
  const tabletColumnStyle = isTablet
    ? { maxWidth: isLargeTablet ? 760 : 680, width: '100%' as const, alignSelf: 'center' as const }
    : null;
  const [enabled, setEnabled] = useState<boolean>(() => isPlaybackDebugEnabled());
  const [logs, setLogs] = useState<DebugLogEntry[]>(() => getPlaybackDebugLogs());
  const [filter, setFilter] = useState<FilterMode>('all');
  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    void hydratePlaybackDebugEnabled().then(setEnabled);
    setLogs(getPlaybackDebugLogs());
    const unsubLogs = subscribePlaybackDebugLogs(() => {
      setLogs(getPlaybackDebugLogs());
    });
    const unsubEnabled = subscribePlaybackDebugEnabled((next) => {
      setEnabled(next);
    });
    return () => {
      unsubLogs();
      unsubEnabled();
    };
  }, []);

  const filtered = useMemo(() => {
    if (filter === 'all') return logs;
    if (filter === 'errors') {
      return logs.filter((e) => e.tag === 'ERROR' || e.tag === 'FALLBACK');
    }
    if (filter === 'timing') {
      return logs.filter((e) => e.tag === 'TTFS');
    }
    if (filter === 'resolve') {
      return logs.filter(
        (e) =>
          e.tag === 'RESOLVE' ||
          e.tag === 'INNERTUBE' ||
          e.tag === 'SAAVN' ||
          e.tag === 'FLAC'
      );
    }
    if (filter === 'player') {
      return logs.filter(
        (e) =>
          e.tag === 'PLAYER' ||
          e.tag === 'SLOT' ||
          e.tag === 'PRELOAD' ||
          e.tag === 'SKIP' ||
          e.tag === 'EOF' ||
          e.tag === 'QUEUE' ||
          e.tag === 'LOCKSCREEN'
      );
    }
    return logs.filter(
      (e) => e.tag === 'SEARCH' || e.tag === 'LIKE' || e.tag === 'NETWORK'
    );
  }, [filter, logs]);

  const handleToggle = (next: boolean) => {
    haptics.confirm();
    setEnabled(next);
    void setPlaybackDebugEnabled(next);
  };

  const handleCopy = async () => {
    haptics.confirm();
    const report = formatPlaybackDebugReport();
    await Clipboard.setStringAsync(report).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleExportJson = async () => {
    haptics.confirm();
    setExportStatus('Exporting…');
    try {
      const json = buildPlaybackDebugJsonExport();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `shorty-debug-${stamp}.json`;

      if (Platform.OS === 'web') {
        if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fileName;
          a.click();
          URL.revokeObjectURL(url);
          setExportStatus(`Saved ${fileName}`);
        } else {
          await Clipboard.setStringAsync(json);
          setExportStatus('Copied JSON to clipboard');
        }
        setTimeout(() => setExportStatus(null), 3000);
        return;
      }

      const file = new File(Paths.cache, fileName);
      file.create({ overwrite: true });
      file.write(json);

      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/json',
          dialogTitle: 'Save or share Shorty debug log',
          UTI: 'public.json',
        });
        setExportStatus(`Exported ${fileName}`);
      } else {
        await Clipboard.setStringAsync(json);
        setExportStatus(`Copied JSON (${fileName})`);
      }
    } catch {
      setExportStatus('Export failed');
    }
    setTimeout(() => setExportStatus(null), 3500);
  };

  const handleClear = () => {
    haptics.click();
    clearPlaybackDebugLogs();
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AnimatedHomeBackground variant={appearance.homeBackground} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={[styles.topBar, tabletColumnStyle]}>
          <YumaPressable
            onPress={() => {
              haptics.click();
              if (router.canGoBack()) router.back();
              else router.replace('/settings');
            }}
            style={[
              styles.iconBtn,
              {
                backgroundColor: palette.glassBackground,
                borderColor: palette.glassBorder,
              },
            ]}
            accessibilityLabel="Back"
          >
            <ArrowLeft size={20} color={palette.onSurface} />
          </YumaPressable>
          <View style={styles.titleWrap}>
            <Text style={[styles.title, { color: palette.onSurface }]}>
              Debug Logs
            </Text>
            <Text style={[styles.subtitle, { color: palette.onSurfaceVariant }]}>
              {enabled ? `Recording · ${logs.length} events` : 'Off (zero overhead)'}
            </Text>
          </View>
          <YumaPressable
            onPress={handleClear}
            style={[
              styles.iconBtn,
              {
                backgroundColor: palette.glassBackground,
                borderColor: palette.glassBorder,
              },
            ]}
            accessibilityLabel="Clear logs"
          >
            <Trash2 size={17} color={palette.onSurfaceVariant} />
          </YumaPressable>
        </View>

        <View style={[styles.controlsWrap, tabletColumnStyle]}>
          {/* Master Toggle (default: OFF) */}
          <YumaGlassCard borderRadius={20} style={styles.toggleCard}>
            <View
              style={[
                styles.toggleIcon,
                {
                  backgroundColor: enabled
                    ? hexToRgba('#34D399', 0.16)
                    : hexToRgba(palette.onSurface, 0.08),
                },
              ]}
            >
              <Bug
                size={18}
                color={enabled ? '#34D399' : palette.onSurfaceVariant}
              />
            </View>
            <View style={styles.toggleText}>
              <Text style={[styles.toggleTitle, { color: palette.onSurface }]}>
                Enable Debugging
              </Text>
              <Text
                style={[styles.toggleSub, { color: palette.onSurfaceVariant }]}
              >
                Off by default. Captures playback, TTFS, ExoPlayer, search & likes.
              </Text>
            </View>
            <YumaGooSwitch
              checked={enabled}
              onCheckedChange={handleToggle}
              accessibilityLabel="Enable debugging"
            />
          </YumaGlassCard>

          {/* Export JSON & Copy Actions */}
          <View style={styles.actionRow}>
            <YumaPressable
              onPress={() => {
                void handleExportJson();
              }}
              style={[
                styles.primaryActionBtn,
                { backgroundColor: palette.primary },
              ]}
              accessibilityLabel="Export JSON log file"
            >
              <Download size={16} color={palette.onPrimary} />
              <Text
                style={[styles.primaryActionText, { color: palette.onPrimary }]}
              >
                Export .json
              </Text>
            </YumaPressable>

            <YumaPressable
              onPress={() => {
                void handleCopy();
              }}
              style={[
                styles.secondaryActionBtn,
                {
                  backgroundColor: copied
                    ? hexToRgba('#34D399', 0.2)
                    : palette.surfaceContainer,
                  borderColor: copied
                    ? hexToRgba('#34D399', 0.45)
                    : palette.glassBorder,
                },
              ]}
              accessibilityLabel="Copy debug report"
            >
              {copied ? (
                <Check size={16} color="#34D399" />
              ) : (
                <Copy size={16} color={palette.onSurface} />
              )}
              <Text
                style={[
                  styles.secondaryActionText,
                  { color: copied ? '#34D399' : palette.onSurface },
                ]}
              >
                {copied ? 'Copied' : 'Copy Text'}
              </Text>
            </YumaPressable>
          </View>

          {exportStatus ? (
            <Text style={[styles.exportStatus, { color: palette.primary }]}>
              {exportStatus}
            </Text>
          ) : null}
        </View>

        <View style={[styles.filterRow, tabletColumnStyle]}>
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={FILTERS}
            keyExtractor={(item) => item.key}
            contentContainerStyle={styles.filterContent}
            renderItem={({ item: f }) => {
              const active = filter === f.key;
              return (
                <YumaPressable
                  onPress={() => {
                    haptics.segmentTick();
                    setFilter(f.key);
                  }}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active
                        ? hexToRgba(palette.primary, 0.22)
                        : palette.surfaceContainer,
                      borderColor: active
                        ? hexToRgba(palette.primary, 0.45)
                        : palette.glassBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterText,
                      {
                        color: active
                          ? palette.primary
                          : palette.onSurfaceVariant,
                      },
                    ]}
                  >
                    {f.label}
                  </Text>
                </YumaPressable>
              );
            }}
          />
        </View>

        <FlatList
          data={filtered}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={[styles.listContent, tabletColumnStyle]}
          initialNumToRender={20}
          maxToRenderPerBatch={15}
          windowSize={5}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={[styles.emptyTitle, { color: palette.onSurface }]}>
                {enabled ? 'No events recorded yet' : 'Debugging is turned off'}
              </Text>
              <Text
                style={[styles.emptySub, { color: palette.onSurfaceVariant }]}
              >
                {enabled
                  ? 'Play, search, like, or skip a song — then tap Export .json to save or share the log file.'
                  : 'Flip Enable Debugging on above, reproduce the issue, then tap Export .json.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const color = tagColor(item.tag, palette.primary);
            return (
              <View
                style={[
                  styles.logRow,
                  {
                    backgroundColor: palette.surfaceContainer,
                    borderColor: palette.glassBorder,
                  },
                ]}
              >
                <View style={styles.logHeader}>
                  <View
                    style={[
                      styles.tagPill,
                      { backgroundColor: hexToRgba(color, 0.16) },
                    ]}
                  >
                    <Text style={[styles.tagText, { color }]}>{item.tag}</Text>
                  </View>
                  <Text
                    style={[
                      styles.timeText,
                      { color: palette.onSurfaceVariant },
                    ]}
                  >
                    {formatDebugTime(item.ts)}
                  </Text>
                </View>
                <Text style={[styles.msgText, { color: palette.onSurface }]}>
                  {item.message}
                </Text>
                {item.detail ? (
                  <Text
                    style={[
                      styles.detailText,
                      { color: palette.onSurfaceVariant },
                    ]}
                  >
                    {item.detail}
                  </Text>
                ) : null}
              </View>
            );
          }}
        />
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
    gap: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: { flex: 1 },
  title: {
    fontFamily: FontFamily.extrabold,
    fontSize: 22,
    lineHeight: 26,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 11.5,
  },
  controlsWrap: {
    paddingHorizontal: Spacing.md,
    gap: 10,
    marginBottom: Spacing.sm,
  },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  toggleIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleText: { flex: 1, gap: 1 },
  toggleTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 14.5,
  },
  toggleSub: {
    fontFamily: FontFamily.regular,
    fontSize: 11.5,
    lineHeight: 15,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 42,
    borderRadius: Radius.pill,
  },
  primaryActionText: {
    fontFamily: FontFamily.bold,
    fontSize: 13.5,
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 42,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  secondaryActionText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
  },
  exportStatus: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
    textAlign: 'center',
  },
  filterRow: {
    marginBottom: Spacing.sm,
  },
  filterContent: {
    paddingHorizontal: Spacing.md,
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    borderWidth: 0.5,
  },
  filterText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12,
  },
  listContent: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 140,
    gap: 8,
  },
  logRow: {
    padding: 12,
    borderRadius: 16,
    borderWidth: 0.5,
    gap: 4,
  },
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tagPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  tagText: {
    fontFamily: FontFamily.bold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  timeText: {
    fontFamily: FontFamily.regular,
    fontSize: 11,
  },
  msgText: {
    fontFamily: FontFamily.semibold,
    fontSize: 12.5,
    lineHeight: 17,
  },
  detailText: {
    fontFamily: FontFamily.regular,
    fontSize: 11,
    lineHeight: 15,
  },
  emptyWrap: {
    paddingVertical: 44,
    paddingHorizontal: Spacing.lg,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
  },
  emptySub: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
});
