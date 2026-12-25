/**
 * 7-provider lyrics engine:
 * lrcred (ISRC TTML) -> youlyplus (binimum) -> betterlyrics -> unison -> lrclib -> kugou -> youtube.
 * Includes offline phonetic romanization, multi-tier translation waterfall, and AI lyric explanation.
 */

import { getDisplayAppVersion } from '@/constants/version';
import type {
  AiConfig,
  BrowseEndpoint,
  LyricLine,
  LyricsData,
  LyricsProviderId,
  Track,
} from '@/types/music';
import { InnerTube } from '../innertube';
import {
  buildSearchQuery,
  cleanVideoId,
  fetchJsonWithTimeout,
  fetchWithTimeout,
  isValidVideoId,
  scoreTrackMatch,
  stripTitleNoise,
} from '../utils';
import { parseAutoLyrics } from './parsers';
import { romanizeLyricLines } from './romanizer';

export * from './parsers';
export * from './romanizer';

const YOULYPLUS_MIRRORS = ['https://lyricsplus.binimum.org/'];

const LRCRED_BASE_URL = 'https://lrc.red/s';
const MONOCHROME_CATALOG_SEARCH_URL = 'https://conductor.monochrome.st/catalog/search/tracks';
const SHORTY_REPO_URL = 'https://github.com/satya1541/Shorty-SnbXD';
const SHORTY_CONTACT_EMAIL = 'satyastudy24@gmail.com';

function getLrcRedUserAgent(): string {
  return `Shorty/${getDisplayAppVersion()} (${SHORTY_REPO_URL}; ${SHORTY_CONTACT_EMAIL})`;
}

async function resolveTrackIsrc(track: Track): Promise<string | null> {
  const direct = track.isrc?.trim();
  if (direct && /^[A-Z0-9]{12}$/i.test(direct)) {
    return direct.toUpperCase();
  }
  const query = buildSearchQuery(track.artist, track.title);
  if (!query) return null;
  const data = await fetchJsonWithTimeout<{
    tracks?: Array<{
      title?: string;
      artistNames?: string[];
      artist?: string;
      duration?: number;
      isrc?: string | null;
      playable?: boolean;
    }>;
  }>(
    `${MONOCHROME_CATALOG_SEARCH_URL}?q=${encodeURIComponent(query)}&limit=5`,
    {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    },
    3_500
  );
  const rows = Array.isArray(data?.tracks) ? data.tracks : [];
  let bestIsrc: string | null = null;
  let bestScore = 0;
  for (const row of rows) {
    if (!row || row.playable === false || typeof row.isrc !== 'string') continue;
    const isrc = row.isrc.trim().toUpperCase();
    if (!/^[A-Z0-9]{12}$/.test(isrc)) continue;
    const artist = Array.isArray(row.artistNames)
      ? row.artistNames.map(String).join(', ')
      : String(row.artist ?? '');
    const durRaw = Number(row.duration ?? 0);
    const durationSec = durRaw > 10_000 ? Math.round(durRaw / 1000) : durRaw;
    const score = scoreTrackMatch(track, {
      title: String(row.title ?? ''),
      artist,
      durationSec: durationSec > 0 ? durationSec : undefined,
      isrc,
    });
    if (score >= 65 && score > bestScore) {
      bestScore = score;
      bestIsrc = isrc;
    }
  }
  return bestIsrc;
}

async function fetchLrcRed(track: Track): Promise<string | null> {
  const isrc = await resolveTrackIsrc(track);
  if (!isrc) return null;
  try {
    const res = await fetchWithTimeout(
      `${LRCRED_BASE_URL}/${encodeURIComponent(isrc)}.ttml`,
      {
        headers: {
          'User-Agent': getLrcRedUserAgent(),
          Accept: 'application/ttml+xml, text/xml, */*',
        },
      },
      5_000
    );
    if (!res.ok) return null;
    const body = (await res.text()).trim();
    return body.startsWith('<') ? body : null;
  } catch {
    return null;
  }
}

const UNISON_TRANSLATE_URL = 'https://unison.betterlyrics.org/translate';
const GOOGLE_PRIMARY_URL = 'https://translate.googleapis.com/translate_a/single';
const GOOGLE_FALLBACK_URL = 'https://clients5.google.com/translate_a/single';

function base64DecodeUtf8(input: string): string {
  try {
    if (typeof atob === 'function') {
      const binary = atob(input);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8').decode(bytes);
      }
      return binary;
    }
  } catch {
    // Fall through
  }
  return '';
}

