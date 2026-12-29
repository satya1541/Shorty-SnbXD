import { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';

const ROLL_DURATION_MS = 220;
const ROLL_EASING = Easing.bezier(0.4, 0, 0.2, 1);

interface RollingDigitProps {
  char: string;
  direction: 1 | -1;
  textStyle: StyleProp<TextStyle>;
  reduceMotion: boolean;
}

function compareNumericText(a: string, b: string): number {
  const cleanA = a.trim();
  const cleanB = b.trim();
  if (cleanA === cleanB) return 0;

  // Handle time strings like "10:00" vs "9:59" or "1:02:03" vs "59:59"
  if (/^\d+(?::\d+)+$/.test(cleanA) && /^\d+(?::\d+)+$/.test(cleanB)) {
    const toSeconds = (s: string) =>
      s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
    return toSeconds(cleanA) - toSeconds(cleanB);
  }

  // Handle plain or comma-formatted numbers
  const numA = Number(cleanA.replace(/,/g, ''));
  const numB = Number(cleanB.replace(/,/g, ''));
  if (Number.isFinite(numA) && Number.isFinite(numB) && cleanA !== '' && cleanB !== '') {
    return numA - numB;
  }

  return cleanA.localeCompare(cleanB);
}

function RollingDigit({ char, direction, textStyle, reduceMotion }: RollingDigitProps) {
  const [{ current, outgoing }, setDigits] = useState<{ current: string; outgoing: string }>({
    current: char,
    outgoing: char,
  });
  const progress = useSharedValue(1);

  if (current !== char) {
    setDigits({ current: char, outgoing: current });
  }

  useEffect(() => {
    if (current === outgoing) return;
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, { duration: ROLL_DURATION_MS, easing: ROLL_EASING });
  }, [current, outgoing, reduceMotion, progress]);

  const incomingStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * direction * 14 }],
  }));

  const outgoingStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [{ translateY: -progress.value * direction * 14 }],
  }));

  return (
    <View style={styles.digitSlot}>
      <Animated.Text style={[textStyle, styles.tabular, styles.outgoing, outgoingStyle]}>
        {outgoing}
      </Animated.Text>
      <Animated.Text style={[textStyle, styles.tabular, incomingStyle]}>
        {current}
      </Animated.Text>
    </View>
  );
}

export interface YumaRollingTextProps {
  text: string;
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  direction?: 'up' | 'down' | 'auto';
}

/**
 * Odometer-style rolling digit animation for timers, play counts, and stats.
 * Matches YumaPlayer's `YumaRollingText.kt` with `tabular-nums` alignment
 * and full `reduceMotion` compliance.
 */
export function YumaRollingText({
  text,
  style,
  containerStyle,
  direction = 'auto',
}: YumaRollingTextProps) {
  const { palette, appearance } = useTheme();
  const [dirState, setDirState] = useState<{ prevText: string; autoDir: 1 | -1 }>({
    prevText: text,
    autoDir: 1,
  });

  if (dirState.prevText !== text) {
    setDirState({
      prevText: text,
      autoDir: compareNumericText(text, dirState.prevText) >= 0 ? 1 : -1,
    });
  }

  const resolvedDirection: 1 | -1 =
    direction === 'up' ? 1 : direction === 'down' ? -1 : dirState.autoDir;

  const mergedStyle: StyleProp<TextStyle> = [{ color: palette.onSurface }, style];

  if (appearance.reduceMotion) {
    return (
      <Text numberOfLines={1} style={[mergedStyle, styles.tabular]}>
        {text}
      </Text>
    );
  }

  return (
    <View style={[styles.row, containerStyle]} accessibilityLabel={text}>
      {text.split('').map((char, index) => {
        const isDigit = char >= '0' && char <= '9';
        const key = `${text.length - index}`;
        if (!isDigit) {
          return (
            <Text key={key} style={mergedStyle}>
              {char}
            </Text>
          );
        }
        return (
          <RollingDigit
            key={key}
            char={char}
            direction={resolvedDirection}
            textStyle={mergedStyle}
            reduceMotion={appearance.reduceMotion}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  digitSlot: {
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outgoing: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    textAlign: 'center',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
