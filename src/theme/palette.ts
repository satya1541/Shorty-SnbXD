/**
 * YumaPlayer YDS 2.2 dynamic color system & palette generator.
 * Ports Theme.kt / YumaTheme.kt charcoal surfaces, pastel rose defaults,
 * OLED pure-black mode, light matte mode, HCT-inspired pastelization via lerpHex,
 * WCAG contrast text selection, and deterministic cover color extraction.
 */

import type { YumaPalette } from '@/types/music';

export const DEFAULT_ACCENT_HEX = '#F6B0BB';
export const FALLBACK_SEED_HEX = '#ED5564';

const DARK_BG = '#141416';
const DARK_SURFACE = '#1C1C20';
const DARK_SURFACE_HIGH = '#242429';
const DARK_SURFACE_HIGHEST = '#2C2C32';

const PURE_BLACK_BG = '#000000';
const PURE_BLACK_BASE = '#050505';
const PURE_BLACK_SURFACE = '#101012';
const PURE_BLACK_HIGH = '#1A1A1E';
const PURE_BLACK_HIGHEST = '#222227';

const LIGHT_MATTE_BASE = '#F1F1EF';
const LIGHT_FILL_BASE = '#E6E6E4';
const LIGHT_BORDER_BASE = '#C8CDD4';

const ERROR_DARK = '#F28B82';
const ERROR_LIGHT = '#B3261E';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

export interface BuildYumaPaletteOptions {
  isDark: boolean;
  pureBlack?: boolean;
  seedHex?: string | null;
  extractedColors?: {
    primary?: string | null;
    secondary?: string | null;
    tertiary?: string | null;
  } | null;
}

const HEX_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_RE =
  /^rgba?\(\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)(?:\s*,\s*[0-9]+(?:\.[0-9]+)?)?\s*\)$/i;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeHex(hex: string | null | undefined, fallback = FALLBACK_SEED_HEX): string {
  if (!hex) return fallback;
  const trimmed = hex.trim();
  const match = HEX_RE.exec(trimmed);
  if (!match) return fallback;
  let body = match[1];
  if (body.length === 3) {
    body = `${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`;
  } else if (body.length === 8) {
    // Strip alpha channel from ARGB (#AARRGGBB)
    body = body.slice(2);
  }
  return `#${body.toUpperCase()}`;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toByte = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

export function hexToRgba(input: string, alpha: number): string {
  const a = clamp(alpha, 0, 1);
  const trimmed = input?.trim() ?? '';
  const rgbMatch = RGB_RE.exec(trimmed);
  if (rgbMatch) {
    const r = Math.round(clamp(Number(rgbMatch[1]), 0, 255));
    const g = Math.round(clamp(Number(rgbMatch[2]), 0, 255));
    const b = Math.round(clamp(Number(rgbMatch[3]), 0, 255));
    return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
  }
  const { r, g, b } = hexToRgb(trimmed);
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

export function lerpHex(a: string, b: string, t: number): string {
  const factor = clamp(t, 0, 1);
  const c1 = hexToRgb(a);
  const c2 = hexToRgb(b);
  return rgbToHex({
    r: c1.r + (c2.r - c1.r) * factor,
    g: c1.g + (c2.g - c1.g) * factor,
    b: c1.b + (c2.b - c1.b) * factor,
  });
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return { h: (h / 6) * 360, s, l };
}

export function hslToHex({ h, s, l }: HslColor): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hue < 60) {
    rn = c;
    gn = x;
  } else if (hue < 120) {
    rn = x;
    gn = c;
  } else if (hue < 180) {
    gn = c;
    bn = x;
  } else if (hue < 240) {
    gn = x;
    bn = c;
  } else if (hue < 300) {
    rn = x;
    bn = c;
  } else {
    rn = c;
    bn = x;
  }
  return rgbToHex({
    r: (rn + m) * 255,
    g: (gn + m) * 255,
    b: (bn + m) * 255,
  });
}

function rotateHue(hex: string, degrees: number, satScale = 1, lightTarget?: number): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  return hslToHex({
    h: (hsl.h + degrees) % 360,
    s: clamp(hsl.s * satScale, 0.16, 0.78),
    l: lightTarget !== undefined ? clamp(lightTarget, 0.18, 0.88) : hsl.l,
  });
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickContrastText(
  backgroundHex: string,
  darkText = '#141416',
  lightText = '#F7F7F9'
): string {
  return contrastRatio(lightText, backgroundHex) >= contrastRatio(darkText, backgroundHex)
    ? lightText
    : darkText;
}

/**
 * HCT-inspired pastelization so saturated cover colors stay calm and readable
 * in dark mode while retaining vivid identity in light mode.
 */
