import type { MusicSource, SponsorCategory, Track } from '@/types/music';

/** Formats seconds as `m:ss` (or `h:mm:ss` when >= 1 hour). */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const paddedSecs = secs.toString().padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${paddedSecs}`;
  }
  return `${mins}:${paddedSecs}`;
}

/** Formats signed millisecond offset as e.g. `+0.5s`, `-1.0s`, `0.0s`. */
export function formatOffsetSeconds(offsetMs: number): string {
  const sec = offsetMs / 1000;
  const abs = Math.abs(sec);
  const formatted = Number.isInteger(abs) ? `${abs}.0` : abs.toFixed(1);
  if (sec > 0.01) return `+${formatted}s`;
  if (sec < -0.01) return `-${formatted}s`;
  return '0.0s';
}

export interface QualityBadgeInfo {
  label: string;
  accent: boolean;
}

/** Computes a compact YDS source/quality badge (`FLAC` / `AAC` / `MP3` / `320k` / `YT OPUS` / `LOCAL`). */
export function getQualityBadge(
  source: MusicSource | null | undefined,
  track: Track | null | undefined,
  codec?: string | null
): QualityBadgeInfo {
  const resolved = source ?? track?.source ?? 'youtube';
  if (resolved === 'flac') {
    const normalizedCodec = codec?.toLowerCase() ?? '';
    if (normalizedCodec.includes('flac')) {
      return { label: 'FLAC', accent: true };
    }
    if (normalizedCodec.includes('aac')) {
      return { label: 'AAC', accent: false };
    }
    if (normalizedCodec.includes('mp3')) {
      return { label: 'MP3', accent: false };
    }
    if (normalizedCodec.includes('opus')) {
      return { label: 'OPUS', accent: false };
    }
    return { label: 'AUDIO', accent: false };
  }
  if (resolved === 'local' || track?.isLocal) {
    return { label: 'LOCAL', accent: false };
  }
  if (resolved === 'jiosaavn') {
    const kbps = track?.bitrate;
    return { label: kbps && kbps > 0 ? `${kbps}k` : 'AAC', accent: Boolean(kbps && kbps >= 256) };
  }
  return { label: 'YT OPUS', accent: false };
}

/** Human-friendly label for SponsorBlock categories. */
export function getSponsorCategoryLabel(category: SponsorCategory): string {
  switch (category) {
    case 'sponsor':
      return 'Sponsor';
    case 'intro':
      return 'Intro';
    case 'outro':
      return 'Outro';
    case 'selfpromo':
      return 'Self-Promo';
    case 'music_offtopic':
      return 'Non-Music';
  }
}

/** Builds a clean share string for a track. */
export function buildTrackShareText(track: Track): string {
  const base = `${track.title} — ${track.artist}`;
  if (track.youtubeId) {
    return `${base}\nhttps://music.youtube.com/watch?v=${track.youtubeId}`;
  }
  if (track.source === 'youtube' && track.id) {
    return `${base}\nhttps://music.youtube.com/watch?v=${track.id}`;
  }
  return base;
}

/** Clamps a numeric value inside [min, max]. */
export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
