import { useEffect, useRef } from 'react';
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

function RollingDigit({ char, direction, textStyle, reduceMotion }: RollingDigitProps) {
  const prevCharRef = useRef(char);
  const progress = useSharedValue(1);
  const outgoingRef = useRef(char);

  useEffect(() => {
    if (prevCharRef.current === char) return;
    outgoingRef.current = prevCharRef.current;
    prevCharRef.current = char;
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, { duration: ROLL_DURATION_MS, easing: ROLL_EASING });
  }, [char, reduceMotion, progress]);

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
        {outgoingRef.current}
      </Animated.Text>
      <Animated.Text style={[textStyle, styles.tabular, incomingStyle]}>
        {char}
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
  const prevTextRef = useRef(text);

  const resolvedDirection: 1 | -1 =
    direction === 'up'
      ? 1
      : direction === 'down'
        ? -1
        : text >= prevTextRef.current
          ? 1
          : -1;

  useEffect(() => {
    prevTextRef.current = text;
  }, [text]);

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
