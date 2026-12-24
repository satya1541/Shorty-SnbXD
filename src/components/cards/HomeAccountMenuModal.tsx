import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ChevronRight,
  Compass,
  Library,
  LogIn,
  Mic,
  Settings,
  BarChart3,
  UserRound,
} from 'lucide-react-native';
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { YumaPressable } from '@/components/yds';
import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { FontFamily, Radius, Spacing } from '@/theme/tokens';
import type { SavedAccount } from '@/types/music';

export interface HomeAccountMenuModalProps {
  visible: boolean;
  account: SavedAccount | null;
  onClose: () => void;
  onNavigateProfile: () => void;
  onNavigateLibrary: () => void;
  onNavigateExplore: () => void;
  onNavigateRecognize: () => void;
  onNavigateRecap: () => void;
  onNavigateSettings: () => void;
}

interface MenuItemProps {
  icon: React.ReactNode;
  title: string;
  badge?: boolean;
  onPress: () => void;
  textColor: string;
  chevronColor: string;
  badgeColor: string;
}

function MenuRow({
  icon,
  title,
  badge,
  onPress,
  textColor,
  chevronColor,
  badgeColor,
}: MenuItemProps) {
  return (
    <YumaPressable
      onPress={onPress}
      pressedScale={0.96}
      style={styles.menuRow}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={styles.menuIcon}>{icon}</View>
      <Text numberOfLines={1} style={[styles.menuTitle, { color: textColor }]}>
        {title}
      </Text>
      {badge ? <View style={[styles.badgeDot, { backgroundColor: badgeColor }]} /> : null}
      <ChevronRight size={17} color={chevronColor} />
    </YumaPressable>
  );
}

/**
 * YumaPlayer's HomeTopBarAccountMenu.kt / TopBarAccountMenuContent.kt glass dropdown.
 * Shows profile/sign-in banner card (gradient wash + avatar + subtitle) and quick navigation rows.
 */
export function HomeAccountMenuModal({
  visible,
  account,
  onClose,
  onNavigateProfile,
  onNavigateLibrary,
  onNavigateExplore,
  onNavigateRecognize,
  onNavigateRecap,
  onNavigateSettings,
}: HomeAccountMenuModalProps) {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const isSignedIn = account !== null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View
          style={[
            styles.dropdown,
            {
              top: insets.top + 58,
              backgroundColor: hexToRgba(palette.surfaceContainerHigh, palette.isDark ? 0.96 : 0.98),
              borderColor: palette.glassBorder,
            },
          ]}
        >
          {/* Profile / Sign-in Header Card */}
          <YumaPressable
            onPress={() => {
              onClose();
              onNavigateProfile();
            }}
            pressedScale={0.96}
            style={[
              styles.profileCard,
              { borderColor: hexToRgba(palette.outlineVariant, 0.35) },
            ]}
            accessibilityRole="button"
            accessibilityLabel={isSignedIn ? `${account.name} account` : 'Sign in to YouTube Music'}
          >
            <LinearGradient
              colors={[hexToRgba(palette.primary, 0.28), 'transparent']}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />

            <View
              style={[
                styles.avatarWrap,
                {
                  backgroundColor: palette.surfaceContainerHighest,
                  borderColor: hexToRgba(palette.outlineVariant, 0.45),
                },
              ]}
            >
              {account?.avatarUrl ? (
                <Image
                  source={{ uri: account.avatarUrl }}
                  style={styles.avatarImg}
                  contentFit="cover"
                />
              ) : isSignedIn ? (
                <UserRound size={20} color={palette.primary} />
              ) : (
                <LogIn size={18} color={palette.primary} />
              )}
            </View>

            <View style={styles.profileMeta}>
              <Text numberOfLines={1} style={[styles.profileName, { color: palette.onSurface }]}>
                {isSignedIn ? account.name : 'Account'}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.profileSub, { color: palette.onSurfaceVariant }]}
              >
                {isSignedIn ? 'YouTube Music connected' : 'Not logged in • Tap to sign in'}
              </Text>
            </View>

            <ChevronRight size={17} color={hexToRgba(palette.onSurfaceVariant, 0.7)} />
          </YumaPressable>

          {/* Menu Items matching TopBarAccountMenuContent.kt */}
          <View style={styles.items}>
            <MenuRow
              icon={<Library size={20} color={palette.onSurfaceVariant} />}
              title="Library & History"
              onPress={() => {
                onClose();
                onNavigateLibrary();
              }}
              textColor={palette.onSurface}
              chevronColor={hexToRgba(palette.onSurfaceVariant, 0.6)}
              badgeColor={palette.primary}
            />
            <MenuRow
              icon={<Compass size={20} color={palette.onSurfaceVariant} />}
              title="Explore & New Releases"
              onPress={() => {
                onClose();
                onNavigateExplore();
              }}
              textColor={palette.onSurface}
              chevronColor={hexToRgba(palette.onSurfaceVariant, 0.6)}
              badgeColor={palette.primary}
            />
            <MenuRow
              icon={<BarChart3 size={20} color={palette.onSurfaceVariant} />}
              title="Your Recap"
              onPress={() => {
                onClose();
                onNavigateRecap();
              }}
              textColor={palette.onSurface}
              chevronColor={hexToRgba(palette.onSurfaceVariant, 0.6)}
              badgeColor={palette.primary}
            />
            <MenuRow
              icon={<Mic size={20} color={palette.onSurfaceVariant} />}
              title="Identify Music"
              onPress={() => {
                onClose();
                onNavigateRecognize();
              }}
              textColor={palette.onSurface}
              chevronColor={hexToRgba(palette.onSurfaceVariant, 0.6)}
              badgeColor={palette.primary}
            />
            <MenuRow
              icon={<Settings size={20} color={palette.onSurfaceVariant} />}
              title="Settings"
              onPress={() => {
                onClose();
                onNavigateSettings();
              }}
              textColor={palette.onSurface}
              chevronColor={hexToRgba(palette.onSurfaceVariant, 0.6)}
              badgeColor={palette.primary}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  dropdown: {
    position: 'absolute',
    right: Spacing.md,
    width: 280,
    borderRadius: 22,
    borderWidth: 0.5,
    padding: Spacing.sm,
    gap: Spacing.xs,
    elevation: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.36,
    shadowRadius: 20,
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 0.5,
    overflow: 'hidden',
    marginBottom: 4,
  },
  avatarWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 0.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  profileMeta: {
    flex: 1,
    gap: 1,
  },
  profileName: {
    fontFamily: FontFamily.bold,
    fontSize: 15,
    lineHeight: 20,
  },
  profileSub: {
    fontFamily: FontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  items: {
    gap: 2,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  menuIcon: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: 14,
    lineHeight: 19,
  },
  badgeDot: {
    width: 8,
    height: 8,
    borderRadius: Radius.pill,
  },
});
