/**
 * Gyroscope/rotation-driven tilt values for Recap cards (Yuma `RecapDeviceTilt.kt` port).
 *
 * Uses `expo-sensors` `DeviceMotion` with gentle auto-recentering so holding the phone
 * comfortably doesn't pin the vinyl sheen to one edge. Updates Reanimated SharedValues
 * directly (zero React re-renders), pauses when app is backgrounded, and degrades
 * safely to zero on devices/emulators/older APKs without `DeviceMotion`.
 */

import { DeviceMotion } from 'expo-sensors';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

import { logPlaybackDebug } from '@/services/diagnostics/playbackDebugLog';

const UPDATE_INTERVAL_MS = 32; // ~30Hz sensor sampling, plenty smooth with smoothing
const FOLLOW = 0.85;
const RECENTRE = 0.018;
const SMOOTH = 0.22;

export interface RecapDeviceTilt {
  /** Rotation around X axis (degrees), clamped to [-maxDegrees, maxDegrees]. */
  rotationX: SharedValue<number>;
  /** Rotation around Y axis (degrees), clamped to [-maxDegrees, maxDegrees]. */
  rotationY: SharedValue<number>;
}

function wrapDegrees(deg: number): number {
  let x = deg % 360;
  if (x > 180) x -= 360;
  if (x < -180) x += 360;
  return x;
}

export function useRecapDeviceTilt(
  enabled: boolean = true,
  maxDegrees: number = 12
): RecapDeviceTilt {
  const rotationX = useSharedValue(0);
  const rotationY = useSharedValue(0);

  useEffect(() => {
    if (!enabled || Platform.OS === 'web') {
      rotationX.value = 0;
      rotationY.value = 0;
      return;
    }

    let disposed = false;
    let subscription: { remove: () => void } | null = null;
    let restBeta = Number.NaN;
    let restGamma = Number.NaN;

    const stopListening = () => {
      if (subscription) {
        try {
          subscription.remove();
        } catch {
          // Ignore sensor teardown errors
        }
        subscription = null;
      }
      rotationX.value = 0;
      rotationY.value = 0;
    };

    const startListening = async () => {
      if (disposed || subscription) return;
      try {
        const available = await DeviceMotion.isAvailableAsync();
        logPlaybackDebug('RECAP', `DeviceMotion available=${available}`);
        if (!available || disposed || AppState.currentState !== 'active') return;
        DeviceMotion.setUpdateInterval(UPDATE_INTERVAL_MS);
        restBeta = Number.NaN;
        restGamma = Number.NaN;
        subscription = DeviceMotion.addListener((event) => {
          const rot = event.rotation;
          if (!rot) return;
          const betaDeg = (rot.beta * 180) / Math.PI;
          const gammaDeg = (rot.gamma * 180) / Math.PI;
          if (!Number.isFinite(betaDeg) || !Number.isFinite(gammaDeg)) return;

          if (Number.isNaN(restBeta) || Number.isNaN(restGamma)) {
            restBeta = betaDeg;
            restGamma = gammaDeg;
          }

          const dBeta = wrapDegrees(betaDeg - restBeta);
          const dGamma = wrapDegrees(gammaDeg - restGamma);
          restBeta = wrapDegrees(restBeta + dBeta * RECENTRE);
          restGamma = wrapDegrees(restGamma + dGamma * RECENTRE);

          const targetX = Math.max(-maxDegrees, Math.min(maxDegrees, -dBeta * FOLLOW));
          const targetY = Math.max(-maxDegrees, Math.min(maxDegrees, dGamma * FOLLOW));

          rotationX.value += (targetX - rotationX.value) * SMOOTH;
          rotationY.value += (targetY - rotationY.value) * SMOOTH;
        });
      } catch (err) {
        logPlaybackDebug(
          'RECAP',
          'DeviceMotion unavailable',
          err instanceof Error ? err.message : String(err)
        );
      }
    };

    void startListening();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void startListening();
      } else {
        stopListening();
      }
    });

    return () => {
      disposed = true;
      appStateSub.remove();
      stopListening();
    };
  }, [enabled, maxDegrees, rotationX, rotationY]);

  return { rotationX, rotationY };
}
