/**
 * Lyric format parsers: TTML (Apple/BetterLyrics/YouLyPlus), enhanced word-synced LRC,
 * standard line-synced LRC, KRC word-synced, and plain text.
 */

import type { LyricLine, LyricWord } from '@/types/music';
import { decodeHtmlEntities } from '../utils';

export interface ParsedLyrics {
  lines: LyricLine[];
  synced: boolean;
  wordSynced: boolean;
  plainText: string;
}

function parseTimestampMs(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;

  // TTML seconds format like "12.345s"
  if (/^\d+(?:\.\d+)?s$/i.test(s)) {
    return Math.round(parseFloat(s.slice(0, -1)) * 1000);
  }
  // TTML milliseconds format like "12345ms"
  if (/^\d+(?:\.\d+)?ms$/i.test(s)) {
    return Math.round(parseFloat(s.slice(0, -2)));
  }

  // HH:MM:SS.mmm or MM:SS.mmm
  const parts = s.split(':');
  if (parts.length === 3) {
    const h = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    const sec = parseFloat(parts[2]) || 0;
    return Math.round((h * 3600 + m * 60 + sec) * 1000);
  }
  if (parts.length === 2) {
    const m = parseInt(parts[0], 10) || 0;
    const sec = parseFloat(parts[1]) || 0;
    return Math.round((m * 60 + sec) * 1000);
  }
  const num = parseFloat(s);
  return Number.isFinite(num) ? Math.round(num * 1000) : 0;
}

function stripTags(xml: string): string {
  return decodeHtmlEntities(xml.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

export function isTtmlString(raw: string): boolean {
  return /<(?:[A-Za-z_][\w.-]*:)?tt(?:\s|>)/i.test(raw.slice(0, 4096));
}

export function parseTtml(xml: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  let hasWords = false;

  const pRe = /<(?:[A-Za-z_][\w.-]*:)?p\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?p>/gi;
  let pMatch: RegExpExecArray | null;
  let idx = 0;

  while ((pMatch = pRe.exec(xml)) !== null) {
    const attrs = pMatch[1] ?? '';
    const inner = pMatch[2] ?? '';
    const beginAttr = attrs.match(/\bbegin="([^"]+)"/i)?.[1];
    const endAttr = attrs.match(/\bend="([^"]+)"/i)?.[1];
    const isBackground = /x-bg|role="x-bg"/i.test(attrs);

    const words: LyricWord[] = [];
    const spanRe = /<(?:[A-Za-z_][\w.-]*:)?span\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?span>/gi;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = spanRe.exec(inner)) !== null) {
      const sAttrs = sMatch[1] ?? '';
      const sText = stripTags(sMatch[2] ?? '');
      const sBegin = sAttrs.match(/\bbegin="([^"]+)"/i)?.[1];
      const sEnd = sAttrs.match(/\bend="([^"]+)"/i)?.[1];
      if (!sBegin || !sText) continue;
      if (/x-translation|x-roman/i.test(sAttrs)) continue;
      const startMs = parseTimestampMs(sBegin);
      const endMs = sEnd ? parseTimestampMs(sEnd) : startMs + 400;
      words.push({ text: sText, startMs, endMs: Math.max(startMs, endMs) });
    }

    // Extract clean text excluding nested translation/romanization spans
    const cleanedInner = inner.replace(
      /<(?:[A-Za-z_][\w.-]*:)?span\b[^>]*x-(?:translation|roman)[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?span>/gi,
      ''
    );
    const fullText = stripTags(cleanedInner);
    if (!fullText) continue;

    const timeMs = beginAttr
      ? parseTimestampMs(beginAttr)
      : words[0]?.startMs ?? 0;
    const endMs = endAttr
      ? parseTimestampMs(endAttr)
      : words.length > 0
        ? words[words.length - 1].endMs
        : undefined;

    if (words.length > 0) hasWords = true;

    lines.push({
      id: `ttml_${idx++}_${timeMs}`,
      timeMs,
      endMs,
      text: fullText,
      words: words.length > 0 ? words : undefined,
      isBackground,
    });
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);
  return {
    lines,
    synced: lines.length > 0,
    wordSynced: hasWords,
    plainText: lines.map((l) => l.text).join('\n'),
  };
}