function pastelizeSeed(seedHex: string, isDark: boolean): string {
  const normalized = normalizeHex(seedHex, DEFAULT_ACCENT_HEX);
  if (normalized === DEFAULT_ACCENT_HEX && isDark) {
    return DEFAULT_ACCENT_HEX;
  }
  const hsl = rgbToHsl(hexToRgb(normalized));
  if (isDark) {
    const soft = hslToHex({
      h: hsl.h,
      s: clamp(hsl.s, 0.28, 0.72),
      l: clamp(hsl.l, 0.66, 0.8),
    });
    return lerpHex(soft, '#FFFFFF', 0.14);
  }
  const rich = hslToHex({
    h: hsl.h,
    s: clamp(hsl.s, 0.36, 0.78),
    l: clamp(hsl.l, 0.34, 0.48),
  });
  return lerpHex(rich, '#000000', 0.08);
}

export function buildYumaPalette(opts: BuildYumaPaletteOptions): YumaPalette {
  const { isDark, pureBlack = false, seedHex, extractedColors } = opts;
  const rawSeed = normalizeHex(
    extractedColors?.primary ?? seedHex ?? DEFAULT_ACCENT_HEX,
    FALLBACK_SEED_HEX
  );
  const primary = pastelizeSeed(rawSeed, isDark);
  const secondary = extractedColors?.secondary
    ? pastelizeSeed(extractedColors.secondary, isDark)
    : rotateHue(primary, 32, 0.88, isDark ? 0.74 : 0.42);
  const tertiary = extractedColors?.tertiary
    ? pastelizeSeed(extractedColors.tertiary, isDark)
    : rotateHue(primary, -36, 0.82, isDark ? 0.76 : 0.44);

  if (isDark) {
    const background = pureBlack ? PURE_BLACK_BG : DARK_BG;
    const surfaceContainerLowest = pureBlack ? PURE_BLACK_BASE : DARK_BG;
    const surface = pureBlack ? PURE_BLACK_SURFACE : lerpHex(DARK_SURFACE, primary, 0.04);
    const surfaceContainer = pureBlack
      ? lerpHex(PURE_BLACK_SURFACE, primary, 0.05)
      : lerpHex(DARK_SURFACE, primary, 0.06);
    const surfaceContainerHigh = pureBlack
      ? lerpHex(PURE_BLACK_HIGH, primary, 0.09)
      : lerpHex(DARK_SURFACE_HIGH, primary, 0.08);
    const surfaceContainerHighest = pureBlack
      ? lerpHex(PURE_BLACK_HIGHEST, primary, 0.1)
      : lerpHex(DARK_SURFACE_HIGHEST, primary, 0.1);

    const primaryContainer = lerpHex(surfaceContainerHigh, primary, 0.24);
    const onPrimary = pickContrastText(primary, '#141416', '#FFFFFF');
    const onPrimaryContainer = pickContrastText(primaryContainer, '#141416', '#F8F6F7');

    const matteFillBase = pureBlack ? PURE_BLACK_BASE : DARK_SURFACE;
    const matteFill = lerpHex(matteFillBase, primary, pureBlack ? 0.1 : 0.08);
    const outlineBase = pureBlack ? '#28282E' : '#4A4A54';
    const outline = lerpHex(outlineBase, primary, 0.22);
    const outlineVariant = lerpHex(pureBlack ? '#19191E' : '#32323A', primary, 0.3);

    const glassBackground = hexToRgba(matteFill, pureBlack ? 0.72 : 0.68);
    const glassBorder = hexToRgba(lerpHex('#FFFFFF', primary, 0.35), pureBlack ? 0.18 : 0.22);

    const gradTop = lerpHex(pureBlack ? '#08080A' : '#18181C', primary, pureBlack ? 0.28 : 0.34);
    const gradMid = lerpHex(background, secondary, pureBlack ? 0.14 : 0.18);
    const gradBottom = background;

    return {
      isDark: true,
      pureBlack,
      primary,
      onPrimary,
      primaryContainer,
      onPrimaryContainer,
      secondary,
      tertiary,
      background,
      surface,
      surfaceContainer,
      surfaceContainerHigh,
      surfaceContainerHighest,
      surfaceContainerLowest,
      onSurface: '#F3F2F5',
      onSurfaceVariant: 'rgba(243, 242, 245, 0.65)',
      outline,
      outlineVariant,
      glassBackground,
      glassBorder,
      scrim: 'rgba(0, 0, 0, 0.55)',
      error: ERROR_DARK,
      gradientStops: [gradTop, gradMid, gradBottom],
    };
  }

  // Light matte mode matching YumaTheme.kt
  const matteSurface = lerpHex(LIGHT_MATTE_BASE, primary, 0.09);
  const matteFill = lerpHex(LIGHT_FILL_BASE, primary, 0.1);
  const matteBorder = lerpHex(LIGHT_BORDER_BASE, primary, 0.35);
  const surfaceContainerHigh = lerpHex('#FFFFFF', primary, 0.06);
  const surfaceContainerHighest = lerpHex('#ECECEE', primary, 0.08);
  const primaryContainer = lerpHex('#FFFFFF', primary, 0.22);
  const onPrimary = pickContrastText(primary, '#141416', '#FFFFFF');
  const onPrimaryContainer = pickContrastText(primaryContainer, '#141416', '#FFFFFF');

  const gradTop = lerpHex('#FFFFFF', primary, 0.24);
  const gradMid = lerpHex(matteSurface, secondary, 0.12);
  const gradBottom = matteSurface;

  return {
    isDark: false,
    pureBlack: false,
    primary,
    onPrimary,
    primaryContainer,
    onPrimaryContainer,
    secondary,
    tertiary,
    background: matteSurface,
    surface: matteSurface,
    surfaceContainer: matteFill,
    surfaceContainerHigh,
    surfaceContainerHighest,
    surfaceContainerLowest: '#FFFFFF',
    onSurface: '#17171B',
    onSurfaceVariant: 'rgba(23, 23, 27, 0.65)',
    outline: lerpHex('#8F939D', primary, 0.22),
    outlineVariant: matteBorder,
    glassBackground: hexToRgba(matteFill, 0.8),
    glassBorder: hexToRgba(matteBorder, 0.72),
    scrim: 'rgba(10, 10, 14, 0.42)',
    error: ERROR_LIGHT,
    gradientStops: [gradTop, gradMid, gradBottom],
  };
}

