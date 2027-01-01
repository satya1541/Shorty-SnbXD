/**
 * Shared domain contracts for Shorty (Expo SDK 58).
 * Inspired by YumaPlayer (YDS 2.2), Shorty (SDK 57), and Sonorus.
 */

export type MusicSource = 'youtube' | 'jiosaavn' | 'flac' | 'local';

export type StreamingQuality = 'low' | 'medium' | 'high' | 'very_high' | 'lossless';

export type RepeatMode = 'off' | 'all' | 'one';

export type QuickPicksMode = 'quick_picks' | 'last_listen' | 'dont_show';

export type QuickPicksDisplayMode = 'carousel' | 'card' | 'list';

export type SplashShape = 'constellation' | 'alternate' | 'minimal';

export type DefaultOpenTab = 'home' | 'search' | 'library';

export type HomeBackgroundStyle =
  | 'solid'
  | 'mesh'
  | 'lava'
  | 'particles'
  | 'aurora';

export type ScrubberStyle = 'stardust' | 'elastic' | 'squiggly' | 'hairline';

export type ThemeMode = 'dark' | 'light' | 'system';

export interface ArtistRef {
  id: string;
  name: string;
  source?: MusicSource;
  thumbnailUrl?: string | null;
}

export interface Track {
  id: string;
  title: string;
  artists: ArtistRef[];
  /** Convenience display string computed from artists. */
  artist: string;
  albumId?: string | null;
  albumName?: string | null;
  durationSec: number;
  thumbnailUrl?: string | null;
  explicit?: boolean;
  isMusicVideo?: boolean;
  isLocal?: boolean;
  localUri?: string | null;
  source: MusicSource;
  /** Underlying YouTube videoId if cross-matched from JioSaavn/FLAC/local. */
  youtubeId?: string | null;
  /** Underlying JioSaavn song id if available. */
  saavnId?: string | null;
  isrc?: string | null;
  bitrate?: number | null;
  year?: number | null;
  liked?: boolean;
  disliked?: boolean;
  inLibrary?: boolean;
  totalPlayTimeMs?: number;
  likedAt?: number | null;
  /** Queue metadata: true when inserted via Play Next / Add to Queue by user. */
  userQueued?: boolean;
  /** Queue metadata: true when appended by Infinite Automix. */
  autoAdded?: boolean;
}

export interface Album {
  id: string;
  title: string;
  artists: ArtistRef[];
  artist: string;
  year?: number | null;
  songCount?: number;
  thumbnailUrl?: string | null;
  source: MusicSource;
  browseId?: string | null;
  playlistId?: string | null;
  songs?: Track[];
}

export interface Artist {
  id: string;
  name: string;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  description?: string | null;
  subscriberCount?: string | null;
  source: MusicSource;
  blocked?: boolean;
  topSongs?: Track[];
  albums?: Album[];
  singles?: Album[];
  relatedArtists?: ArtistRef[];
}

export interface Playlist {
  id: string;
  name: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  songCount?: number;
  author?: string | null;
  isLocal?: boolean;
  source: MusicSource | 'custom';
  browseId?: string | null;
  songs?: Track[];
  createdAt?: number;
  updatedAt?: number;
}

export interface WatchEndpoint {
  videoId?: string | null;
  playlistId?: string | null;
  playlistSetVideoId?: string | null;
  index?: number | null;
  params?: string | null;
}

export interface BrowseEndpoint {
  browseId: string;
  params?: string | null;
}

export interface NextResult {
  title?: string | null;
  items: Track[];
  currentIndex?: number | null;
  lyricsEndpoint?: BrowseEndpoint | null;
  relatedEndpoint?: BrowseEndpoint | null;
  continuation?: string | null;
  endpoint: WatchEndpoint;
}

export interface RelatedPage {
  songs: Track[];
  albums: Album[];
  artists: ArtistRef[];
  playlists: Playlist[];
}

export interface HomeChip {
  title: string;
  params: string;
  selected?: boolean;
}

