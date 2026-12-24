import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { useTheme } from '@/contexts/ThemeContext';
import { hexToRgba } from '@/theme/palette';
import { Motion, SliderTokens } from '@/theme/tokens';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

interface StardustSeed {
  normX: number;
  normY: number;
  driftX: number;
  driftY: number;
  radius: number;
  alpha: number;
  phase: number;
}

function createStardustSeeds(count: number): StardustSeed[] {
  const seeds: StardustSeed[] = [];
  let s = 42;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i += 1) {
    seeds.push({
      normX: rand(),
      normY: rand(),
      driftX: (rand() - 0.5) * 0.25,
      driftY: (rand() - 0.5) * 0.8,
      radius: 1.1 + rand() * 1.3,
      alpha: 0.35 + rand() * 0.6,
      phase: rand() * Math.PI * 2,
    });
  }
  return seeds;
}

interface StardustParticleProps {
  seed: StardustSeed;
  trackLeft: number;
  trackTop: number;
  trackHeight: number;
  usableWidthSV: SharedValue<number>;
  fractionSV: SharedValue<number>;
  clockSV: SharedValue<number>;
  draggingSV: SharedValue<number>;
  color: string;
}

function StardustDot({
  seed,
  trackLeft,
  trackTop,
  trackHeight,
  usableWidthSV,
  fractionSV,
  clockSV,
  draggingSV,
  color,
}: StardustParticleProps) {
  const animatedProps = useAnimatedProps(() => {
    const filledW = usableWidthSV.value * Math.min(1, Math.max(0, fractionSV.value));
    const t = clockSV.value;
    const nx = (seed.normX + Math.sin(t + seed.phase) * seed.driftX + 1) % 1;
    const ny = (seed.normY + Math.cos(t * 1.3 + seed.phase) * seed.driftY * 0.35 + 1) % 1;
    return {
      cx: trackLeft + nx * filledW,
      cy: trackTop + ny * trackHeight,
      opacity: filledW > 2 ? seed.alpha * draggingSV.value : 0,
    };
  });

  return <AnimatedCircle r={seed.radius} fill={color} animatedProps={animatedProps} />;
}

