/**
 * Robust JSON parsers turning YouTube InnerTube responses into `@/types/music` domain models.
 * Handles browse/home/explore/charts/search/next/related/artist/album/playlist/account responses.
 */

import type {
  Album,
  Artist,
  ArtistRef,
  BrowseEndpoint,
  HomeChip,
  HomeShelf,
  HomeShelfItem,
  NextResult,
  Playlist,
  RelatedPage,
  Track,
  WatchEndpoint,
} from '@/types/music';
import {
  cleanText,
  extractBestThumbnail,
  formatArtistsDisplay,
  joinRuns,
  parseDurationSec,
  safeGet,
  upscaleThumbnailUrl,
} from '../utils';

export type InnerTubeSearchFilter = 'songs' | 'videos' | 'albums' | 'artists' | 'playlists';

export interface InnerTubeSearchResults {
  songs: Track[];
  videos: Track[];
  albums: Album[];
  artists: ArtistRef[];
  playlists: Playlist[];
  continuation: string | null;
}

export interface InnerTubeHomePage {
  chips: HomeChip[];
  shelves: HomeShelf[];
  continuation: string | null;
}

export interface InnerTubeMoodGenreItem {
  title: string;
  params: string;
  browseId: string;
  stripeColor?: string;
}

export interface InnerTubeExplorePage {
  newReleases: Album[];
  moodsAndGenres: Array<{
    title: string;
    items: InnerTubeMoodGenreItem[];
  }>;
  shelves: HomeShelf[];
}

export interface InnerTubeChartsPage {
  songs: Track[];
  videos: Track[];
  artists: ArtistRef[];
  playlists: Playlist[];
  shelves: HomeShelf[];
}

export interface InnerTubeAccountInfo {
  name: string;
  email: string;
  channelHandle: string;
  avatarUrl: string | null;
}

type JsonRecord = Record<string, unknown>;

function asRecord(v: unknown): JsonRecord | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonRecord) : null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function isExplicitRenderer(renderer: JsonRecord): boolean {
  const badges = asArray(renderer.badges);
  return badges.some((b) => {
    const rec = asRecord(b);
    const badge = asRecord(rec?.musicInlineBadgeRenderer);
    const iconType = asRecord(badge?.icon)?.iconType;
    return iconType === 'MUSIC_EXPLICIT_BADGE';
  });
}

function extractContinuation(container: JsonRecord | null | undefined): string | null {
  if (!container) return null;
  const continuations = asArray(container.continuations);
  for (const c of continuations) {
    const rec = asRecord(c);
    const next = asRecord(rec?.nextContinuationData) ?? asRecord(rec?.nextRadioContinuationData);
    if (typeof next?.continuation === 'string' && next.continuation) {
      return next.continuation;
    }
  }
  const contents = asArray(container.contents);
  for (const item of contents) {
    const rec = asRecord(item);
    const token = safeGet<string>(rec, [
      'continuationItemRenderer',
      'continuationEndpoint',
      'continuationCommand',
      'token',
    ]);
    if (token) return token;
  }
  return null;
}

function parseArtistsFromRuns(runs: unknown[]): ArtistRef[] {
  const artists: ArtistRef[] = [];
  for (const run of runs) {
    const rec = asRecord(run);
    const text = typeof rec?.text === 'string' ? rec.text.trim() : '';
    if (!text || text === '•' || text === ',' || text === '&' || text === 'and') continue;
    if (/^\d[\d.,KMB]*\s*(plays?|views?|likes?|songs?|subscribers?|monthly)/i.test(text)) continue;
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(text)) continue;
    if (/^(song|video|album|single|ep|playlist|podcast|episode)$/i.test(text)) continue;
    if (/^(19|20)\d{2}$/.test(text)) continue;

    const browse = asRecord(safeGet(rec, ['navigationEndpoint', 'browseEndpoint']));
    const browseId = typeof browse?.browseId === 'string' ? browse.browseId : '';
    const pageType = safeGet<string>(browse, [
      'browseEndpointContextSupportedConfigs',
      'browseEndpointContextMusicConfig',
      'pageType',
    ]);

    if (
      browseId.startsWith('UC') ||
      pageType === 'MUSIC_PAGE_TYPE_ARTIST' ||
      pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL'
    ) {
      artists.push({ id: browseId, name: cleanText(text), source: 'youtube' });
    } else if (!browseId) {
      artists.push({ id: `yt_art_${text.toLowerCase().replace(/\s+/g, '_')}`, name: cleanText(text), source: 'youtube' });
    }
  }
  return artists;
}

function parseAlbumFromRuns(runs: unknown[]): { id: string | null; name: string | null } {
  for (const run of runs) {
    const rec = asRecord(run);
    const browse = asRecord(safeGet(rec, ['navigationEndpoint', 'browseEndpoint']));
    const browseId = typeof browse?.browseId === 'string' ? browse.browseId : '';
    const pageType = safeGet<string>(browse, [
      'browseEndpointContextSupportedConfigs',
      'browseEndpointContextMusicConfig',
      'pageType',
    ]);
    if (browseId.startsWith('MPREb') || pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
      return {
        id: browseId,
        name: typeof rec?.text === 'string' ? cleanText(rec.text) : null,
      };
    }
  }
  return { id: null, name: null };
}

function parseYearFromRuns(runs: unknown[]): number | null {
  const joined = joinRuns(runs);
  const match = joined.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? parseInt(match[1], 10) : null;
}