export type HomeShelfItem =
  | { kind: 'track'; data: Track }
  | { kind: 'album'; data: Album }
  | { kind: 'artist'; data: ArtistRef }
  | { kind: 'playlist'; data: Playlist };

export interface HomeShelf {
  id: string;
  title: string;
  subtitle?: string | null;
  items: HomeShelfItem[];
  layout?: 'carousel' | 'grid' | 'hero' | 'framed';
}

export interface SimilarRecommendation {
  seedId: string;
  seedTitle: string;
  seedType: 'artist' | 'song';
  seedThumbnail?: string | null;
  items: HomeShelfItem[];
}

export interface StreamResult {
  url: string;
  source: MusicSource;
  mimeType?: string;
  codec?: string;
  bitrateKbps?: number;
  sampleRate?: number;
  durationSec?: number;
  headers?: Record<string, string>;
  expiresAt?: number;
  isHls?: boolean;
  videoUrl?: string | null;
}

export interface LyricWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LyricLine {
  id: string;
  timeMs: number;
  endMs?: number;
  text: string;
  words?: LyricWord[];
  romanized?: string;
  translated?: string;
  isBackground?: boolean;
}

export type LyricsProviderId =
  | 'lrcred'
  | 'betterlyrics'
  | 'youlyplus'
  | 'lrclib'
  | 'kugou'
  | 'simpmusic'
  | 'unison'
  | 'youtube'
  | 'custom';

export interface LyricsData {
  trackId: string;
  provider: LyricsProviderId;
  synced: boolean;
  wordSynced: boolean;
  lines: LyricLine[];
  plainText?: string;
  offsetMs?: number;
  fetchedAt: number;
}

export interface CanvasResult {
  trackId: string;
  url: string;
  provider: 'spotify' | 'archivetune' | 'apple' | 'tidal';
  aspectRatio?: number;
  isVideo: boolean;
}

export type SponsorCategory =
  | 'music_offtopic'
  | 'intro'
  | 'outro'
  | 'sponsor'
  | 'selfpromo';

export interface SponsorSegment {
  uuid: string;
  startSec: number;
  endSec: number;
  category: SponsorCategory;
}

export type FlacProviderId = 'monochrome' | 'qobuz' | 'addon';

export interface EqBand {
  frequencyHz: number;
  gainDb: number;
  q: number;
}

export type AcousticPresetId =
  | 'flat'
  | 'bass-punch'
  | 'vocal-clarity'
  | 'cinema-spatial'
  | 'lofi-warmth'
  | 'pop'
  | 'rock'
  | 'romantic';

export type AudioPassMode =
  | 'song_rate'
  | 'bit_perfect'
  | 'exclusive_usb'
  | 'exclusive_dac'
  | 'direct_usb';

export interface AudioLabSettings {
  eqEnabled: boolean;
  presetId: AcousticPresetId;
  bands: EqBand[];
  bassBoost: number; // 0..1000
  virtualizer: number; // 0..1000
  eightDEnabled: boolean;
  eightDSpeed: number; // 0.1..2.0
  reverbEnabled: boolean;
  reverbWet: number; // 0..1
  spatialEnabled: boolean;
  stageEnabled: boolean;
  loudnessNormalization: boolean; // EBU R128
  crossmixEnabled: boolean;
  crossmixSeconds: number;
  audioPassMode: AudioPassMode;
  flacEnabled: boolean;
  flacProviderOrder: FlacProviderId[];
  monochromeUrl: string;
  qobuzAppId: string;
  qobuzAppSecret?: string;
  qobuzAuthToken: string;
  addonUrls: string[];
}

export interface ScrobbleConfig {
  lastFmEnabled: boolean;
  lastFmApiKey: string;
  lastFmSecret: string;
  lastFmSessionKey: string;
  lastFmUsername: string;
  libreFmEnabled: boolean;
  libreFmSessionKey: string;
  libreFmUsername: string;
  listenBrainzEnabled: boolean;
  listenBrainzToken: string;
  listenBrainzUsername: string;
  scrobblePercent: number; // default 50
}

