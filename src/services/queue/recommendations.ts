import type {
  Album,
  ArtistRef,
  HomeShelfItem,
  QuickPicksMode,
  SimilarRecommendation,
  Track,
} from '@/types/music';
import { songDao } from '@/db/dao';
import type { SpeedDialPin } from '@/services/storage';

import {
  filterTracksByPolicy,
  getSeedVideoId,
  hasBlockedArtist,
  isLocalTrack,
  normalizeArtistName,
  type QueueApiDeps,
  type QueueFilterPolicy,
} from './types';

const DAY_MS = 86_400_000;

export type RecommendationDao = Pick<
  typeof songDao,
  | 'upsertSong'
  | 'getSongById'
  | 'getSongsByIds'
  | 'getAlbumById'
  | 'getArtistById'
  | 'getPlaylistById'
  | 'hasRelatedSongs'
  | 'relatedSongs'
  | 'saveRelatedSongs'
  | 'quickPicks'
  | 'forgottenFavorites'
  | 'keepListening'
  | 'mostPlayedSongs'
  | 'mostPlayedArtists'
  | 'lastEventSongId'
  | 'recentSongs'
  | 'allSongs'
  | 'getBlockedArtistIds'
  | 'getBlockedArtistNames'
>;

function shuffleArray<T>(items: T[]): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of tracks) {
    if (!track.id || seen.has(track.id)) continue;
    seen.add(track.id);
    out.push(track);
  }
  return out;
}

async function getBlockedSets(
  dao: RecommendationDao
): Promise<{ blockedIds: Set<string>; blockedNames: Set<string> }> {
  const [ids, names] = await Promise.all([
    dao.getBlockedArtistIds(),
    dao.getBlockedArtistNames(),
  ]);
  return {
    blockedIds: new Set(ids),
    blockedNames: new Set(names.map(normalizeArtistName).filter(Boolean)),
  };
}

/**
 * YumaPlayer `RecoveryMaintenanceOps.recoverSong`:
 * Ensures the track is stored in SQLite, and if `!hasRelatedSongs(track.id)`,
 * fetches `next` -> `relatedEndpoint` -> `related` and populates `related_song_map`.
 */
export async function recoverSong(
  track: Track,
  deps: QueueApiDeps,
  dao: RecommendationDao = songDao
): Promise<number> {
  if (!track.id) return 0;

  await dao.upsertSong(track);

  if (isLocalTrack(track)) return 0;
  if (await dao.hasRelatedSongs(track.id)) return 0;
  if (!deps.fetchNext || !deps.fetchRelated) return 0;

  const seedId = getSeedVideoId(track);
  const nextResult = await deps.fetchNext({ videoId: seedId }, undefined, false);
  const relatedEndpoint = nextResult?.relatedEndpoint;
  if (!relatedEndpoint) return 0;

  const relatedPage = await deps.fetchRelated(relatedEndpoint);
  if (!relatedPage || relatedPage.songs.length === 0) return 0;

  await dao.saveRelatedSongs(track.id, relatedPage.songs);
  return relatedPage.songs.length;
}

function toQuickPickSample(
  songs: Track[],
  blockedIds: Set<string>,
  blockedNames: Set<string>
): Track[] {
  const filtered = dedupeTracks(
    songs.filter((song) => !hasBlockedArtist(song, blockedIds, blockedNames))
  );
  return shuffleArray(filtered).slice(0, 20);
}

async function quickPicksWithFallback(
  primary: Track[],
  dao: RecommendationDao,
  blockedIds: Set<string>,
  blockedNames: Set<string>
): Promise<Track[]> {
  const fromGraph = toQuickPickSample(primary, blockedIds, blockedNames);
  if (fromGraph.length > 0) return fromGraph;

  const fromRecent = toQuickPickSample(
    await dao.recentSongs(60),
    blockedIds,
    blockedNames
  );
  if (fromRecent.length > 0) return fromRecent;

  return toQuickPickSample(await dao.allSongs(), blockedIds, blockedNames);
}

/**
 * Port of YumaPlayer's `HomeQuickPicksManager`.
 * Supports `'quick_picks'` (with `recentSongs(60)` -> `allSongs()` fallback),
 * `'last_listen'`, and `'dont_show'`.
 */
export async function loadQuickPicks(
  mode: QuickPicksMode,
  dao: RecommendationDao = songDao
): Promise<Track[] | null> {
  if (mode === 'dont_show') return null;

  const { blockedIds, blockedNames } = await getBlockedSets(dao);

  if (mode === 'last_listen') {
    const lastSongId = await dao.lastEventSongId();
    if (lastSongId && (await dao.hasRelatedSongs(lastSongId))) {
      const related = await dao.relatedSongs(lastSongId);
      const sample = toQuickPickSample(related, blockedIds, blockedNames);
      if (sample.length > 0) return sample;
    }
  }

  const primary = await dao.quickPicks();
  return quickPicksWithFallback(primary, dao, blockedIds, blockedNames);
}

/**
 * Port of YumaPlayer's `HomeLocalRecommendationsUseCase.loadForgottenFavorites`.
 */