function parseDurationFromRuns(runs: unknown[]): number {
  for (let i = runs.length - 1; i >= 0; i--) {
    const text = asRecord(runs[i])?.text;
    if (typeof text === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(text.trim())) {
      return parseDurationSec(text.trim());
    }
  }
  return 0;
}

function parseResponsiveMusicItem(raw: unknown): HomeShelfItem | null {
  const renderer = asRecord(raw);
  if (!renderer) return null;

  const flexColumns = asArray(renderer.flexColumns);
  const titleRuns = asArray(
    safeGet(flexColumns[0], ['musicResponsiveListItemFlexColumnRenderer', 'text', 'runs'])
  );
  const subtitleRuns = asArray(
    safeGet(flexColumns[1], ['musicResponsiveListItemFlexColumnRenderer', 'text', 'runs'])
  );
  const thirdRuns = asArray(
    safeGet(flexColumns[2], ['musicResponsiveListItemFlexColumnRenderer', 'text', 'runs'])
  );
  const fixedColumns = asArray(renderer.fixedColumns);
  const fixedRuns = asArray(
    safeGet(fixedColumns[0], ['musicResponsiveListItemFixedColumnRenderer', 'text', 'runs'])
  );

  const title = cleanText(joinRuns(titleRuns));
  if (!title) return null;

  const thumb = extractBestThumbnail(renderer, 1200);
  const watchEndpoint =
    asRecord(
      safeGet(renderer, [
        'overlay',
        'musicItemThumbnailOverlayRenderer',
        'content',
        'musicPlayButtonRenderer',
        'playNavigationEndpoint',
        'watchEndpoint',
      ])
    ) ??
    asRecord(safeGet(titleRuns[0], ['navigationEndpoint', 'watchEndpoint'])) ??
    asRecord(safeGet(renderer, ['navigationEndpoint', 'watchEndpoint']));

  const videoId =
    (typeof watchEndpoint?.videoId === 'string' && watchEndpoint.videoId) ||
    (typeof safeGet(renderer, ['playlistItemData', 'videoId']) === 'string'
      ? (safeGet(renderer, ['playlistItemData', 'videoId']) as string)
      : '');

  if (videoId) {
    const artists = parseArtistsFromRuns(subtitleRuns);
    const albumInfo = parseAlbumFromRuns([...subtitleRuns, ...thirdRuns]);
    const durationSec =
      parseDurationFromRuns(fixedRuns) ||
      parseDurationFromRuns(thirdRuns) ||
      parseDurationFromRuns(subtitleRuns);
    const musicVideoType = safeGet<string>(watchEndpoint, [
      'watchEndpointMusicSupportedConfigs',
      'watchEndpointMusicConfig',
      'musicVideoType',
    ]);
    const isMusicVideo =
      musicVideoType === 'MUSIC_VIDEO_TYPE_OMV' || musicVideoType === 'MUSIC_VIDEO_TYPE_UGC';
    const track: Track = {
      id: videoId,
      youtubeId: videoId,
      title,
      artists,
      artist: formatArtistsDisplay(artists),
      albumId: albumInfo.id,
      albumName: albumInfo.name,
      durationSec,
      thumbnailUrl: thumb,
      explicit: isExplicitRenderer(renderer),
      isMusicVideo,
      source: 'youtube',
      year: parseYearFromRuns([...subtitleRuns, ...thirdRuns]),
    };
    return { kind: 'track', data: track };
  }

  const browseEndpoint =
    asRecord(safeGet(renderer, ['navigationEndpoint', 'browseEndpoint'])) ??
    asRecord(safeGet(titleRuns[0], ['navigationEndpoint', 'browseEndpoint']));
  const browseId = typeof browseEndpoint?.browseId === 'string' ? browseEndpoint.browseId : '';
  if (!browseId) return null;

  const pageType = safeGet<string>(browseEndpoint, [
    'browseEndpointContextSupportedConfigs',
    'browseEndpointContextMusicConfig',
    'pageType',
  ]);

  if (browseId.startsWith('UC') || pageType === 'MUSIC_PAGE_TYPE_ARTIST') {
    const artist: ArtistRef = {
      id: browseId,
      name: title,
      source: 'youtube',
      thumbnailUrl: thumb,
    };
    return { kind: 'artist', data: artist };
  }

  if (browseId.startsWith('MPREb') || pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
    const artists = parseArtistsFromRuns(subtitleRuns);
    const album: Album = {
      id: browseId,
      browseId,
      title,
      artists,
      artist: formatArtistsDisplay(artists),
      year: parseYearFromRuns(subtitleRuns),
      thumbnailUrl: thumb,
      source: 'youtube',
    };
    return { kind: 'album', data: album };
  }

  const playlistId = browseId.replace(/^VL/, '');
  const playlist: Playlist = {
    id: playlistId,
    browseId,
    name: title,
    author: cleanText(joinRuns(subtitleRuns)) || null,
    thumbnailUrl: thumb,
    source: 'youtube',
  };
  return { kind: 'playlist', data: playlist };
}