export interface AiConfig {
  provider: 'none' | 'openai' | 'gemini' | 'claude' | 'openrouter' | 'custom';
  apiKey: string;
  baseUrl: string;
  model: string;
  targetLanguage: string;
}

export interface SavedAccount {
  id: string;
  name: string;
  email: string;
  channelHandle: string;
  avatarUrl?: string | null;
  innerTubeCookie: string;
  visitorData?: string | null;
  dataSyncId?: string | null;
  ytmSync: boolean;
  addedAt: number;
}

export interface PlaybackSettings {
  crossfadeSeconds: number; // 0 = off, 1..12
  gaplessEnabled: boolean;
  autoLoadMore: boolean;
  hideExplicit: boolean;
  hideVideo: boolean;
  sponsorBlockEnabled: boolean;
  sponsorCategories: SponsorCategory[];
  streamingQuality: StreamingQuality;
  playbackSpeed: number; // 0.5..2.0
  pitchSemitones: number; // -6..6
  permanentShuffle: boolean;
  skipDisliked: boolean;
  preferJioSaavn: boolean;
}

export interface AppearanceSettings {
  themeMode: ThemeMode;
  pureBlack: boolean;
  dynamicCoverColor: boolean;
  seedColorHex: string;
  homeBackground: HomeBackgroundStyle;
  quickPicksMode: QuickPicksMode;
  quickPicksDisplayMode: QuickPicksDisplayMode;
  richCarouselCards: boolean;
  showHomeCategoryChips: boolean;
  showTagsInLibrary: boolean;
  defaultOpenTab: DefaultOpenTab;
  defaultLibraryTab: 'library' | 'playlists' | 'artists' | 'albums' | 'local' | 'downloads';
  splashAnimationEnabled: boolean;
  splashShape: SplashShape;
  swipeSongEnabled: boolean;
  scrollingTextEnabled: boolean;
  scrubberStyle: ScrubberStyle;
  reduceMotion: boolean;
  dotMatrixAccents: boolean;
  canvasEnabled: boolean;
  lyricsOffsetMs: number;
  romanizeLyrics: boolean;
  showBlurChrome: boolean;
  showCodecInfo: boolean;
  ambientGlow: boolean;
  inlineLyrics: boolean;
  immersiveMode: boolean;
  livePlayerBackground: boolean;
}

export interface ShazamMatch {
  id: string;
  title: string;
  artist: string;
  album?: string | null;
  thumbnailUrl?: string | null;
  youtubeId?: string | null;
  matchedAt: number;
}

export interface RecapStats {
  periodLabel: string;
  periodDays?: number;
  totalListeningMinutes: number;
  totalPlayTimeMs?: number;
  totalPlays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  joinedAtMs?: number | null;
  allTimePlayTimeMs?: number;
  monthProgressPct?: number;
  firstTrack?: { track: Track; timestamp: number } | null;
  weekdayMs?: number[];
  hourlyMs?: number[];
  longestStreakDays?: number;
  repeatTrack?: { track: Track; plays: number; dayStartMs: number } | null;
  newTracksCount?: number;
  newTracks?: Track[];
  topTracks: Array<{ track: Track; playTimeMs: number; playCount: number }>;
  topArtists: Array<{ artist: ArtistRef; playTimeMs: number; playCount: number }>;
  topAlbums: Array<{
    albumId: string;
    title: string;
    artist: string;
    thumbnailUrl?: string | null;
    playTimeMs: number;
    playCount?: number;
    previewTrack?: Track | null;
  }>;
  topGenres: Array<{ genre: string; count: number }>;
}

export interface QueueSnapshot {
  items: Track[];
  currentIndex: number;
  positionMs: number;
  title: string | null;
  shuffle: boolean;
  repeatMode: RepeatMode;
  autoAddedIds: string[];
  updatedAt: number;
}

export interface YumaPalette {
  isDark: boolean;
  pureBlack: boolean;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  tertiary: string;
  background: string;
  surface: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  surfaceContainerLowest: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  glassBackground: string;
  glassBorder: string;
  scrim: string;
  error: string;
  gradientStops: [string, string, string];
}