function formatLrcTimestamp(timeMs: number, bracketed: boolean): string {
  const safe = Math.max(0, Math.round(timeMs));
  const m = Math.floor(safe / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const ms = safe % 1000;
  const ts = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  return bracketed ? `[${ts}]` : `<${ts}>`;
}

async function fetchBetterLyrics(track: Track): Promise<string | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const base = 'https://lyrics-api.boidu.dev/';
  const endpoints = ['getLyrics', 'kugou/getLyrics', 'qq/getLyrics'];

  for (const ep of endpoints) {
    const qs = new URLSearchParams({ s: title, a: artist });
    if (track.albumName) qs.set('al', track.albumName);
    if (track.durationSec > 0) qs.set('d', String(Math.round(track.durationSec)));
    try {
      const res = await fetchWithTimeout(`${base}${ep}?${qs.toString()}`, {}, 6_000);
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim()) continue;
      if (text.trim().startsWith('<')) return text;
      const json = JSON.parse(text) as { ttml?: string; lyrics?: string; data?: { ttml?: string; lyrics?: string } };
      const content = json.ttml ?? json.lyrics ?? json.data?.ttml ?? json.data?.lyrics;
      if (typeof content === 'string' && content.trim()) return content;
    } catch {
      // Try next endpoint
    }
  }
  return null;
}

async function fetchYouLyPlus(track: Track): Promise<string | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const qs = new URLSearchParams({ title, artist });
  if (track.albumName) qs.set('album', track.albumName);
  if (track.durationSec > 0) qs.set('duration', String(Math.round(track.durationSec)));

  for (const mirror of YOULYPLUS_MIRRORS) {
    // 1. Try word-synced TTML
    try {
      const res = await fetchWithTimeout(
        `${mirror}v1/ttml/get?${qs.toString()}`,
        { headers: { Accept: 'application/json', 'User-Agent': 'ArchiveTune' } },
        5_000
      );
      if (res.ok) {
        const body = (await res.text()).trim();
        if (body.startsWith('<')) return body;
        const parsed = JSON.parse(body) as { ttml?: string };
        if (parsed.ttml?.trim().startsWith('<')) return parsed.ttml;
      }
    } catch {
      // Try v2 on same mirror
    }

    // 2. Try v2 JSON lyrics -> enhanced LRC
    try {
      const data = await fetchJsonWithTimeout<{
        type?: string;
        lyrics?: Array<{
          time?: number;
          text?: string;
          syllabus?: Array<{ time?: number; text?: string }>;
        }>;
      }>(
        `${mirror}v2/lyrics/get?${qs.toString()}`,
        { headers: { Accept: 'application/json', 'User-Agent': 'ArchiveTune' } },
        5_000
      );
      const lines = data?.lyrics ?? [];
      if (lines.length === 0) continue;
      const timed = lines.filter((l) => typeof l.time === 'number');
      if (timed.length > 0) {
        return timed
          .map((line) => {
            const prefix = formatLrcTimestamp(line.time ?? 0, true);
            const syl = (line.syllabus ?? []).filter((s) => s.text && typeof s.time === 'number');
            if (data?.type?.toLowerCase() === 'word' && syl.length > 0) {
              return prefix + syl.map((s) => formatLrcTimestamp(s.time ?? 0, false) + s.text).join('');
            }
            return prefix + (line.text ?? '');
          })
          .join('\n');
      }
      const plain = lines.map((l) => l.text?.trim() ?? '').filter(Boolean).join('\n');
      if (plain) return plain;
    } catch {
      // Try next mirror
    }
  }
  return null;
}