function parseTwoRowMusicItem(raw: unknown): HomeShelfItem | null {
  const renderer = asRecord(raw);
  if (!renderer) return null;

  const titleRuns = asArray(safeGet(renderer, ['title', 'runs']));
  const subtitleRuns = asArray(safeGet(renderer, ['subtitle', 'runs']));
  const title = cleanText(joinRuns(titleRuns));
  if (!title) return null;

  const thumb = extractBestThumbnail(renderer, 1200);
  const nav = asRecord(renderer.navigationEndpoint);
  const watchEndpoint = asRecord(nav?.watchEndpoint);
  const browseEndpoint = asRecord(nav?.browseEndpoint);
  const watchPlaylistEndpoint = asRecord(nav?.watchPlaylistEndpoint);

  if (typeof watchEndpoint?.videoId === 'string' && watchEndpoint.videoId) {
    const videoId = watchEndpoint.videoId;
    const artists = parseArtistsFromRuns(subtitleRuns);
    const albumInfo = parseAlbumFromRuns(subtitleRuns);
    const track: Track = {
      id: videoId,
      youtubeId: videoId,
      title,
      artists,
      artist: formatArtistsDisplay(artists),
      albumId: albumInfo.id,
      albumName: albumInfo.name,
      durationSec: parseDurationFromRuns(subtitleRuns),
      thumbnailUrl: thumb,
      explicit: isExplicitRenderer(renderer),
      source: 'youtube',
      year: parseYearFromRuns(subtitleRuns),
    };
    return { kind: 'track', data: track };
  }

  if (typeof browseEndpoint?.browseId === 'string' && browseEndpoint.browseId) {
    const browseId = browseEndpoint.browseId;
    const pageType = safeGet<string>(browseEndpoint, [
      'browseEndpointContextSupportedConfigs',
      'browseEndpointContextMusicConfig',
      'pageType',
    ]);

    if (browseId.startsWith('UC') || pageType === 'MUSIC_PAGE_TYPE_ARTIST') {
      return {
        kind: 'artist',
        data: { id: browseId, name: title, source: 'youtube', thumbnailUrl: thumb },
      };
    }

    if (browseId.startsWith('MPREb') || pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
      const artists = parseArtistsFromRuns(subtitleRuns);
      return {
        kind: 'album',
        data: {
          id: browseId,
          browseId,
          title,
          artists,
          artist: formatArtistsDisplay(artists),
          year: parseYearFromRuns(subtitleRuns),
          thumbnailUrl: thumb,
          source: 'youtube',
        },
      };
    }

    const playlistId = browseId.replace(/^VL/, '');
    return {
      kind: 'playlist',
      data: {
        id: playlistId,
        browseId,
        name: title,
        author: cleanText(joinRuns(subtitleRuns)) || null,
        thumbnailUrl: thumb,
        source: 'youtube',
      },
    };
  }

  if (typeof watchPlaylistEndpoint?.playlistId === 'string' && watchPlaylistEndpoint.playlistId) {
    return {
      kind: 'playlist',
      data: {
        id: watchPlaylistEndpoint.playlistId,
        browseId: `VL${watchPlaylistEndpoint.playlistId}`,
        name: title,
        author: cleanText(joinRuns(subtitleRuns)) || null,
        thumbnailUrl: thumb,
        source: 'youtube',
      },
    };
  }

  return null;
}

function parsePlaylistPanelVideoRenderer(raw: unknown): { track: Track; selected: boolean } | null {
  const renderer = asRecord(raw);
  if (!renderer) return null;
  const videoId = typeof renderer.videoId === 'string' ? renderer.videoId.trim() : '';
  if (!videoId) return null;

  const title = cleanText(joinRuns(asArray(safeGet(renderer, ['title', 'runs']))));
  if (!title) return null;

  const longBylineRuns = asArray(safeGet(renderer, ['longBylineText', 'runs']));
  const shortBylineRuns = asArray(safeGet(renderer, ['shortBylineText', 'runs']));
  const bylineRuns = longBylineRuns.length > 0 ? longBylineRuns : shortBylineRuns;
  const artists = parseArtistsFromRuns(bylineRuns);
  if (artists.length === 0) {
    const fallbackName = cleanText(joinRuns(shortBylineRuns));
    if (fallbackName) {
      artists.push({
        id: `yt_art_${fallbackName.toLowerCase().replace(/\s+/g, '_')}`,
        name: fallbackName,
        source: 'youtube',
      });
    }
  }

  const albumInfo = parseAlbumFromRuns(bylineRuns);
  const lengthText = joinRuns(asArray(safeGet(renderer, ['lengthText', 'runs'])));
  const durationSec = parseDurationSec(lengthText);
  const thumb = extractBestThumbnail(renderer, 1200);
  const selected = Boolean(renderer.selected);

  return {
    selected,
    track: {
      id: videoId,
      youtubeId: videoId,
      title,
      artists,
      artist: formatArtistsDisplay(artists),
      albumId: albumInfo.id,
      albumName: albumInfo.name,
      durationSec,
      thumbnailUrl: thumb,
      explicit: isExplicitRenderer(renderer),
      year: parseYearFromRuns(bylineRuns),
      source: 'youtube',
    },
  };
}

