import { Heart } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/contexts/ThemeContext';

const LIKE_RED = '#FF2D55';
const LIKE_PINK = '#FF8FAB';
const PARTICLE_COUNT = 8;

interface BurstParticle {
  angle: number;
  distance: number;
  size: number;
  color: string;
}

function createParticles(accentHex: string): BurstParticle[] {
  const palette = [LIKE_RED, LIKE_PINK, accentHex, '#FFFFFF'];
  return Array.from({ length: PARTICLE_COUNT }, (_, i) => {
    const angle = (i * 2 * Math.PI) / PARTICLE_COUNT + (i % 2 === 0 ? 0.14 : -0.14);
    return {
      angle,
      distance: 46 + (i % 3) * 14,
      size: 10 + (i % 2) * 4,
      color: palette[i % palette.length],
    };
  });
}

interface BurstParticleItemProps {
  particle: BurstParticle;
  progress: SharedValue<number>;
}

function BurstParticleItem({ particle, progress }: BurstParticleItemProps) {
  const style = useAnimatedStyle(() => {
    const p = progress.value;
    const eased = 1 - Math.pow(1 - p, 3);
    const dx = Math.cos(particle.angle) * particle.distance * eased;
    const dy = Math.sin(particle.angle) * particle.distance * eased;
    const opacity = p <= 0 ? 0 : Math.max(0, 1 - p);
    const scale = 0.6 + (1 - p * 0.45) * 0.6;
    return {
      opacity,
      transform: [
        { translateX: dx },
        { translateY: dy },
        { scale },
      ],
    };
  });

  return (
    <Animated.View style={[styles.particle, style]}>
      <Heart size={particle.size} color={particle.color} fill={particle.color} />
    </Animated.View>
  );
}

export interface LikeBurstOverlayProps {
  /** Incrementing counter or boolean trigger — each change bursts a heart. */
  triggerKey: number;
  color?: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Radiating heart burst micro-interaction matching YumaPlayer's `LikeBurst.kt`.
 * Renders centered over artwork or player controls with pointerEvents="none".
 */
export function LikeBurstOverlay({
  triggerKey,
  color = LIKE_RED,
  size = 86,
  style,
}: LikeBurstOverlayProps) {
  const { palette, appearance, haptics } = useTheme();
  const heartScale = useSharedValue(0);
  const heartOpacity = useSharedValue(0);
  const ringProgress = useSharedValue(0);
  const burstProgress = useSharedValue(0);
  const lastTriggerRef = useRef(triggerKey);

  const particles = useMemo(() => createParticles(palette.primary), [palette.primary]);

  useEffect(() => {
    if (triggerKey === lastTriggerRef.current || triggerKey <= 0) return;
    lastTriggerRef.current = triggerKey;
    haptics.confirm();

    if (appearance.reduceMotion) return;

    heartOpacity.value = 0;
    heartScale.value = 0;
    ringProgress.value = 0;
    burstProgress.value = 0;

    heartOpacity.value = withSequence(
      withTiming(1, { duration: 90 }),
      withDelay(340, withTiming(0, { duration: 240, easing: Easing.out(Easing.quad) }))
    );

    heartScale.value = withSequence(
      withSpring(1.25, { damping: 9, stiffness: 460 }),
      withSpring(1, { damping: 12, stiffness: 380 }),
      withDelay(200, withTiming(0.65, { duration: 220, easing: Easing.in(Easing.cubic) }))
    );

    ringProgress.value = withTiming(1, {
      duration: 460,
      easing: Easing.out(Easing.cubic),
    });

    burstProgress.value = withTiming(1, {
      duration: 520,
      easing: Easing.out(Easing.cubic),
    });
  }, [
    triggerKey,
    appearance.reduceMotion,
    haptics,
    heartScale,
    heartOpacity,
    ringProgress,
    burstProgress,
  ]);

  const heartStyle = useAnimatedStyle(() => ({
    opacity: heartOpacity.value,
    transform: [{ scale: heartScale.value }],
  }));

  const ringStyle = useAnimatedStyle(() => {
    const p = ringProgress.value;
    const opacity = p <= 0 || p >= 1 ? 0 : (1 - p) * 0.72;
    const scale = 0.55 + p * 1.15;
    return {
      opacity,
      transform: [{ scale }],
    };
  });

  return (
    <View pointerEvents="none" style={[styles.overlay, style]}>
      <Animated.View
        style={[
          styles.ring,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderColor: color,
          },
          ringStyle,
        ]}
      />
      {particles.map((particle, index) => (
        <BurstParticleItem key={index} particle={particle} progress={burstProgress} />
      ))}
      <Animated.View style={heartStyle}>
        <Heart size={size} color={color} fill={color} />
      </Animated.View>
    </View>
  );
}

/**
 * Convenience hook returning a burst counter & `trigger()` function.
 */
export function useLikeBurst() {
  const [triggerKey, setTriggerKey] = useState(0);
  const trigger = useCallback(() => {
    setTriggerKey((n) => n + 1);
  }, []);
  return { triggerKey, trigger };
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    borderWidth: 3,
  },
  particle: {
    position: 'absolute',
  },
});