async function fetchLrcLib(track: Track): Promise<string | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;

  // 1. Exact get endpoint
  const getQs = new URLSearchParams({ track_name: title, artist_name: artist });
  if (track.albumName) getQs.set('album_name', track.albumName);
  if (track.durationSec > 0) getQs.set('duration', String(Math.round(track.durationSec)));
  const exact = await fetchJsonWithTimeout<{ syncedLyrics?: string; plainLyrics?: string }>(
    `https://lrclib.net/api/get?${getQs.toString()}`,
    { headers: { Accept: 'application/json' } },
    6_000
  );
  if (exact?.syncedLyrics?.trim()) return exact.syncedLyrics;
  if (exact?.plainLyrics?.trim()) return exact.plainLyrics;

  // 2. Search fallback
  const searchQs = new URLSearchParams({ track_name: title, artist_name: artist });
  const results = await fetchJsonWithTimeout<
    Array<{ syncedLyrics?: string; plainLyrics?: string; duration?: number }>
  >(`https://lrclib.net/api/search?${searchQs.toString()}`, {}, 6_000);
  if (!Array.isArray(results) || results.length === 0) return null;

  const targetDur = track.durationSec || 0;
  const sorted = [...results].sort((a, b) => {
    const aSync = a.syncedLyrics?.trim() ? 1 : 0;
    const bSync = b.syncedLyrics?.trim() ? 1 : 0;
    if (aSync !== bSync) return bSync - aSync;
    if (targetDur > 0) {
      return Math.abs((a.duration ?? 0) - targetDur) - Math.abs((b.duration ?? 0) - targetDur);
    }
    return 0;
  });
  return sorted[0]?.syncedLyrics?.trim() || sorted[0]?.plainLyrics?.trim() || null;
}

async function fetchKuGou(track: Track): Promise<string | null> {
  const title = stripTitleNoise(track.title);
  const artist = track.artist.split(',')[0]?.trim() || track.artist;
  const keyword = `${title} - ${artist}`;
  const durMs = track.durationSec > 0 ? Math.round(track.durationSec * 1000) : 0;

  try {
    const searchUrl =
      `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc` +
      `${durMs > 0 ? `&duration=${durMs}` : ''}&keyword=${encodeURIComponent(keyword)}`;
    const searchData = await fetchJsonWithTimeout<{
      candidates?: Array<{ id?: number | string; accesskey?: string }>;
    }>(searchUrl, {}, 6_000);
    const candidate = searchData?.candidates?.[0];
    if (!candidate?.id || !candidate?.accesskey) return null;

    // Try LRC first (more universally reliable across mobile decoders)
    const dlUrl =
      `https://lyrics.kugou.com/download?fmt=lrc&charset=utf8&client=pc&ver=1` +
      `&id=${encodeURIComponent(String(candidate.id))}&accesskey=${encodeURIComponent(candidate.accesskey)}`;
    const dlData = await fetchJsonWithTimeout<{ content?: string }>(dlUrl, {}, 6_000);
    if (!dlData?.content) return null;
    const decoded = base64DecodeUtf8(dlData.content);
    return decoded.trim() || null;
  } catch {
    return null;
  }
}

async function fetchUnison(track: Track): Promise<string | null> {
  const ytId = track.youtubeId || (track.source === 'youtube' ? track.id : null);
  if (ytId && isValidVideoId(ytId)) {
    const byId = await fetchJsonWithTimeout<{ success?: boolean; data?: { lyrics?: string } }>(
      `https://unison.boidu.dev/lyrics?v=${encodeURIComponent(cleanVideoId(ytId))}`,
      {},
      6_000
    );
    if (byId?.success && byId.data?.lyrics?.trim()) return byId.data.lyrics;
  }

  const qs = new URLSearchParams({
    song: stripTitleNoise(track.title),
    artist: track.artist.split(',')[0]?.trim() || track.artist,
  });
  if (track.albumName) qs.set('album', track.albumName);
  if (track.durationSec > 0) qs.set('duration', String(Math.round(track.durationSec)));
  const byMeta = await fetchJsonWithTimeout<{ success?: boolean; data?: { lyrics?: string } }>(
    `https://unison.boidu.dev/lyrics?${qs.toString()}`,
    {},
    6_000
  );
  return byMeta?.success && byMeta.data?.lyrics?.trim() ? byMeta.data.lyrics : null;
}

async function fetchYouTubeLyrics(
  track: Track,
  lyricsEndpoint?: BrowseEndpoint | null
): Promise<string | null> {
  if (lyricsEndpoint?.browseId) {
    return InnerTube.getLyricsFromBrowse(lyricsEndpoint);
  }
  const ytId = track.youtubeId || (track.source === 'youtube' ? track.id : null);
  if (!ytId || !isValidVideoId(ytId)) return null;
  const next = await InnerTube.next({ videoId: cleanVideoId(ytId) }, undefined, false);
  if (!next.lyricsEndpoint) return null;
  return InnerTube.getLyricsFromBrowse(next.lyricsEndpoint);
}

const PROVIDER_PRIORITY: readonly LyricsProviderId[] = [
  'lrcred',
  'youlyplus',
  'betterlyrics',
  'unison',
  'lrclib',
  'kugou',
  'youtube',
];