function parseShelf(raw: unknown, idx: number): HomeShelf | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  const carousel = asRecord(rec.musicCarouselShelfRenderer);
  if (carousel) {
    const header = asRecord(
      safeGet(carousel, ['header', 'musicCarouselShelfBasicHeaderRenderer'])
    );
    const title = cleanText(joinRuns(asArray(safeGet(header, ['title', 'runs']))));
    const subtitle = cleanText(joinRuns(asArray(safeGet(header, ['strapline', 'runs'])))) || null;
    const contents = asArray(carousel.contents);
    const items: HomeShelfItem[] = [];
    for (const c of contents) {
      const cRec = asRecord(c);
      if (!cRec) continue;
      const parsed: HomeShelfItem | null =
        (Boolean(cRec.musicResponsiveListItemRenderer)
          ? parseResponsiveMusicItem(cRec.musicResponsiveListItemRenderer)
          : null) ??
        (Boolean(cRec.musicTwoRowItemRenderer)
          ? parseTwoRowMusicItem(cRec.musicTwoRowItemRenderer)
          : null);
      if (parsed) items.push(parsed);
    }
    if (items.length === 0) return null;
    return {
      id: `shelf_${idx}_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      title: title || 'Recommended',
      subtitle,
      items,
      layout: items.every((i) => i.kind === 'track') ? 'grid' : 'carousel',
    };
  }

  const shelf = asRecord(rec.musicShelfRenderer);
  if (shelf) {
    const title = cleanText(joinRuns(asArray(safeGet(shelf, ['title', 'runs']))));
    const contents = asArray(shelf.contents);
    const items: HomeShelfItem[] = [];
    for (const c of contents) {
      const cRec = asRecord(c);
      if (!cRec?.musicResponsiveListItemRenderer) continue;
      const parsed = parseResponsiveMusicItem(cRec.musicResponsiveListItemRenderer);
      if (parsed) items.push(parsed);
    }
    if (items.length === 0) return null;
    return {
      id: `mshelf_${idx}_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      title: title || 'Songs',
      items,
      layout: 'grid',
    };
  }

  const grid = asRecord(rec.gridRenderer);
  if (grid) {
    const title = cleanText(
      joinRuns(asArray(safeGet(grid, ['header', 'gridHeaderRenderer', 'title', 'runs'])))
    );
    const items: HomeShelfItem[] = [];
    for (const c of asArray(grid.items)) {
      const cRec = asRecord(c);
      if (!cRec?.musicTwoRowItemRenderer) continue;
      const parsed = parseTwoRowMusicItem(cRec.musicTwoRowItemRenderer);
      if (parsed) items.push(parsed);
    }
    if (items.length === 0) return null;
    return {
      id: `grid_${idx}_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      title: title || 'Featured',
      items,
      layout: 'grid',
    };
  }

  return null;
}

export function parseHomeResponse(root: unknown): InnerTubeHomePage {
  const data = asRecord(root);
  if (!data) return { chips: [], shelves: [], continuation: null };

  const chips: HomeChip[] = [];
  const shelves: HomeShelf[] = [];

  const sectionList =
    asRecord(
      safeGet(data, [
        'contents',
        'singleColumnBrowseResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
      ])
    ) ?? asRecord(safeGet(data, ['continuationContents', 'sectionListContinuation']));

  const chipItems = asArray(
    safeGet(sectionList, ['header', 'chipCloudRenderer', 'chips'])
  );
  for (const item of chipItems) {
    const chip = asRecord(asRecord(item)?.chipCloudChipRenderer);
    if (!chip) continue;
    const title = cleanText(joinRuns(asArray(safeGet(chip, ['text', 'runs']))));
    const params =
      safeGet<string>(chip, ['navigationEndpoint', 'browseEndpoint', 'params']) ?? '';
    if (title && params) {
      chips.push({ title, params, selected: Boolean(chip.isSelected) });
    }
  }

  const contents = asArray(sectionList?.contents);
  contents.forEach((entry, idx) => {
    const shelf = parseShelf(entry, idx);
    if (shelf) shelves.push(shelf);
  });

  return {
    chips,
    shelves,
    continuation: extractContinuation(sectionList),
  };
}

export function parseSearchResponse(root: unknown): InnerTubeSearchResults {
  const out: InnerTubeSearchResults = {
    songs: [],
    videos: [],
    albums: [],
    artists: [],
    playlists: [],
    continuation: null,
  };
  const data = asRecord(root);
  if (!data) return out;

  const sectionList =
    asRecord(
      safeGet(data, [
        'contents',
        'tabbedSearchResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
      ])
    ) ?? asRecord(safeGet(data, ['continuationContents', 'musicShelfContinuation']));

  const pushItem = (item: HomeShelfItem | null, sectionTitle: string) => {
    if (!item) return;
    if (item.kind === 'track') {
      if (item.data.isMusicVideo || /video/i.test(sectionTitle)) {
        out.videos.push(item.data);
      } else {
        out.songs.push(item.data);
      }
    } else if (item.kind === 'album') {
      out.albums.push(item.data);
    } else if (item.kind === 'artist') {
      out.artists.push(item.data);
    } else if (item.kind === 'playlist') {
      out.playlists.push(item.data);
    }
  };

  if (sectionList && Array.isArray(sectionList.contents)) {
    const contItems = sectionList.contents;
    for (const c of contItems) {
      const rec = asRecord(c);
      if (!rec) continue;

      if (rec.musicResponsiveListItemRenderer) {
        pushItem(parseResponsiveMusicItem(rec.musicResponsiveListItemRenderer), '');
        continue;
      }

      // Top result card shelf
      const card = asRecord(rec.musicCardShelfRenderer);
      if (card) {
        const cardTitle = cleanText(joinRuns(asArray(safeGet(card, ['title', 'runs']))));
        const subtitleRuns = asArray(safeGet(card, ['subtitle', 'runs']));
        const thumb = extractBestThumbnail(card, 1200);
        const onTap = asRecord(card.onTap);
        const watch = asRecord(onTap?.watchEndpoint);
        const browse = asRecord(onTap?.browseEndpoint);
        if (typeof watch?.videoId === 'string' && watch.videoId) {
          const artists = parseArtistsFromRuns(subtitleRuns);
          out.songs.push({
            id: watch.videoId,
            youtubeId: watch.videoId,
            title: cardTitle,
            artists,
            artist: formatArtistsDisplay(artists),
            durationSec: parseDurationFromRuns(subtitleRuns),
            thumbnailUrl: thumb,
            source: 'youtube',
          });
        } else if (typeof browse?.browseId === 'string') {
          if (browse.browseId.startsWith('UC')) {
            out.artists.push({
              id: browse.browseId,
              name: cardTitle,
              thumbnailUrl: thumb,
              source: 'youtube',
            });
          } else if (browse.browseId.startsWith('MPREb')) {
            const artists = parseArtistsFromRuns(subtitleRuns);
            out.albums.push({
              id: browse.browseId,
              browseId: browse.browseId,
              title: cardTitle,
              artists,
              artist: formatArtistsDisplay(artists),
              year: parseYearFromRuns(subtitleRuns),
              thumbnailUrl: thumb,
              source: 'youtube',
            });
          }
        }
        for (const sub of asArray(card.contents)) {
          const subRec = asRecord(sub);
          if (subRec?.musicResponsiveListItemRenderer) {
            pushItem(parseResponsiveMusicItem(subRec.musicResponsiveListItemRenderer), '');
          }
        }
        continue;
      }

      const shelf = asRecord(rec.musicShelfRenderer);
      if (shelf) {
        const sectionTitle = cleanText(joinRuns(asArray(safeGet(shelf, ['title', 'runs']))));
        for (const entry of asArray(shelf.contents)) {
          const entryRec = asRecord(entry);
          if (entryRec?.musicResponsiveListItemRenderer) {
            pushItem(parseResponsiveMusicItem(entryRec.musicResponsiveListItemRenderer), sectionTitle);
          }
        }
        const shelfCont = extractContinuation(shelf);
        if (shelfCont && !out.continuation) out.continuation = shelfCont;
      }
    }
  }

  if (!out.continuation) out.continuation = extractContinuation(sectionList);
  return out;
}

export function parseSearchSuggestions(root: unknown): string[] {
  const data = asRecord(root);
  if (!data) return [];
  const results = new Set<string>();
  const contents = asArray(data.contents);
  for (const section of contents) {
    const list = asArray(safeGet(section, ['searchSuggestionsSectionRenderer', 'contents']));
    for (const item of list) {
      const rec = asRecord(item);
      const sug = asRecord(rec?.searchSuggestionRenderer);
      const text = cleanText(joinRuns(asArray(safeGet(sug, ['suggestion', 'runs']))));
      if (text) results.add(text);
    }
  }
  return Array.from(results);
}

export function parseNextResponse(
  root: unknown,
  endpoint: WatchEndpoint
): {
  result: NextResult;
  automixWatchPlaylistEndpoint: WatchEndpoint | null;
} {
  const data = asRecord(root);
  const tabs = asArray(
    safeGet(data, [
      'contents',
      'singleColumnMusicWatchNextResultsRenderer',
      'tabbedRenderer',
      'watchNextTabbedResultsRenderer',
      'tabs',
    ])
  );

  const musicQueue = asRecord(safeGet(tabs[0], ['tabRenderer', 'content', 'musicQueueRenderer']));
  const playlistPanel =
    asRecord(safeGet(data, ['continuationContents', 'playlistPanelContinuation'])) ??
    asRecord(safeGet(musicQueue, ['content', 'playlistPanelRenderer']));

  const title =
    cleanText(
      joinRuns(
        asArray(safeGet(musicQueue, ['header', 'musicQueueHeaderRenderer', 'subtitle', 'runs']))
      )
    ) || null;

  const contents = asArray(playlistPanel?.contents);
  const items: Track[] = [];
  let currentIndex: number | null = null;

  for (const entry of contents) {
    const rec = asRecord(entry);
    const parsed = parsePlaylistPanelVideoRenderer(rec?.playlistPanelVideoRenderer);
    if (!parsed) continue;
    if (parsed.selected && currentIndex === null) {
      currentIndex = items.length;
    }
    items.push(parsed.track);
  }

  // Inspect last item's automixPreviewVideoRenderer (exact port of YumaPlayer PlayerWatchNextOps.kt)
  let automixWatchPlaylistEndpoint: WatchEndpoint | null = null;
  if (contents.length > 0) {
    const lastEntry = asRecord(contents[contents.length - 1]);
    const automixEp = asRecord(
      safeGet(lastEntry, [
        'automixPreviewVideoRenderer',
        'content',
        'automixPlaylistVideoRenderer',
        'navigationEndpoint',
        'watchPlaylistEndpoint',
      ])
    );
    if (automixEp && typeof automixEp.playlistId === 'string' && automixEp.playlistId) {
      automixWatchPlaylistEndpoint = {
        playlistId: automixEp.playlistId,
        params: typeof automixEp.params === 'string' ? automixEp.params : null,
      };
    }
  }

  const rawLyricsEp = asRecord(safeGet(tabs[1], ['tabRenderer', 'endpoint', 'browseEndpoint']));
  const lyricsEndpoint: BrowseEndpoint | null =
    typeof rawLyricsEp?.browseId === 'string' && rawLyricsEp.browseId
      ? {
          browseId: rawLyricsEp.browseId,
          params: typeof rawLyricsEp.params === 'string' ? rawLyricsEp.params : null,
        }
      : null;

  const rawRelatedEp = asRecord(safeGet(tabs[2], ['tabRenderer', 'endpoint', 'browseEndpoint']));
  const relatedEndpoint: BrowseEndpoint | null =
    typeof rawRelatedEp?.browseId === 'string' && rawRelatedEp.browseId
      ? {
          browseId: rawRelatedEp.browseId,
          params: typeof rawRelatedEp.params === 'string' ? rawRelatedEp.params : null,
        }
      : null;

  return {
    result: {
      title,
      items,
      currentIndex,
      lyricsEndpoint,
      relatedEndpoint,
      continuation: extractContinuation(playlistPanel),
      endpoint,
    },
    automixWatchPlaylistEndpoint,
  };
}

export function parseRelatedResponse(root: unknown): RelatedPage {
  const page: RelatedPage = { songs: [], albums: [], artists: [], playlists: [] };
  const data = asRecord(root);
  if (!data) return page;
  const sections = asArray(
    safeGet(data, ['contents', 'sectionListRenderer', 'contents'])
  );
  sections.forEach((sec, idx) => {
    const shelf = parseShelf(sec, idx);
    if (!shelf) return;
    for (const item of shelf.items) {
      if (item.kind === 'track') page.songs.push(item.data);
      else if (item.kind === 'album') page.albums.push(item.data);
      else if (item.kind === 'artist') page.artists.push(item.data);
      else if (item.kind === 'playlist') page.playlists.push(item.data);
    }
  });
  return page;
}

export function parseExploreResponse(root: unknown): InnerTubeExplorePage {
  const page: InnerTubeExplorePage = { newReleases: [], moodsAndGenres: [], shelves: [] };
  const data = asRecord(root);
  if (!data) return page;
  const contents = asArray(
    safeGet(data, [
      'contents',
      'singleColumnBrowseResultsRenderer',
      'tabs',
      0,
      'tabRenderer',
      'content',
      'sectionListRenderer',
      'contents',
    ])
  );

  contents.forEach((entry, idx) => {
    const shelf = parseShelf(entry, idx);
    if (!shelf) return;
    page.shelves.push(shelf);
    if (/new release|album/i.test(shelf.title)) {
      for (const item of shelf.items) {
        if (item.kind === 'album') page.newReleases.push(item.data);
      }
    }
  });
  return page;
}

export function parseMoodsAndGenresResponse(
  root: unknown
): Array<{ title: string; items: InnerTubeMoodGenreItem[] }> {
  const groups: Array<{ title: string; items: InnerTubeMoodGenreItem[] }> = [];
  const data = asRecord(root);
  if (!data) return groups;
  const contents = asArray(
    safeGet(data, [
      'contents',
      'singleColumnBrowseResultsRenderer',
      'tabs',
      0,
      'tabRenderer',
      'content',
      'sectionListRenderer',
      'contents',
    ])
  );
  for (const entry of contents) {
    const grid = asRecord(asRecord(entry)?.gridRenderer);
    if (!grid) continue;
    const title = cleanText(
      joinRuns(asArray(safeGet(grid, ['header', 'gridHeaderRenderer', 'title', 'runs'])))
    );
    const items: InnerTubeMoodGenreItem[] = [];
    for (const rawItem of asArray(grid.items)) {
      const btn = asRecord(asRecord(rawItem)?.musicNavigationButtonRenderer);
      if (!btn) continue;
      const label = cleanText(joinRuns(asArray(safeGet(btn, ['buttonText', 'runs']))));
      const browse = asRecord(safeGet(btn, ['clickCommand', 'browseEndpoint']));
      const browseId = typeof browse?.browseId === 'string' ? browse.browseId : '';
      const params = typeof browse?.params === 'string' ? browse.params : '';
      const stripeRaw = safeGet<number>(btn, ['solid', 'leftStripeColor']);
      const stripeColor =
        typeof stripeRaw === 'number'
          ? `#${(stripeRaw & 0xffffff).toString(16).padStart(6, '0')}`
          : undefined;
      if (label && browseId) {
        items.push({ title: label, browseId, params, stripeColor });
      }
    }
    if (items.length > 0) {
      groups.push({ title: title || 'Moods & Genres', items });
    }
  }
  return groups;
}

