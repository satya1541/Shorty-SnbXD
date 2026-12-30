/**
 * Dynamic per-slide color palette derivation for Shorty Recap.
 *
 * Uses existing color utilities from `@/theme/palette` to transform any
 * artwork URL into 4 dark, readable HSL-tuned stops (lightness 0.16..0.34,
 * clamped saturation, gentle hue shifts per stop) plus a vibrant accent and
 * high-contrast text colors — cached in memory for zero-jank slide transitions.
 */

import {
  extractDominantColor,
  hexToRgb,
  hslToHex,
  rgbToHex,
  rgbToHsl,
} from '@/theme/palette';

export interface RecapPalette {
  /** Deep primary backdrop stop (top-left / hero wash). */
  c0: string;
  /** Secondary shifted stop (mid-glow / gradient corner). */
  c1: string;
  /** Tertiary moody stop (opposite hue drift for ambient depth). */
  c2: string;
  /** Deepest anchor stop (bottom / vignette base). */
  c3: string;
  /** Brightened accent for chips, progress bars, and highlights. */
  accent: string;
  /** High-contrast foreground colors: [primary, accentSoft, muted]. */
  textColors: readonly [string, string, string];
}

/** Rich dark warm crimson inspired by YumaPlayer Recap. */
export const FALLBACK_RECAP_PALETTE: RecapPalette = {
  c0: '#3D1220',
  c1: '#591A2E',
  c2: '#2B1124',
  c3: '#14080E',
  accent: '#FF7A94',
  textColors: ['#FFF5F7', '#F6B0BB', 'rgba(255, 245, 247, 0.72)'],
};

const MAX_PALETTE_CACHE = 64;
const paletteCache = new Map<string, RecapPalette>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function wrapHue(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function hslToNormalizedHex(h: number, s: number, l: number): string {
  // Round-trip through hexToRgb -> rgbToHex using @/theme/palette helpers
  // to keep consistent uppercase 6-digit hex formatting.
  return rgbToHex(hexToRgb(hslToHex({ h: wrapHue(h), s: clamp(s, 0, 1), l: clamp(l, 0, 1) })));
}

function setCachedPalette(key: string, palette: RecapPalette): void {
  if (paletteCache.has(key)) {
    paletteCache.delete(key);
  } else if (paletteCache.size >= MAX_PALETTE_CACHE) {
    const oldest = paletteCache.keys().next().value;
    if (oldest !== undefined) paletteCache.delete(oldest);
  }
  paletteCache.set(key, palette);
}

/**
 * Synchronously derives a dark, readable `RecapPalette` from any seed hex color.
 */
export function buildRecapPaletteFromHex(seedHex: string): RecapPalette {
  const { h, s } = rgbToHsl(hexToRgb(seedHex));

  // Keep saturation rich without neon clipping on OLED panels
  const baseSat = clamp(s * 0.85, 0.34, 0.68);

  const c0 = hslToNormalizedHex(h, baseSat, 0.24);
  const c1 = hslToNormalizedHex(h + 24, clamp(baseSat * 1.05, 0.38, 0.72), 0.32);
  const c2 = hslToNormalizedHex(h - 28, clamp(baseSat * 0.9, 0.3, 0.62), 0.2);
  const c3 = hslToNormalizedHex(h - 8, clamp(baseSat * 0.72, 0.22, 0.48), 0.16);

  const accent = hslToNormalizedHex(h + 4, clamp(baseSat * 1.15, 0.58, 0.86), 0.74);
  const softText = hslToNormalizedHex(h + 2, clamp(baseSat * 0.8, 0.42, 0.72), 0.86);

  return {
    c0,
    c1,
    c2,
    c3,
    accent,
    textColors: ['#FFF8F9', softText, 'rgba(255, 248, 249, 0.72)'],
  };
}

/**
 * Returns the cached `RecapPalette` for `url` if already derived, or
 * `FALLBACK_RECAP_PALETTE` synchronously (useful for immediate first render).
 */
export function getCachedRecapPalette(url: string | null | undefined): RecapPalette {
  const key = url?.trim();
  if (!key) return FALLBACK_RECAP_PALETTE;
  const cached = paletteCache.get(key);
  if (!cached) return FALLBACK_RECAP_PALETTE;
  // Refresh LRU recency
  paletteCache.delete(key);
  paletteCache.set(key, cached);
  return cached;
}

/**
 * Extracts dominant color from `url` via `extractDominantColor` and derives a
 * cached dark `RecapPalette`. Falls back gracefully to `FALLBACK_RECAP_PALETTE`.
 */
export async function buildRecapPaletteFromUrl(
  url: string | null | undefined
): Promise<RecapPalette> {
  const key = url?.trim();
  if (!key) return FALLBACK_RECAP_PALETTE;

  const cached = paletteCache.get(key);
  if (cached) {
    paletteCache.delete(key);
    paletteCache.set(key, cached);
    return cached;
  }

  try {
    const dominantHex = await extractDominantColor(key);
    if (!dominantHex) return FALLBACK_RECAP_PALETTE;
    const derived = buildRecapPaletteFromHex(dominantHex);
    setCachedPalette(key, derived);
    return derived;
  } catch {
    return FALLBACK_RECAP_PALETTE;
  }
}

export function clearRecapPaletteCache(): void {
  paletteCache.clear();
}
