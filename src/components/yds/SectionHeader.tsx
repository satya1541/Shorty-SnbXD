import { ChevronRight } from 'lucide-react-native';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/contexts/ThemeContext';
import { FontFamily, HeaderTokens, Spacing } from '@/theme/tokens';

import { YumaPressable } from './YumaPressable';

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onActionPress?: () => void;
  accentColor?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Yuma section header featuring the signature 3x18 vertical accent bar,
 * bold Poppins title, optional subtitle, and optional trailing action link.
 */
export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onActionPress,
  accentColor,
  style,
}: SectionHeaderProps) {
  const { palette } = useTheme();
  const barColor = accentColor ?? palette.primary;

  return (
    <View style={[styles.container, style]}>
      <View style={styles.left}>
        <View style={[styles.accentBar, { backgroundColor: barColor }]} />
        <View style={styles.titles}>
          <Text numberOfLines={1} style={[styles.title, { color: palette.onSurface }]}>
            {title}
          </Text>
          {subtitle ? (
            <Text
              numberOfLines={1}
              style={[styles.subtitle, { color: palette.onSurfaceVariant }]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      {onActionPress ? (
        <YumaPressable
          onPress={onActionPress}
          hitSlop={8}
          style={styles.action}
          accessibilityRole="button"
          accessibilityLabel={actionLabel ?? `More ${title}`}
        >
          {actionLabel ? (
            <Text style={[styles.actionLabel, { color: barColor }]}>{actionLabel}</Text>
          ) : null}
          <ChevronRight size={18} color={barColor} />
        </YumaPressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.xs,
  },
  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: HeaderTokens.gap,
    paddingRight: Spacing.sm,
  },
  accentBar: {
    width: HeaderTokens.barWidth,
    height: HeaderTokens.barHeight,
    borderRadius: HeaderTokens.barRadius,
  },
  titles: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    fontFamily: FontFamily.bold,
    fontSize: 19,
    lineHeight: 24,
    letterSpacing: -0.2,
  },
  subtitle: {
    fontFamily: FontFamily.regular,
    fontSize: 12.5,
    lineHeight: 16,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: Spacing.xs,
  },
  actionLabel: {
    fontFamily: FontFamily.semibold,
    fontSize: 13,
    lineHeight: 18,
  },
});