export interface YumaElasticSliderProps {
  value: number;
  onValueChange: (value: number) => void;
  onSlidingComplete?: (value: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
  stardust?: boolean;
  activeTrackColor?: string;
  inactiveTrackColor?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/**
 * Gesture Handler v3 + Reanimated elastic slider matching `YumaElasticSlider.kt`.
 * Features rubber-band edge stretch, optional stardust particles while dragging,
 * and smooth haptic ticks at boundary/midpoint crossings.
 */
export function YumaElasticSlider({
  value,
  onValueChange,
  onSlidingComplete,
  min = 0,
  max = 1,
  disabled = false,
  stardust = false,
  activeTrackColor,
  inactiveTrackColor,
  style,
  accessibilityLabel,
}: YumaElasticSliderProps) {
  const { palette, appearance, haptics } = useTheme();
  const [width, setWidth] = useState(0);
  const [isDraggingUI, setIsDraggingUI] = useState(false);

  const span = Math.max(1e-6, max - min);
  const clampedFraction = Math.min(1, Math.max(0, (value - min) / span));

  const thumbRadius = SliderTokens.thumbRadius;
  const trackHeight = SliderTokens.trackHeight;
  const sliderHeight = SliderTokens.height;
  const trackTop = (sliderHeight - trackHeight) / 2;

  const usableWidthSV = useSharedValue(Math.max(1, width - thumbRadius * 2));
  const fractionSV = useSharedValue(clampedFraction);
  const stretchSV = useSharedValue(0);
  const draggingSV = useSharedValue(0);
  const prevBoundedSV = useSharedValue(clampedFraction);
  const stardustClockSV = useSharedValue(0);

  const onValueChangeRef = useRef(onValueChange);
  const onSlidingCompleteRef = useRef(onSlidingComplete);
  onValueChangeRef.current = onValueChange;
  onSlidingCompleteRef.current = onSlidingComplete;

  const emitChange = useCallback(
    (nextFraction: number) => {
      onValueChangeRef.current(min + nextFraction * span);
    },
    [min, span]
  );

  const emitDragStart = useCallback(() => {
    setIsDraggingUI(true);
  }, []);

  const emitComplete = useCallback(
    (nextFraction: number) => {
      setIsDraggingUI(false);
      onSlidingCompleteRef.current?.(min + nextFraction * span);
    },
    [min, span]
  );

  const emitTick = useCallback(() => {
    haptics.segmentTick();
  }, [haptics]);

  const seeds = useMemo(() => createStardustSeeds(SliderTokens.stardustCount), []);

  useEffect(() => {
    if (draggingSV.value > 0.5) return;
    if (appearance.reduceMotion) {
      fractionSV.value = clampedFraction;
      return;
    }
    // Use linear timing for continuous playback ticks so the scrubber never wobbles/overshoots.
    fractionSV.value = withTiming(clampedFraction, {
      duration: 220,
      easing: Easing.linear,
    });
  }, [clampedFraction, appearance.reduceMotion, draggingSV, fractionSV]);

  useEffect(() => {
    if (!stardust || !isDraggingUI || appearance.reduceMotion) {
      cancelAnimation(stardustClockSV);
      stardustClockSV.value = 0;
      return;
    }
    stardustClockSV.value = withRepeat(
      withTiming(Math.PI * 2, { duration: 4000, easing: Easing.linear }),
      -1,
      false
    );
    return () => {
      cancelAnimation(stardustClockSV);
    };
  }, [stardust, isDraggingUI, appearance.reduceMotion, stardustClockSV]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = event.nativeEvent.layout.width;
      setWidth(nextWidth);
      usableWidthSV.value = Math.max(1, nextWidth - thumbRadius * 2);
    },
    [thumbRadius, usableWidthSV]
  );

  const gesture = usePanGesture({
    enabled: !disabled,
    minDistance: 0,
    onBegin: (event) => {
      'worklet';
      const uw = usableWidthSV.value;
      const raw = (event.x - thumbRadius) / uw;
      const bounded = Math.min(1, Math.max(0, raw));
      draggingSV.value = 1;
      fractionSV.value = bounded;
      prevBoundedSV.value = bounded;
      scheduleOnRN(emitDragStart);
      scheduleOnRN(emitChange, bounded);
    },
    onUpdate: (event) => {
      'worklet';
      const uw = usableWidthSV.value;
      const raw = (event.x - thumbRadius) / uw;
      const bounded = Math.min(1, Math.max(0, raw));
      const over = raw < 0 ? raw : raw > 1 ? raw - 1 : 0;
      const sign = over < 0 ? -1 : over > 0 ? 1 : 0;
      stretchSV.value =
        sign * Math.min(SliderTokens.maxStretch, Math.abs(over) * 0.45 * uw);

      const prev = prevBoundedSV.value;
      const crossed =
        (prev > 0 && bounded === 0) ||
        (prev < 1 && bounded === 1) ||
        (prev < 0.5 && bounded >= 0.5) ||
        (prev > 0.5 && bounded <= 0.5);
      if (crossed) {
        scheduleOnRN(emitTick);
      }
      prevBoundedSV.value = bounded;
      fractionSV.value = bounded;
      scheduleOnRN(emitChange, bounded);
    },
    onFinalize: () => {
      'worklet';
      const finalFrac = fractionSV.value;
      draggingSV.value = 0;
      if (appearance.reduceMotion) {
        stretchSV.value = 0;
      } else {
        stretchSV.value = withSpring(0, Motion.snappySpring);
      }
      scheduleOnRN(emitComplete, finalFrac);
    },
  });

  const activeColor = activeTrackColor ?? palette.primary;
  const inactiveColor = inactiveTrackColor ?? palette.surfaceContainerHighest;

  const stretchContainerStyle = useAnimatedStyle(() => {
    const ratio = Math.min(1, Math.abs(stretchSV.value) / SliderTokens.maxStretch);
    return {
      transform: [
        { translateX: stretchSV.value },
        { scaleX: 1 + ratio * 0.05 },
      ],
    };
  });

  const fillStyle = useAnimatedStyle(() => {
    const filledWidth = usableWidthSV.value * Math.min(1, Math.max(0, fractionSV.value));
    return { width: filledWidth };
  });

  const thumbStyle = useAnimatedStyle(() => {
    const x = usableWidthSV.value * Math.min(1, Math.max(0, fractionSV.value));
    const scale = 1 + draggingSV.value * 0.12;
    return {
      transform: [{ translateX: x }, { scale }],
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        onLayout={handleLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        accessibilityValue={{ min, max, now: value }}
        style={[
          styles.container,
          { opacity: disabled ? SliderTokens.disabledAlpha : 1 },
          style,
        ]}
      >
        <Animated.View style={[styles.inner, stretchContainerStyle]}>
          <View
            style={[
              styles.track,
              {
                left: thumbRadius,
                right: thumbRadius,
                top: trackTop,
                height: trackHeight,
                backgroundColor: inactiveColor,
              },
            ]}
          />
          <Animated.View
            style={[
              styles.activeTrack,
              {
                left: thumbRadius,
                top: trackTop,
                height: trackHeight,
                backgroundColor: activeColor,
              },
              fillStyle,
            ]}
          />
          {stardust && width > 0 ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Svg width={width} height={sliderHeight}>
                {seeds.map((seed, index) => (
                  <StardustDot
                    key={index}
                    seed={seed}
                    trackLeft={thumbRadius}
                    trackTop={trackTop}
                    trackHeight={trackHeight}
                    usableWidthSV={usableWidthSV}
                    fractionSV={fractionSV}
                    clockSV={stardustClockSV}
                    draggingSV={draggingSV}
                    color={palette.onPrimary}
                  />
                ))}
              </Svg>
            </View>
          ) : null}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.thumb,
              {
                top: sliderHeight / 2 - thumbRadius,
                width: thumbRadius * 2,
                height: thumbRadius * 2,
                borderRadius: thumbRadius,
                backgroundColor: palette.surfaceContainerLowest,
                shadowColor: hexToRgba('#000000', 0.4),
              },
              thumbStyle,
            ]}
          >
            <View
              style={{
                width: SliderTokens.thumbInnerRadius * 2,
                height: SliderTokens.thumbInnerRadius * 2,
                borderRadius: SliderTokens.thumbInnerRadius,
                backgroundColor: activeColor,
              }}
            />
          </Animated.View>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    height: SliderTokens.height,
    justifyContent: 'center',
  },
  inner: {
    width: '100%',
    height: SliderTokens.height,
    position: 'relative',
  },
  track: {
    position: 'absolute',
    borderRadius: SliderTokens.trackHeight / 2,
  },
  activeTrack: {
    position: 'absolute',
    borderRadius: SliderTokens.trackHeight / 2,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.35,
    shadowRadius: 3,
  },
});