export function parseChartsResponse(root: unknown): InnerTubeChartsPage {
  const page: InnerTubeChartsPage = { songs: [], videos: [], artists: [], playlists: [], shelves: [] };
  const data = asRecord(root);
  if (!data) return page;

  // Handle WEB_MUSIC_ANALYTICS response format
  const analyticsSections = asArray(
    safeGet(data, ['contents', 'sectionListRenderer', 'contents'])
  );
  for (const section of analyticsSections) {
    const chartEntries =
      asArray(safeGet(section, ['musicAnalyticsSectionRenderer', 'content', 'trackTypes', 0, 'trackViews'])) ??
      [];
    for (const tv of chartEntries) {
      const rec = asRecord(tv);
      if (!rec) continue;
      const videoId =
        (typeof rec.encryptedVideoId === 'string' && rec.encryptedVideoId) ||
        (typeof rec.videoId === 'string' && rec.videoId) ||
        '';
      const title = cleanText(typeof rec.name === 'string' ? rec.name : '');
      if (!videoId || !title) continue;
      const artists: ArtistRef[] = asArray(rec.artists)
        .map((a): ArtistRef | null => {
          const ar = asRecord(a);
          const name = typeof ar?.name === 'string' ? cleanText(ar.name) : '';
          const id = typeof ar?.externalChannelId === 'string' ? ar.externalChannelId : `yt_art_${name}`;
          return name ? { id, name, source: 'youtube' } : null;
        })
        .filter((x): x is ArtistRef => x !== null);
      const thumb = upscaleThumbnailUrl(
        safeGet<string>(rec, ['thumbnail', 'thumbnails', 0, 'url']) ?? null,
        544
      );
      page.songs.push({
        id: videoId,
        youtubeId: videoId,
        title,
        artists,
        artist: formatArtistsDisplay(artists),
        durationSec: 0,
        thumbnailUrl: thumb,
        source: 'youtube',
      });
    }
  }

  // Handle FEmusic_charts response format
  const browseSections = asArray(
    safeGet(data, [
      'contents',
      'singleColumnBrowseResultsRenderer',
      'tabs',
      0,
      'tabRenderer',
      'content',
      'sectionListRenderer',
      'contents',
    ])
  );
  browseSections.forEach((sec, idx) => {
    const shelf = parseShelf(sec, idx);
    if (!shelf) return;
    page.shelves.push(shelf);
    for (const item of shelf.items) {
      if (item.kind === 'track') {
        if (item.data.isMusicVideo || /video/i.test(shelf.title)) {
          page.videos.push(item.data);
        } else {
          page.songs.push(item.data);
        }
      } else if (item.kind === 'artist') {
        page.artists.push(item.data);
      } else if (item.kind === 'playlist') {
        page.playlists.push(item.data);
      }
    }
  });

  return page;
}

