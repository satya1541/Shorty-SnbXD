import { ChevronRight } from 'lucide-react-native';
import React, { createContext, useContext, useMemo } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import {
  FontFamily,
  Radius,
  RowTokens,
  Spacing,
  getSegmentPosition,
  type YumaSegmentPosition,
} from '@/theme/tokens';

import { YumaGlassCard } from './YumaGlassCard';
import { YumaGooSwitch } from './YumaGooSwitch';
import { YumaPressable } from './YumaPressable';

const SegmentPositionContext = createContext<YumaSegmentPosition>('single');

export function useSegmentPosition(): YumaSegmentPosition {
  return useContext(SegmentPositionContext);
}

export interface YumaSegmentGroupProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  gap?: number;
}

/**
 * Groups segmented YDS glass preference rows separated by `Spacing.segmentGap` (1.5px).
 * Dynamically computes `single | first | middle | last` positions across valid
 * visible children so conditional progressive disclosure updates corner radii cleanly.
 */
export function YumaSegmentGroup({
  children,
  style,
  gap = Spacing.segmentGap,
}: YumaSegmentGroupProps) {
  const items = useMemo(
    () => React.Children.toArray(children).filter((child) => React.isValidElement(child)),
    [children]
  );

  if (items.length === 0) return null;

  return (
    <View style={[styles.group, { gap }, style]}>
      {items.map((child, index) => {
        const position = getSegmentPosition(index, items.length);
        const key = React.isValidElement(child) && child.key !== null ? child.key : index;
        return (
          <SegmentPositionContext.Provider key={key} value={position}>
            {child}
          </SegmentPositionContext.Provider>
        );
      })}
    </View>
  );
}

export interface YumaPreferenceRowProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  iconBackgroundColor?: string;
  trailing?: React.ReactNode;
  showChevron?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  position?: YumaSegmentPosition;
  selected?: boolean;
  badge?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/**
 * YDS 2.2 segmented preference row:
 * - Independent `YumaGlassCard` with position-aware lighting & radii
 * - `YumaPressable` wraps the card for whole-card press compression (scale -> 0.96)
 * - 46dp rounded-squircle icon badge, bold title, single-line description, trailing control
 * - Minimum height 72dp, NO divider lines
 */
export function YumaPreferenceRow({
  title,
  description,
  icon,
  iconBackgroundColor,
  trailing,
  showChevron = false,
  onPress,
  onLongPress,
  disabled = false,
  position,
  selected = false,
  badge,
  style,
  accessibilityLabel,
}: YumaPreferenceRowProps) {
  const contextPosition = useSegmentPosition();
  const { palette } = useTheme();
  const resolvedPosition = position ?? contextPosition;

  const cardBackground = selected
    ? hexToRgba(palette.primary, 0.16)
    : palette.glassBackground;

  const content = (
    <YumaGlassCard
      position={resolvedPosition}
      backgroundColor={cardBackground}
      style={[
        styles.rowCard,
        disabled ? styles.disabled : null,
        style,
      ]}
    >
      <View style={styles.rowInner}>
        {icon ? (
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor:
                  iconBackgroundColor ?? hexToRgba(palette.primary, RowTokens.iconBgAlpha),
              },
            ]}
          >
            {icon}
          </View>
        ) : null}

        <View style={styles.textColumn}>
          <View style={styles.titleRow}>
            <Text
              numberOfLines={1}
              style={[styles.title, { color: palette.onSurface }]}
            >
              {title}
            </Text>
            {badge ? (
              <View
                style={[
                  styles.badge,
                  { backgroundColor: hexToRgba(palette.primary, 0.18) },
                ]}
              >
                <Text style={[styles.badgeText, { color: palette.primary }]}>
                  {badge}
                </Text>
              </View>
            ) : null}
          </View>
          {description ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[styles.description, { color: palette.onSurfaceVariant }]}
            >
              {description}
            </Text>
          ) : null}
        </View>

        {trailing ? <View style={styles.trailing}>{trailing}</View> : null}

        {showChevron ? (
          <View style={styles.chevronWrap}>
            <ChevronRight
              size={RowTokens.chevronSize}
              color={palette.onSurface}
              opacity={RowTokens.chevronAlpha}
            />
          </View>
        ) : null}
      </View>
    </YumaGlassCard>
  );

  if (onPress || onLongPress) {
    return (
      <YumaPressable
        onPress={onPress}
        onLongPress={onLongPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityState={{ disabled, selected }}
      >
        {content}
      </YumaPressable>
    );
  }

  return content;
}

export interface YumaSwitchRowProps
  extends Omit<YumaPreferenceRowProps, 'trailing' | 'showChevron' | 'onPress'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/**
 * Convenience segmented row combining `YumaPreferenceRow` with `YumaGooSwitch`.
 * Tapping anywhere on the row toggles the switch with tactile feedback.
 */
export function YumaSwitchRow({
  checked,
  onCheckedChange,
  disabled = false,
  ...rowProps
}: YumaSwitchRowProps) {
  return (
    <YumaPreferenceRow
      {...rowProps}
      disabled={disabled}
      onPress={() => onCheckedChange(!checked)}
      trailing={
        <YumaGooSwitch
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
          accessibilityLabel={rowProps.title}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  group: {
    width: '100%',
  },
  rowCard: {
    width: '100%',
  },
  rowInner: {
    minHeight: Spacing.rowMinHeight,
    paddingHorizontal: RowTokens.paddingHorizontal,
    paddingVertical: RowTokens.paddingVertical,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBox: {
    width: Spacing.iconBoxSize,
    height: Spacing.iconBoxSize,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: RowTokens.iconSpacing,
  },
  textColumn: {
    flex: 1,
    justifyContent: 'center',
    gap: RowTokens.textSpacing,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  title: {
    fontFamily: FontFamily.bold,
    fontSize: 16,
    lineHeight: 22,
    flexShrink: 1,
  },
  description: {
    fontFamily: FontFamily.regular,
    fontSize: 13.5,
    lineHeight: 19,
  },
  trailing: {
    marginLeft: Spacing.sm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chevronWrap: {
    marginLeft: Spacing.xs,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Radius.pill,
  },
  badgeText: {
    fontFamily: FontFamily.semibold,
    fontSize: 10,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  disabled: {
    opacity: RowTokens.disabledAlpha,
  },
});