export async function loadForgottenFavorites(
  dao: RecommendationDao = songDao
): Promise<Track[]> {
  const [{ blockedIds, blockedNames }, songs] = await Promise.all([
    getBlockedSets(dao),
    dao.forgottenFavorites(),
  ]);
  const filtered = songs.filter(
    (song) => !hasBlockedArtist(song, blockedIds, blockedNames)
  );
  return shuffleArray(filtered).slice(0, 20);
}

/**
 * Port of YumaPlayer's `HomeLocalRecommendationsUseCase.loadKeepListening`.
 * Combines 14d songs (take 10) + albums (take 5) + artists (take 5), shuffled.
 */
export async function loadKeepListening(
  dao: RecommendationDao = songDao
): Promise<HomeShelfItem[]> {
  const [{ blockedIds, blockedNames }, data] = await Promise.all([
    getBlockedSets(dao),
    dao.keepListening(),
  ]);

  const songs: HomeShelfItem[] = shuffleArray(
    data.songs.filter((song) => !hasBlockedArtist(song, blockedIds, blockedNames))
  )
    .slice(0, 10)
    .map((track) => ({ kind: 'track', data: track }));

  const albums: HomeShelfItem[] = shuffleArray(
    data.albums.filter(
      (album: Album) =>
        Boolean(album.thumbnailUrl) &&
        !album.artists.some(
          (a) =>
            blockedIds.has(a.id) || blockedNames.has(normalizeArtistName(a.name))
        )
    )
  )
    .slice(0, 5)
    .map((album) => ({ kind: 'album', data: album }));

  const artists: HomeShelfItem[] = shuffleArray(
    data.artists.filter(
      (artist: ArtistRef) =>
        Boolean(artist.thumbnailUrl) &&
        !blockedIds.has(artist.id) &&
        !blockedNames.has(normalizeArtistName(artist.name))
    )
  )
    .slice(0, 5)
    .map((artist) => ({ kind: 'artist', data: artist }));

  return shuffleArray([...songs, ...albums, ...artists]);
}

/**
 * Port of YumaPlayer's `HomeLocalRecommendationsUseCase.loadSpeedDial`.
 */
export async function loadSpeedDial(
  pins: SpeedDialPin[],
  dao: RecommendationDao = songDao
): Promise<HomeShelfItem[]> {
  if (pins.length === 0) return [];

  const { blockedIds, blockedNames } = await getBlockedSets(dao);

  const songIds = pins.filter((p) => p.type === 'song').map((p) => p.id);
  const albumIds = pins.filter((p) => p.type === 'album').map((p) => p.id);
  const artistIds = pins.filter((p) => p.type === 'artist').map((p) => p.id);
  const playlistIds = pins.filter((p) => p.type === 'playlist').map((p) => p.id);

  const [songs, albums, artists, playlists] = await Promise.all([
    dao.getSongsByIds(songIds),
    Promise.all(albumIds.map((id) => dao.getAlbumById(id))),
    Promise.all(artistIds.map((id) => dao.getArtistById(id))),
    Promise.all(playlistIds.map((id) => dao.getPlaylistById(id))),
  ]);

  const songsById = new Map(songs.map((s) => [s.id, s]));
  const albumsById = new Map(
    albums.filter((a): a is NonNullable<typeof a> => a !== null).map((a) => [a.id, a])
  );
  const artistsById = new Map(
    artists.filter((a): a is NonNullable<typeof a> => a !== null).map((a) => [a.id, a])
  );
  const playlistsById = new Map(
    playlists.filter((p): p is NonNullable<typeof p> => p !== null).map((p) => [p.id, p])
  );

  const items: HomeShelfItem[] = [];
  for (const pin of pins) {
    if (pin.type === 'song') {
      const song = songsById.get(pin.id);
      if (song && !hasBlockedArtist(song, blockedIds, blockedNames)) {
        items.push({ kind: 'track', data: song });
      }
    } else if (pin.type === 'album') {
      const album = albumsById.get(pin.id);
      if (
        album &&
        !album.artists.some(
          (a) =>
            blockedIds.has(a.id) || blockedNames.has(normalizeArtistName(a.name))
        )
      ) {
        items.push({ kind: 'album', data: album });
      }
    } else if (pin.type === 'artist') {
      const artist = artistsById.get(pin.id);
      if (
        artist &&
        !blockedIds.has(artist.id) &&
        !blockedNames.has(normalizeArtistName(artist.name))
      ) {
        items.push({ kind: 'artist', data: artist });
      }
    } else if (pin.type === 'playlist') {
      const playlist = playlistsById.get(pin.id);
      if (playlist) {
        items.push({ kind: 'playlist', data: playlist });
      }
    }
  }

  return items;
}

/**
 * Port of YumaPlayer's `HomeSimilarRecommendationsUseCase`:
 * Picks up to 3 random top artists from last 14 days (falls back to all-time)
 * -> fetches `artist(id)` related sections, plus up to 2 random top songs
 * -> fetches `next` -> `related`. Filters by explicit/video/blocked policy.
 */