export function parseArtistResponse(root: unknown, artistId: string): Artist | null {
  const data = asRecord(root);
  if (!data) return null;

  const header =
    asRecord(safeGet(data, ['header', 'musicImmersiveHeaderRenderer'])) ??
    asRecord(safeGet(data, ['header', 'musicVisualHeaderRenderer'])) ??
    asRecord(safeGet(data, ['header', 'musicHeaderRenderer']));

  const name = cleanText(joinRuns(asArray(safeGet(header, ['title', 'runs'])))) || 'Unknown Artist';
  const description = cleanText(joinRuns(asArray(safeGet(header, ['description', 'runs'])))) || null;
  const subscriberCount =
    cleanText(
      joinRuns(
        asArray(
          safeGet(header, [
            'subscriptionButton',
            'subscribeButtonRenderer',
            'subscriberCountText',
            'runs',
          ])
        )
      )
    ) || null;
  const bannerUrl = extractBestThumbnail(header, 1440);
  const thumbnailUrl =
    extractBestThumbnail(safeGet(header, ['foregroundThumbnail']), 1200) ?? bannerUrl;

  const topSongs: Track[] = [];
  const albums: Album[] = [];
  const singles: Album[] = [];
  const relatedArtists: ArtistRef[] = [];

  const contents = asArray(
    safeGet(data, [
      'contents',
      'singleColumnBrowseResultsRenderer',
      'tabs',
      0,
      'tabRenderer',
      'content',
      'sectionListRenderer',
      'contents',
    ])
  );

  contents.forEach((sec, idx) => {
    const shelf = parseShelf(sec, idx);
    if (!shelf) return;
    const titleLower = shelf.title.toLowerCase();
    for (const item of shelf.items) {
      if (item.kind === 'track') {
        topSongs.push(item.data);
      } else if (item.kind === 'album') {
        if (titleLower.includes('single') || titleLower.includes('ep')) {
          singles.push(item.data);
        } else {
          albums.push(item.data);
        }
      } else if (item.kind === 'artist') {
        relatedArtists.push(item.data);
      }
    }
  });

  return {
    id: artistId,
    name,
    thumbnailUrl,
    bannerUrl,
    description,
    subscriberCount,
    source: 'youtube',
    topSongs,
    albums,
    singles,
    relatedArtists,
  };
}

