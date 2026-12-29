import { Download, Sparkles } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/contexts/ThemeContext';
import {
  checkForApkUpdate,
  formatApkSize,
  subscribeApkUpdateModal,
  type ApkReleaseInfo,
} from '@/services/apkUpdate';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import { YumaGlassCard } from './YumaGlassCard';
import { YumaPressable } from './YumaPressable';

export function ApkUpdateModal() {
  const { palette, haptics } = useTheme();
  const [state, setState] = useState<{ release: ApkReleaseInfo; isForced: boolean } | null>(null);

  useEffect(() => {
    const unsub = subscribeApkUpdateModal(setState);
    // Throttled background check shortly after launch (every 6h, uses ETag/304).
    const timer = setTimeout(() => {
      void checkForApkUpdate({ force: false, openModalIfAvailable: true });
    }, 4_000);
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  if (!state) return null;

  const { release, isForced } = state;
  const sizeLabel = formatApkSize(release.sizeBytes);

  const handleDownload = () => {
    haptics.confirm();
    void Linking.openURL(release.downloadUrl).catch(() => {});
  };

  const handleLater = () => {
    haptics.light();
    setState(null);
  };

  return (
    <Modal
      transparent
      animationType="fade"
      visible
      statusBarTranslucent
      onRequestClose={() => {
        if (!isForced) handleLater();
      }}
    >
      <View style={[styles.backdrop, { backgroundColor: 'rgba(0,0,0,0.68)' }]}>
        <YumaGlassCard borderRadius={26} style={styles.card}>
          <View style={styles.headerRow}>
            <View
              style={[
                styles.iconWrap,
                { backgroundColor: hexToRgba(palette.primary, 0.18) },
              ]}
            >
              <Sparkles size={20} color={palette.primary} />
            </View>
            <View style={styles.headerText}>
              <Text style={[styles.title, { color: palette.onSurface }]}>
                {release.title || `Shorty v${release.version}`}
              </Text>
              <Text style={[styles.meta, { color: palette.onSurfaceVariant }]}>
                v{release.version}
                {sizeLabel ? ` · ${sizeLabel}` : ''}
                {isForced ? ' · Required' : ''}
              </Text>
            </View>
          </View>

          {release.notes.trim().length > 0 ? (
            <ScrollView
              style={[
                styles.notesBox,
                {
                  backgroundColor: hexToRgba(palette.onSurface, 0.05),
                  borderColor: hexToRgba(palette.onSurface, 0.09),
                },
              ]}
              showsVerticalScrollIndicator={false}
            >
              <Text style={[styles.notesText, { color: palette.onSurface }]}>
                {release.notes.trim()}
              </Text>
            </ScrollView>
          ) : null}

          <View style={styles.actions}>
            {!isForced ? (
              <YumaPressable
                onPress={handleLater}
                style={[
                  styles.laterBtn,
                  {
                    backgroundColor: hexToRgba(palette.onSurface, 0.08),
                    borderColor: palette.glassBorder,
                  },
                ]}
                accessibilityLabel="Later"
              >
                <Text style={[styles.laterText, { color: palette.onSurface }]}>Later</Text>
              </YumaPressable>
            ) : null}
            <YumaPressable
              onPress={handleDownload}
              style={[styles.downloadBtn, { backgroundColor: palette.primary }]}
              accessibilityLabel="Download Update"
            >
              <Download size={16} color={palette.onPrimary} />
              <Text style={[styles.downloadText, { color: palette.onPrimary }]}>
                Download Update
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
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontFamily: FontFamily.bold,
    fontSize: 18,
  },
  meta: {
    fontFamily: FontFamily.medium,
    fontSize: 12.5,
    marginTop: 2,
  },
  notesBox: {
    maxHeight: 200,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: Spacing.sm,
  },
  notesText: {
    fontFamily: FontFamily.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: 2,
  },
  laterBtn: {
    flex: 1,
    height: 46,
    borderRadius: Radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laterText: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
  },
  downloadBtn: {
    flex: 1.4,
    height: 46,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  downloadText: {
    fontFamily: FontFamily.bold,
    fontSize: 14,
  },
});