export interface FetchLyricsOptions {
  lyricsEndpoint?: BrowseEndpoint | null;
  romanize?: boolean;
  preferredProvider?: LyricsProviderId;
}

/**
 * Fetches lyrics across all 7 providers concurrently, selecting the highest-quality
 * word-synced or line-synced result according to priority.
 */
export async function fetchLyrics(
  track: Track,
  opts: FetchLyricsOptions = {}
): Promise<LyricsData | null> {
  if (!track?.title) return null;

  const providers: Record<LyricsProviderId, () => Promise<string | null>> = {
    lrcred: () => fetchLrcRed(track),
    betterlyrics: () => fetchBetterLyrics(track),
    youlyplus: () => fetchYouLyPlus(track),
    lrclib: () => fetchLrcLib(track),
    kugou: () => fetchKuGou(track),
    simpmusic: async () => null,
    unison: () => fetchUnison(track),
    youtube: () => fetchYouTubeLyrics(track, opts.lyricsEndpoint),
    custom: async () => null,
  };

  const order = opts.preferredProvider
    ? [opts.preferredProvider, ...PROVIDER_PRIORITY.filter((p) => p !== opts.preferredProvider)]
    : [...PROVIDER_PRIORITY];

  const settled = await Promise.allSettled(
    order.map(async (provider) => {
      const raw = await providers[provider]();
      if (!raw || !raw.trim()) return null;
      const parsed = parseAutoLyrics(raw);
      if (parsed.lines.length === 0) return null;
      return { provider, parsed };
    })
  );

  let bestWord: { provider: LyricsProviderId; parsed: ReturnType<typeof parseAutoLyrics> } | null = null;
  let bestSynced: { provider: LyricsProviderId; parsed: ReturnType<typeof parseAutoLyrics> } | null = null;
  let bestPlain: { provider: LyricsProviderId; parsed: ReturnType<typeof parseAutoLyrics> } | null = null;

  for (const s of settled) {
    if (s.status !== 'fulfilled' || !s.value) continue;
    const { parsed } = s.value;
    if (parsed.wordSynced && !bestWord) bestWord = s.value;
    else if (parsed.synced && !bestSynced) bestSynced = s.value;
    else if (!bestPlain) bestPlain = s.value;
  }

  const chosen = bestWord ?? bestSynced ?? bestPlain;
  if (!chosen) return null;

  const lines = opts.romanize ? romanizeLyricLines(chosen.parsed.lines) : chosen.parsed.lines;
  return {
    trackId: track.id,
    provider: chosen.provider,
    synced: chosen.parsed.synced,
    wordSynced: chosen.parsed.wordSynced,
    lines,
    plainText: chosen.parsed.plainText,
    fetchedAt: Date.now(),
  };
}

// ─── AI Helper (OpenAI / Gemini / Claude / OpenRouter / Custom) ───

async function callAiChat(
  aiConfig: AiConfig,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number = 18_000
): Promise<string | null> {
  if (!aiConfig || aiConfig.provider === 'none' || !aiConfig.apiKey?.trim()) return null;
  const apiKey = aiConfig.apiKey.trim();
  const baseUrl = (aiConfig.baseUrl || '').trim().replace(/\/+$/, '');

  try {
    if (aiConfig.provider === 'gemini') {
      const model = aiConfig.model?.trim() || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.2 },
          }),
        },
        timeoutMs
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    }

    if (aiConfig.provider === 'claude') {
      const model = aiConfig.model?.trim() || 'claude-3-5-haiku-latest';
      const res = await fetchWithTimeout(
        'https://api.anthropic.com/v1/messages',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 2048,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
        },
        timeoutMs
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { content?: Array<{ text?: string }> };
      return json.content?.[0]?.text ?? null;
    }

    // OpenAI / OpenRouter / Custom OpenAI-compatible
    const defaultBase =
      aiConfig.provider === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : 'https://api.openai.com/v1';
    const endpoint = `${baseUrl || defaultBase}/chat/completions`;
    const model =
      aiConfig.model?.trim() ||
      (aiConfig.provider === 'openrouter' ? 'openai/gpt-4o-mini' : 'gpt-4o-mini');
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      },
      timeoutMs
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return json.choices?.[0]?.message?.content ?? null;
  } catch {
    return null;
  }
}