export function parseAlbumResponse(root: unknown, browseId: string): Album | null {
  const data = asRecord(root);
  if (!data) return null;

  const header =
    asRecord(safeGet(data, ['header', 'musicDetailHeaderRenderer'])) ??
    asRecord(
      safeGet(data, [
        'contents',
        'twoColumnBrowseResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
        'contents',
        0,
        'musicResponsiveHeaderRenderer',
      ])
    );

  const title = cleanText(joinRuns(asArray(safeGet(header, ['title', 'runs'])))) || 'Unknown Album';
  const subtitleRuns = asArray(safeGet(header, ['subtitle', 'runs']));
  const straplineRuns = asArray(safeGet(header, ['straplineTextOne', 'runs']));
  const artists = parseArtistsFromRuns([...straplineRuns, ...subtitleRuns]);
  const thumbnailUrl = extractBestThumbnail(header, 1200);
  const year = parseYearFromRuns(subtitleRuns);

  const shelfContents =
    asArray(
      safeGet(data, [
        'contents',
        'twoColumnBrowseResultsRenderer',
        'secondaryContents',
        'sectionListRenderer',
        'contents',
        0,
        'musicShelfRenderer',
        'contents',
      ])
    ) ??
    asArray(
      safeGet(data, [
        'contents',
        'singleColumnBrowseResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
        'contents',
        0,
        'musicShelfRenderer',
        'contents',
      ])
    );

  const songs: Track[] = [];
  for (const item of shelfContents) {
    const parsed = parseResponsiveMusicItem(asRecord(item)?.musicResponsiveListItemRenderer);
    if (parsed?.kind === 'track') {
      songs.push({
        ...parsed.data,
        albumId: parsed.data.albumId ?? browseId,
        albumName: parsed.data.albumName ?? title,
        thumbnailUrl: parsed.data.thumbnailUrl ?? thumbnailUrl,
        artists: parsed.data.artists.length > 0 ? parsed.data.artists : artists,
        artist:
          parsed.data.artists.length > 0
            ? parsed.data.artist
            : formatArtistsDisplay(artists),
      });
    }
  }

  return {
    id: browseId,
    browseId,
    title,
    artists,
    artist: formatArtistsDisplay(artists),
    year,
    songCount: songs.length,
    thumbnailUrl,
    source: 'youtube',
    songs,
  };
}

