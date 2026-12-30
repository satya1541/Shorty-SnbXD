/**
 * Battery-smart Skia 4-color warped liquid shader layer for the Full Player.
 * Ported from YumaPlayer `ui/player/ambient/AgslShader.kt` + `AmbientBackdrop.kt`.
 *
 * Uses all 4 pause guards so it consumes 0% GPU/CPU when not actively watching:
 * 1. App in background (`AppState !== 'active'`)
 * 2. Full player collapsed (`!isExpanded`)
 * 3. Playback paused (`!isPlaying`)
 * 4. Reduce Motion enabled (`reduceMotion`)
 */

import {
  Canvas as SkiaCanvas,
  Fill as SkiaFill,
  Shader as SkiaShader,
  Skia,
} from '@shopify/react-native-skia';
import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import {
  Easing,
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import {
  buildRecapPaletteFromUrl,
  FALLBACK_RECAP_PALETTE,
  getCachedRecapPalette,
  type RecapPalette,
} from '@/components/recap/recapPalette';
import { hexToRgb } from '@/theme/palette';

const AMBIENT_SKSL = `
uniform float2 resolution;
uniform float time;
uniform float2 a;
uniform float2 b;
uniform float2 c;
uniform float2 d;
uniform float3 c0;
uniform float3 c1;
uniform float3 c2;
uniform float3 c3;

float weight(float2 p, float2 q) {
  float2 v = p - q;
  float w = 1.0 / (0.03 + dot(v, v) * 2.4);
  return w * w;
}

half4 main(float2 fragCoord) {
  float2 p = fragCoord / max(resolution.x, 1.0);
  p += 0.06 * float2(sin(p.y * 3.1 + time * 1.9), cos(p.x * 2.7 - time * 1.6));
  float wa = weight(p, a);
  float wb = weight(p, b);
  float wc = weight(p, c);
  float wd = weight(p, d);
  float3 col = (c0 * wa + c1 * wb + c2 * wc + c3 * wd) / (wa + wb + wc + wd);
  float n = fract(sin(dot(fragCoord, float2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 255.0;
  return half4(half3(col), 1.0);
}
`;

let cachedEffect: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
function getAmbientEffect() {
  if (Platform.OS === 'web') return null;
  if (cachedEffect === undefined) {
    try {
      cachedEffect = Skia.RuntimeEffect.Make(AMBIENT_SKSL);
    } catch {
      cachedEffect = null;
    }
  }
  return cachedEffect;
}

function rgbNorm(hex: string): readonly [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

export interface YumaSkiaAmbientLayerProps {
  artworkUrl?: string | null;
  isExpanded: boolean;
  isPlaying: boolean;
  reduceMotion: boolean;
  opacity?: number;
}

export const YumaSkiaAmbientLayer = React.memo(function YumaSkiaAmbientLayer({
  artworkUrl,
  isExpanded,
  isPlaying,
  reduceMotion,
  opacity = 0.42,
}: YumaSkiaAmbientLayerProps) {
  const effect = useMemo(() => getAmbientEffect(), []);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [palette, setPalette] = useState<RecapPalette>(() =>
    artworkUrl ? getCachedRecapPalette(artworkUrl) : FALLBACK_RECAP_PALETTE
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setIsAppActive(next === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Refresh cover-derived 4-stop palette lazily when player is expanded
  useEffect(() => {
    if (!isExpanded || !artworkUrl) return;
    let cancelled = false;
    const cached = getCachedRecapPalette(artworkUrl);
    setPalette(cached);
    void buildRecapPaletteFromUrl(artworkUrl)
      .then((next) => {
        if (!cancelled) setPalette(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [artworkUrl, isExpanded]);

  const clockSV = useSharedValue(0);
  const shouldAnimate = isAppActive && isExpanded && isPlaying && !reduceMotion;

  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(clockSV);
      return;
    }
    clockSV.value = 0;
    clockSV.value = withRepeat(
      withTiming(1, { duration: 18000, easing: Easing.inOut(Easing.sin) }),
      -1,
      true
    );
    return () => {
      cancelAnimation(clockSV);
    };
  }, [clockSV, shouldAnimate]);

  const colorVecs = useMemo(
    () => ({
      c0: rgbNorm(palette.c0),
      c1: rgbNorm(palette.c1),
      c2: rgbNorm(palette.c2),
      c3: rgbNorm(palette.c3),
    }),
    [palette.c0, palette.c1, palette.c2, palette.c3]
  );

  const uniforms = useDerivedValue(() => {
    const w = Math.max(size.w, 1);
    const h = Math.max(size.h, 1);
    const aspect = h / w;
    const t = clockSV.value * Math.PI * 2;
    return {
      resolution: [w, h] as const,
      time: t * 0.2,
      a: [
        0.16 + 0.28 * Math.sin(t * 0.85),
        aspect * (0.2 + 0.14 * Math.cos(t * 0.65)),
      ] as const,
      b: [
        0.84 + 0.2 * Math.cos(t * 0.75 + 1.3),
        aspect * (0.4 + 0.18 * Math.sin(t * 0.55 + 2.1)),
      ] as const,
      c: [
        0.24 + 0.26 * Math.cos(t * 0.5 + 3.2),
        aspect * (0.72 + 0.14 * Math.sin(t * 0.8 + 0.7)),
      ] as const,
      d: [
        0.78 + 0.2 * Math.sin(t * 0.7 + 4.1),
        aspect * (0.92 + 0.1 * Math.cos(t * 0.9)),
      ] as const,
      c0: colorVecs.c0,
      c1: colorVecs.c1,
      c2: colorVecs.c2,
      c3: colorVecs.c3,
    };
  }, [colorVecs, size.h, size.w]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0 && (width !== size.w || height !== size.h)) {
      setSize({ w: width, h: height });
    }
  };

  if (!effect || !isExpanded) return null;

  return (
    <View
      pointerEvents="none"
      onLayout={handleLayout}
      style={[StyleSheet.absoluteFill, { opacity }]}
    >
      {size.w > 0 && size.h > 0 ? (
        <SkiaCanvas style={StyleSheet.absoluteFill}>
          <SkiaFill>
            <SkiaShader source={effect} uniforms={uniforms} />
          </SkiaFill>
        </SkiaCanvas>
      ) : null}
    </View>
  );
});