export function parseLrc(raw: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  let hasWords = false;
  const rawLines = raw.split(/\r?\n/);

  const lineTagRe = /^((?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+)(.*)$/;
  const singleTagRe = /\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]/g;
  const wordTagRe = /<(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)>([^<]*)/g;

  let idx = 0;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const m = trimmed.match(lineTagRe);
    if (!m) continue;

    const tagBlock = m[1];
    const body = m[2] ?? '';

    const timestamps: number[] = [];
    singleTagRe.lastIndex = 0;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = singleTagRe.exec(tagBlock)) !== null) {
      timestamps.push(parseTimestampMs(tMatch[1].replace(/^(\d{1,3}:\d{2}):(\d{1,3})$/, '$1.$2')));
    }
    if (timestamps.length === 0) continue;

    // Parse enhanced word-synced tags <mm:ss.xxx>word
    const words: LyricWord[] = [];
    if (body.includes('<')) {
      wordTagRe.lastIndex = 0;
      let wMatch: RegExpExecArray | null;
      while ((wMatch = wordTagRe.exec(body)) !== null) {
        const startMs = parseTimestampMs(wMatch[1].replace(/^(\d{1,3}:\d{2}):(\d{1,3})$/, '$1.$2'));
        const wordText = decodeHtmlEntities(wMatch[2]).trim();
        if (!wordText) continue;
        if (words.length > 0) {
          words[words.length - 1].endMs = Math.max(words[words.length - 1].startMs, startMs);
        }
        words.push({ text: wordText, startMs, endMs: startMs + 450 });
      }
    }

    const plainLine = body.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    const text = decodeHtmlEntities(plainLine);
    if (!text) continue;
    if (words.length > 0) hasWords = true;

    for (const timeMs of timestamps) {
      lines.push({
        id: `lrc_${idx++}_${timeMs}`,
        timeMs,
        text,
        words: words.length > 0 ? words : undefined,
      });
    }
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].endMs === undefined && lines[i + 1].timeMs > lines[i].timeMs) {
      lines[i].endMs = lines[i + 1].timeMs;
    }
  }

  return {
    lines,
    synced: lines.length > 0,
    wordSynced: hasWords,
    plainText: lines.map((l) => l.text).join('\n'),
  };
}

/**
 * Parses KuGou KRC format `[startMs,durationMs]<wordOffset,wordDur,0>word`.
 */
export function parseKrc(raw: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  let hasWords = false;
  const krcLineRe = /^\[(\d+),(\d+)\](.*)$/;
  const krcWordRe = /<(\d+),(\d+),\d+>([^<]*)/g;
  let idx = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const m = rawLine.trim().match(krcLineRe);
    if (!m) continue;
    const startMs = parseInt(m[1], 10);
    const durMs = parseInt(m[2], 10);
    const body = m[3] ?? '';

    const words: LyricWord[] = [];
    krcWordRe.lastIndex = 0;
    let wm: RegExpExecArray | null;
    while ((wm = krcWordRe.exec(body)) !== null) {
      const wStart = startMs + parseInt(wm[1], 10);
      const wDur = parseInt(wm[2], 10);
      const text = wm[3];
      if (!text.trim()) continue;
      words.push({ text: text.trim(), startMs: wStart, endMs: wStart + Math.max(0, wDur) });
    }

    const fullText = body.replace(/<\d+,\d+,\d+>/g, '').trim();
    if (!fullText) continue;
    if (words.length > 0) hasWords = true;

    lines.push({
      id: `krc_${idx++}_${startMs}`,
      timeMs: startMs,
      endMs: startMs + durMs,
      text: decodeHtmlEntities(fullText),
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);
  return {
    lines,
    synced: lines.length > 0,
    wordSynced: hasWords,
    plainText: lines.map((l) => l.text).join('\n'),
  };
}

export function parsePlainLyrics(raw: string): ParsedLyrics {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((text, idx) => ({
      id: `plain_${idx}`,
      timeMs: 0,
      text: decodeHtmlEntities(text),
    }));
  return {
    lines,
    synced: false,
    wordSynced: false,
    plainText: lines.map((l) => l.text).join('\n'),
  };
}

export function parseAutoLyrics(raw: string): ParsedLyrics {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { lines: [], synced: false, wordSynced: false, plainText: '' };
  if (isTtmlString(trimmed)) return parseTtml(trimmed);
  if (/^\[\d+,\d+\]/m.test(trimmed)) return parseKrc(trimmed);
  if (/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(trimmed)) return parseLrc(trimmed);
  return parsePlainLyrics(trimmed);
}