export function parsePlaylistResponse(root: unknown, browseId: string): Playlist | null {
  const data = asRecord(root);
  if (!data) return null;

  const header =
    asRecord(safeGet(data, ['header', 'musicDetailHeaderRenderer'])) ??
    asRecord(
      safeGet(data, [
        'contents',
        'twoColumnBrowseResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
        'contents',
        0,
        'musicResponsiveHeaderRenderer',
      ])
    ) ??
    asRecord(
      safeGet(data, [
        'contents',
        'twoColumnBrowseResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
        'contents',
        0,
        'musicEditablePlaylistDetailHeaderRenderer',
        'header',
        'musicResponsiveHeaderRenderer',
      ])
    );

  const name = cleanText(joinRuns(asArray(safeGet(header, ['title', 'runs'])))) || 'Playlist';
  const subtitle = cleanText(joinRuns(asArray(safeGet(header, ['subtitle', 'runs']))));
  const description = cleanText(joinRuns(asArray(safeGet(header, ['description', 'runs'])))) || null;
  const thumbnailUrl = extractBestThumbnail(header, 1200);

  const shelfContents =
    asArray(
      safeGet(data, [
        'contents',
        'twoColumnBrowseResultsRenderer',
        'secondaryContents',
        'sectionListRenderer',
        'contents',
        0,
        'musicPlaylistShelfRenderer',
        'contents',
      ])
    ) ??
    asArray(
      safeGet(data, [
        'contents',
        'singleColumnBrowseResultsRenderer',
        'tabs',
        0,
        'tabRenderer',
        'content',
        'sectionListRenderer',
        'contents',
        0,
        'musicPlaylistShelfRenderer',
        'contents',
      ])
    );

  const songs: Track[] = [];
  for (const item of shelfContents) {
    const parsed = parseResponsiveMusicItem(asRecord(item)?.musicResponsiveListItemRenderer);
    if (parsed?.kind === 'track') {
      songs.push(parsed.data);
    }
  }

  return {
    id: browseId.replace(/^VL/, ''),
    browseId,
    name,
    description,
    thumbnailUrl,
    author: subtitle || null,
    songCount: songs.length,
    source: 'youtube',
    songs,
  };
}

export function parseAccountInfoResponse(root: unknown): InnerTubeAccountInfo | null {
  const data = asRecord(root);
  if (!data) return null;
  const section = safeGet<unknown[]>(data, [
    'actions',
    0,
    'openPopupAction',
    'popup',
    'multiPageMenuRenderer',
    'header',
    'activeAccountHeaderRenderer',
  ]);
  const header = asRecord(section);
  if (!header) return null;

  const name = cleanText(joinRuns(asArray(safeGet(header, ['accountName', 'runs']))));
  if (!name) return null;
  const email = cleanText(joinRuns(asArray(safeGet(header, ['email', 'runs']))));
  const channelHandle = cleanText(joinRuns(asArray(safeGet(header, ['channelHandle', 'runs']))));
  const avatarUrl = extractBestThumbnail(safeGet(header, ['accountPhoto']), 600, true);

  return { name, email, channelHandle, avatarUrl };
}

export function parseLyricsBrowseText(root: unknown): string | null {
  const data = asRecord(root);
  if (!data) return null;
  const sections = asArray(safeGet(data, ['contents', 'sectionListRenderer', 'contents']));
  for (const sec of sections) {
    const shelf = asRecord(asRecord(sec)?.musicDescriptionShelfRenderer);
    if (!shelf) continue;
    const text = joinRuns(asArray(safeGet(shelf, ['description', 'runs'])));
    if (text.trim()) return text.trim();
  }
  return null;
}

export function parseLibraryPlaylistsResponse(root: unknown): Playlist[] {
  const out: Playlist[] = [];
  const data = asRecord(root);
  if (!data) return out;
  const sections = asArray(
    safeGet(data, [
      'contents',
      'singleColumnBrowseResultsRenderer',
      'tabs',
      0,
      'tabRenderer',
      'content',
      'sectionListRenderer',
      'contents',
    ])
  );
  sections.forEach((sec, idx) => {
    const shelf = parseShelf(sec, idx);
    if (!shelf) return;
    for (const item of shelf.items) {
      if (item.kind === 'playlist') out.push(item.data);
    }
  });
  return out;
}
