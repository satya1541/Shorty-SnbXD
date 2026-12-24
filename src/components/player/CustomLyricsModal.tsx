import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { ClipboardPaste, FileUp, Trash2, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { parseLrc } from '@/services/api/lyrics/parsers';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';

interface CustomLyricsModalProps {
  visible: boolean;
  trackTitle?: string;
  initialText?: string;
  canRemove?: boolean;
  onClose: () => void;
  onSave: (rawText: string) => Promise<void>;
  onRemove?: () => Promise<void>;
}

export function CustomLyricsModal({
  visible,
  trackTitle,
  initialText = '',
  canRemove = false,
  onClose,
  onSave,
  onRemove,
}: CustomLyricsModalProps) {
  const { palette, haptics } = useTheme();
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setText(initialText);
      setErrorMsg(null);
      setSaving(false);
    }
  }, [visible, initialText]);

  const lrcStats = useMemo(() => {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const parsed = parseLrc(trimmed);
    if (parsed.synced && parsed.lines.length > 0) {
      return {
        synced: true,
        label: `Synced LRC detected · ${parsed.lines.length} lines`,
      };
    }
    const lineCount = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    return {
      synced: false,
      label: `Plain lyrics · ${lineCount} lines`,
    };
  }, [text]);

  const handlePickFile = useCallback(async () => {
    haptics.click();
    setErrorMsg(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['text/*', 'application/octet-stream', '*/*'],
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const asset = res.assets[0];
      const file = new File(asset.uri);
      const content = await file.text();
      if (!content || !content.trim()) {
        setErrorMsg('Selected file is empty.');
        return;
      }
      setText(content);
      haptics.confirm();
    } catch {
      setErrorMsg('Could not read that file. Try a .lrc or .txt file.');
    }
  }, [haptics]);

  const handlePaste = useCallback(async () => {
    haptics.click();
    setErrorMsg(null);
    try {
      const clip = await Clipboard.getStringAsync();
      if (!clip || !clip.trim()) {
        setErrorMsg('Clipboard is empty.');
        return;
      }
      setText(clip);
      haptics.confirm();
    } catch {
      setErrorMsg('Could not read clipboard.');
    }
  }, [haptics]);

  const handleSave = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMsg('Paste lyrics or upload a .lrc / .txt file first.');
      return;
    }
    haptics.confirm();
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave(trimmed);
      onClose();
    } catch {
      setErrorMsg('Failed to save lyrics.');
    } finally {
      setSaving(false);
    }
  }, [haptics, onClose, onSave, text]);

  const handleRemove = useCallback(async () => {
    if (!onRemove) return;
    haptics.medium();
    setSaving(true);
    try {
      await onRemove();
      onClose();
    } finally {
      setSaving(false);
    }
  }, [haptics, onClose, onRemove]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView
        style={[styles.root, { backgroundColor: palette.background }]}
        edges={['top', 'bottom']}
      >
        <KeyboardAvoidingView
          style={styles.root}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.header, { borderBottomColor: palette.outlineVariant }]}>
            <View style={{ flex: 1, paddingRight: Spacing.sm }}>
              <Text style={[styles.title, { color: palette.onSurface }]}>
                {canRemove ? 'Edit Custom Lyrics' : 'Upload Lyrics'}
              </Text>
              {trackTitle ? (
                <Text
                  numberOfLines={1}
                  style={[styles.subtitle, { color: palette.onSurfaceVariant }]}
                >
                  {trackTitle}
                </Text>
              ) : null}
            </View>
            <YumaPressable
              onPress={onClose}
              style={[
                styles.closeBtn,
                { backgroundColor: hexToRgba(palette.surfaceContainerHigh, 0.9) },
              ]}
            >
              <X size={20} color={palette.onSurface} />
            </YumaPressable>
          </View>

          <View style={styles.body}>
            <View style={styles.actionRow}>
              <YumaPressable
                onPress={() => void handlePickFile()}
                style={[
                  styles.toolBtn,
                  {
                    backgroundColor: hexToRgba(palette.primary, 0.16),
                    borderColor: hexToRgba(palette.primary, 0.36),
                  },
                ]}
              >
                <FileUp size={16} color={palette.primary} />
                <Text style={[styles.toolBtnText, { color: palette.primary }]}>
                  Pick .lrc / .txt
                </Text>
              </YumaPressable>

              <YumaPressable
                onPress={() => void handlePaste()}
                style={[
                  styles.toolBtn,
                  {
                    backgroundColor: hexToRgba(palette.onSurface, 0.08),
                    borderColor: palette.glassBorder,
                  },
                ]}
              >
                <ClipboardPaste size={16} color={palette.onSurface} />
                <Text style={[styles.toolBtnText, { color: palette.onSurface }]}>Paste</Text>
              </YumaPressable>
            </View>

            {lrcStats ? (
              <Text
                style={[
                  styles.statsText,
                  { color: lrcStats.synced ? '#4ADE80' : palette.onSurfaceVariant },
                ]}
              >
                {lrcStats.label}
              </Text>
            ) : null}

            {errorMsg ? (
              <Text style={[styles.errorText, { color: palette.error }]}>{errorMsg}</Text>
            ) : null}

            <TextInput
              value={text}
              onChangeText={(v) => {
                setText(v);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder={
                '[00:12.40] Paste synced .lrc or plain lyrics here…\n[00:16.80] Saved locally for this song'
              }
              placeholderTextColor={hexToRgba(palette.onSurfaceVariant, 0.5)}
              multiline
              textAlignVertical="top"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: palette.onSurface,
                  borderColor: palette.outlineVariant,
                  backgroundColor: hexToRgba(palette.surfaceContainerLowest, 0.72),
                },
              ]}
            />

            <View style={styles.footer}>
              {canRemove && onRemove ? (
                <YumaPressable
                  disabled={saving}
                  onPress={() => void handleRemove()}
                  style={[
                    styles.removeBtn,
                    { backgroundColor: hexToRgba(palette.error, 0.14) },
                  ]}
                >
                  <Trash2 size={16} color={palette.error} />
                  <Text style={[styles.removeText, { color: palette.error }]}>Remove</Text>
                </YumaPressable>
              ) : null}

              <YumaPressable
                disabled={saving || !text.trim()}
                onPress={() => void handleSave()}
                style={[
                  styles.saveBtn,
                  {
                    backgroundColor: text.trim()
                      ? palette.primary
                      : hexToRgba(palette.onSurface, 0.14),
                  },
                ]}
              >
                <Text
                  style={[
                    styles.saveText,
                    { color: text.trim() ? palette.onPrimary : palette.onSurfaceVariant },
                  ]}
                >
                  {saving ? 'Saving…' : 'Save Lyrics'}
                </Text>
              </YumaPressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontFamily: FontFamily.semibold,
    fontSize: 16,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    marginTop: 1,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  actionRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  toolBtn: {
    flex: 1,
    height: 42,
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  toolBtnText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
  },
  statsText: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    paddingHorizontal: 2,
  },
  errorText: {
    fontFamily: FontFamily.medium,
    fontSize: 12,
    paddingHorizontal: 2,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: Radius.sm,
    padding: Spacing.sm + 4,
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    lineHeight: 20,
  },
  footer: {
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingTop: Spacing.xs,
  },
  removeBtn: {
    height: 46,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  removeText: {
    fontFamily: FontFamily.semibold,
    fontSize: 13.5,
  },
  saveBtn: {
    flex: 1,
    height: 46,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    fontFamily: FontFamily.semibold,
    fontSize: 14,
  },
});