async function googleTranslateBatch(
  baseUrl: string,
  clientParam: string,
  text: string,
  targetLang: string
): Promise<string | null> {
  const url = `${baseUrl}?client=${encodeURIComponent(clientParam)}&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout<unknown>(url, {}, 7_000);
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  let combined = '';
  for (const seg of data[0]) {
    if (Array.isArray(seg) && typeof seg[0] === 'string') combined += seg[0];
  }
  return combined || null;
}

/**
 * Translates lyric lines using the waterfall:
 * BYO-Key AI -> unison.betterlyrics.org/translate -> translate.googleapis.com -> clients5.google.com.
 */
export async function translateLyrics(
  lines: readonly LyricLine[],
  targetLang: string = 'en',
  aiConfig?: AiConfig | null
): Promise<LyricLine[]> {
  if (lines.length === 0) return [];
  const texts = lines.map((l) => l.text);
  const lang = targetLang.trim().toLowerCase() || 'en';

  // 1. BYO-Key AI
  if (aiConfig && aiConfig.provider !== 'none' && aiConfig.apiKey?.trim()) {
    const aiOut = await callAiChat(
      aiConfig,
      `Translate each lyric line naturally into "${lang}". Return ONLY a JSON array of ${texts.length} translated strings in the exact same order.`,
      JSON.stringify(texts)
    );
    if (aiOut) {
      try {
        const start = aiOut.indexOf('[');
        const end = aiOut.lastIndexOf(']');
        if (start !== -1 && end > start) {
          const parsed = JSON.parse(aiOut.slice(start, end + 1)) as unknown;
          if (Array.isArray(parsed) && parsed.length === texts.length) {
            return lines.map((line, i) => ({
              ...line,
              translated: typeof parsed[i] === 'string' && parsed[i].trim() ? parsed[i].trim() : line.text,
            }));
          }
        }
      } catch {
        // Fall through to Unison
      }
    }
  }

  // 2. Unison translate
  try {
    const res = await fetchWithTimeout(
      UNISON_TRANSLATE_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ lines: texts, to: lang }),
      },
      7_000
    );
    if (res.ok) {
      const json = (await res.json()) as {
        lines?: Array<string | { translation?: string; needsTranslation?: boolean }>;
        translations?: string[];
      };
      if (Array.isArray(json.lines) && json.lines.length === texts.length) {
        return lines.map((line, i) => {
          const entry = json.lines?.[i];
          if (typeof entry === 'string') return { ...line, translated: entry.trim() || line.text };
          if (entry && entry.needsTranslation === false) return { ...line, translated: line.text };
          return { ...line, translated: entry?.translation?.trim() || line.text };
        });
      }
      if (Array.isArray(json.translations) && json.translations.length === texts.length) {
        return lines.map((line, i) => ({
          ...line,
          translated: json.translations?.[i]?.trim() || line.text,
        }));
      }
    }
  } catch {
    // Fall through to Google Translate
  }

  // 3. Google Translate primary -> clients5 fallback
  const sep = '\n\n;\n\n';
  const joined = texts.join(sep);
  const translated =
    (await googleTranslateBatch(GOOGLE_PRIMARY_URL, 'gtx', joined, lang)) ??
    (await googleTranslateBatch(GOOGLE_FALLBACK_URL, 'dict-chrome-ex', joined, lang));

  if (translated) {
    const parts = translated.split(/\n\s*;\s*\n/);
    if (parts.length === texts.length) {
      return lines.map((line, i) => ({
        ...line,
        translated: parts[i]?.trim() || line.text,
      }));
    }
  }

  return [...lines];
}

/**
 * Explains song lyric meaning using the user's configured BYO-Key AI provider.
 */
export async function explainLyricsWithAi(
  lines: readonly LyricLine[],
  track: Pick<Track, 'title' | 'artist' | 'albumName'>,
  aiConfig: AiConfig
): Promise<string | null> {
  if (!aiConfig || aiConfig.provider === 'none' || !aiConfig.apiKey?.trim()) {
    return null;
  }
  const lyricSample = lines
    .map((l) => l.text)
    .filter(Boolean)
    .slice(0, 80)
    .join('\n');
  if (!lyricSample) return null;

  const lang = aiConfig.targetLanguage?.trim() || 'English';
  return callAiChat(
    aiConfig,
    `You are a concise, insightful music critic. Explain the meaning, themes, and emotional arc of the song lyrics in ${lang}. Use short clear paragraphs.`,
    `Song: ${track.title} by ${track.artist}${track.albumName ? ` (Album: ${track.albumName})` : ''}\n\nLyrics:\n${lyricSample}`
  );
}
