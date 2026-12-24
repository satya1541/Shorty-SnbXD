import type { MusicSource, Track } from '@/types/music';

/**
 * Formats seconds into `M:SS` or `H:MM:SS`.
 */
export function formatDuration(durationSec?: number | null): string {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) {
    return '--:--';
  }
  const total = Math.floor(durationSec);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const paddedSecs = secs < 10 ? `0${secs}` : String(secs);
  if (hours > 0) {
    const paddedMins = mins < 10 ? `0${mins}` : String(mins);
    return `${hours}:${paddedMins}:${paddedSecs}`;
  }
  return `${mins}:${paddedSecs}`;
}

export interface SourceBadgeMeta {
  label: string;
  tint: string;
}

/**
 * Compact badge label & accent tint for track origin.
 */
export function getSourceBadgeMeta(source: MusicSource, fallbackAccent: string): SourceBadgeMeta {
  switch (source) {
    case 'flac':
      return { label: 'FLAC', tint: '#5AE4A8' };
    case 'jiosaavn':
      return { label: 'S', tint: '#46D49B' };
    case 'local':
      return { label: 'L', tint: '#F6B868' };
    case 'youtube':
    default:
      return { label: 'YT', tint: fallbackAccent };
  }
}

export function getTrackDisplayArtist(track: Track): string {
  if (track.artist && track.artist.trim().length > 0) return track.artist.trim();
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    const joined = track.artists.map((a) => a.name).filter(Boolean).join(', ');
    if (joined.length > 0) return joined;
  }
  return 'Unknown Artist';
}