// ---------------------------------------------------------------------------
// Artwork dominant color extraction with in-memory LRU cache
// ---------------------------------------------------------------------------

const MAX_COLOR_CACHE = 128;
const colorCache = new Map<string, string>();

const CURATED_FALLBACK_SWATCHES = [
  '#F6B0BB', // Yuma pastel rose
  '#89B4FA', // Periwinkle sky
  '#A6E3A1', // Sage mint
  '#F9E2AF', // Warm butter
  '#CBA6F7', // Soft lavender
  '#FAB387', // Apricot peach
  '#94E2D5', // Seafoam teal
  '#F38BA8', // Coral blush
  '#74C7EC', // Glacier cyan
  '#EBA0AC', // Dusty flamingo
  '#B4BEFE', // Iris mist
  '#F5C2E7', // Orchid pink
] as const;

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function deterministicColorFromUrl(imageUrl: string): string {
  const hash = hashString(imageUrl);
  const base = CURATED_FALLBACK_SWATCHES[hash % CURATED_FALLBACK_SWATCHES.length];
  // Slight hue nudge so two different covers mapping to the same swatch still vary
  const nudge = ((hash >> 8) % 21) - 10;
  return rotateHue(base, nudge, 1, 0.74);
}

function setCachedColor(key: string, color: string): void {
  if (colorCache.size >= MAX_COLOR_CACHE) {
    const oldest = colorCache.keys().next().value;
    if (oldest !== undefined) colorCache.delete(oldest);
  }
  colorCache.set(key, color);
}

interface ShortyNativePaletteModule {
  extractArtworkColors?: (
    uri: string
  ) => Promise<{ vibrant?: string; dominant?: string; muted?: string } | string | null>;
}

async function tryNativeColorExtraction(imageUrl: string): Promise<string | null> {
  try {
    const expoGlobal = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo;
    const native = expoGlobal?.modules?.ShortyNative as ShortyNativePaletteModule | undefined;
    if (!native || typeof native.extractArtworkColors !== 'function') return null;
    const result = await native.extractArtworkColors(imageUrl);
    if (!result) return null;
    if (typeof result === 'string') return normalizeHex(result, FALLBACK_SEED_HEX);
    const picked = result.vibrant ?? result.dominant ?? result.muted;
    return picked ? normalizeHex(picked, FALLBACK_SEED_HEX) : null;
  } catch {
    return null;
  }
}

/**
 * Extracts a harmonious dominant color hex from an artwork URL.
 * Uses native `shorty-native` palette extraction when available, otherwise falls
 * back to a deterministic cached color hash so dynamic cover theming works in
 * Expo Go and Web without crashing.
 */
export async function extractDominantColor(imageUrl: string): Promise<string | null> {
  const key = imageUrl.trim();
  if (!key) return null;

  const cached = colorCache.get(key);
  if (cached) {
    // Refresh recency for LRU
    colorCache.delete(key);
    colorCache.set(key, cached);
    return cached;
  }

  const nativeHex = await tryNativeColorExtraction(key);
  const resolved = nativeHex ?? deterministicColorFromUrl(key);
  setCachedColor(key, resolved);
  return resolved;
}

export function clearColorExtractionCache(): void {
  colorCache.clear();
}