export async function loadSimilarRecommendations(
  dao: RecommendationDao = songDao,
  deps: QueueApiDeps = {},
  filterPolicy: QueueFilterPolicy = {}
): Promise<SimilarRecommendation[]> {
  const { blockedIds, blockedNames } = await getBlockedSets(dao);
  const effectivePolicy: QueueFilterPolicy = {
    ...filterPolicy,
    blockedArtistIds: filterPolicy.blockedArtistIds ?? blockedIds,
    blockedArtistNames: filterPolicy.blockedArtistNames ?? blockedNames,
  };

  const from14DaysAgo = Date.now() - DAY_MS * 14;

  let topArtists = (await dao.mostPlayedArtists(from14DaysAgo, 10)).filter(
    (a) => a.source !== 'local' && !a.id.startsWith('name:')
  );
  if (topArtists.length === 0) {
    topArtists = (await dao.mostPlayedArtists(0, 10)).filter(
      (a) => a.source !== 'local' && !a.id.startsWith('name:')
    );
  }

  const artistRecs: SimilarRecommendation[] = [];
  if (deps.fetchArtist) {
    for (const artist of shuffleArray(topArtists).slice(0, 3)) {
      try {
        const page = await deps.fetchArtist(artist.id);
        if (!page) continue;

        const tracks = filterTracksByPolicy(page.topSongs ?? [], effectivePolicy);
        const albums = (page.albums ?? []).filter(
          (a) =>
            !a.artists.some(
              (ar) =>
                blockedIds.has(ar.id) ||
                blockedNames.has(normalizeArtistName(ar.name))
            )
        );
        const relatedArtists = (page.relatedArtists ?? []).filter(
          (ar) =>
            !blockedIds.has(ar.id) &&
            !blockedNames.has(normalizeArtistName(ar.name))
        );

        const shelfItems: HomeShelfItem[] = shuffleArray([
          ...tracks.slice(0, 8).map((data): HomeShelfItem => ({ kind: 'track', data })),
          ...albums.slice(0, 4).map((data): HomeShelfItem => ({ kind: 'album', data })),
          ...relatedArtists
            .slice(0, 6)
            .map((data): HomeShelfItem => ({ kind: 'artist', data })),
        ]);

        if (shelfItems.length > 0) {
          artistRecs.push({
            seedId: artist.id,
            seedTitle: artist.name,
            seedType: 'artist',
            seedThumbnail: page.thumbnailUrl ?? artist.thumbnailUrl ?? null,
            items: shelfItems,
          });
        }
      } catch {
        // Skip failed artist seed.
      }
    }
  }

  let topSongs = (await dao.mostPlayedSongs(from14DaysAgo, 10)).filter(
    (s) => !isLocalTrack(s)
  );
  if (topSongs.length === 0) {
    topSongs = (await dao.mostPlayedSongs(0, 10)).filter((s) => !isLocalTrack(s));
  }

  const songRecs: SimilarRecommendation[] = [];
  if (deps.fetchNext && deps.fetchRelated) {
    for (const song of shuffleArray(topSongs).slice(0, 2)) {
      try {
        const seedId = getSeedVideoId(song);
        const nextResult = await deps.fetchNext({ videoId: seedId }, undefined, false);
        const relatedEndpoint = nextResult?.relatedEndpoint;
        if (!relatedEndpoint) continue;

        const relatedPage = await deps.fetchRelated(relatedEndpoint);
        if (!relatedPage) continue;

        const songs = filterTracksByPolicy(
          shuffleArray(relatedPage.songs),
          effectivePolicy
        ).slice(0, 8);
        const albums = shuffleArray(relatedPage.albums)
          .filter(
            (a) =>
              !a.artists.some(
                (ar) =>
                  blockedIds.has(ar.id) ||
                  blockedNames.has(normalizeArtistName(ar.name))
              )
          )
          .slice(0, 4);
        const artists = shuffleArray(relatedPage.artists)
          .filter(
            (ar) =>
              !blockedIds.has(ar.id) &&
              !blockedNames.has(normalizeArtistName(ar.name))
          )
          .slice(0, 4);
        const playlists = shuffleArray(relatedPage.playlists).slice(0, 4);

        const shelfItems: HomeShelfItem[] = shuffleArray([
          ...songs.map((data): HomeShelfItem => ({ kind: 'track', data })),
          ...albums.map((data): HomeShelfItem => ({ kind: 'album', data })),
          ...artists.map((data): HomeShelfItem => ({ kind: 'artist', data })),
          ...playlists.map((data): HomeShelfItem => ({ kind: 'playlist', data })),
        ]);

        if (shelfItems.length > 0) {
          songRecs.push({
            seedId: song.id,
            seedTitle: song.title,
            seedType: 'song',
            seedThumbnail: song.thumbnailUrl ?? null,
            items: shelfItems,
          });
        }
      } catch {
        // Skip failed song seed.
      }
    }
  }

  return shuffleArray([...artistRecs, ...songRecs]);
}
