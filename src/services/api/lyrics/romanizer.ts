/**
 * Lightweight zero-dependency phonetic romanizer for Hindi/Devanagari, Korean Hangul,
 * Japanese Kana (Hiragana/Katakana), Cyrillic, and Arabic scripts.
 */

import type { LyricLine } from '@/types/music';

const NON_LATIN_RE = /[\u3040-\u30ff\uac00-\ud7af\u0900-\u097f\u0400-\u04ff\u0600-\u06ff]/;

const HANGUL_CHO = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's',
  'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
] as const;

const HANGUL_JUNG = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa',
  'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
] as const;

const HANGUL_JONG = [
  '', 'k', 'kk', 'k', 'n', 'n', 'n', 't', 'l', 'k',
  'm', 'p', 't', 't', 'p', 'l', 'm', 'p', 'p', 't',
  't', 'ng', 't', 't', 'k', 't', 'p', 't',
] as const;

const KANA_DIGRAPHS: Record<string, string> = {
  キャ: 'kya', キュ: 'kyu', キョ: 'kyo', シャ: 'sha', シュ: 'shu', ショ: 'sho',
  チャ: 'cha', チュ: 'chu', チョ: 'cho', ニャ: 'nya', ニュ: 'nyu', ニョ: 'nyo',
  ヒャ: 'hya', ヒュ: 'hyu', ヒョ: 'hyo', ミャ: 'mya', ミュ: 'myu', ミョ: 'myo',
  リャ: 'rya', リュ: 'ryu', リョ: 'ryo', ギャ: 'gya', ギュ: 'gyu', ギョ: 'gyo',
  ジャ: 'ja', ジュ: 'ju', ジョ: 'jo', ビャ: 'bya', ビュ: 'byu', ビョ: 'byo',
  ピャ: 'pya', ピュ: 'pyu', ピョ: 'pyo', ファ: 'fa', フィ: 'fi', フェ: 'fe', フォ: 'fo',
};

const KANA_SINGLE: Record<string, string> = {
  ア: 'a', イ: 'i', ウ: 'u', エ: 'e', オ: 'o',
  カ: 'ka', キ: 'ki', ク: 'ku', ケ: 'ke', コ: 'ko',
  サ: 'sa', シ: 'shi', ス: 'su', セ: 'se', ソ: 'so',
  タ: 'ta', チ: 'chi', ツ: 'tsu', テ: 'te', ト: 'to',
  ナ: 'na', ニ: 'ni', ヌ: 'nu', ネ: 'ne', ノ: 'no',
  ハ: 'ha', ヒ: 'hi', フ: 'fu', ヘ: 'he', ホ: 'ho',
  マ: 'ma', ミ: 'mi', ム: 'mu', メ: 'me', モ: 'mo',
  ヤ: 'ya', ユ: 'yu', ヨ: 'yo',
  ラ: 'ra', リ: 'ri', ル: 'ru', レ: 're', ロ: 'ro',
  ワ: 'wa', ヲ: 'o', ン: 'n',
  ガ: 'ga', ギ: 'gi', グ: 'gu', ゲ: 'ge', ゴ: 'go',
  ザ: 'za', ジ: 'ji', ズ: 'zu', ゼ: 'ze', ゾ: 'zo',
  ダ: 'da', ヂ: 'ji', ヅ: 'zu', デ: 'de', ド: 'do',
  バ: 'ba', ビ: 'bi', ブ: 'bu', ベ: 'be', ボ: 'bo',
  パ: 'pa', ピ: 'pi', プ: 'pu', ペ: 'pe', ポ: 'po',
  ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o',
  ャ: 'ya', ュ: 'yu', ョ: 'yo', ヴ: 'vu',
};

const DEVANAGARI_VOWELS: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo',
  ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ॲ: 'a', ऑ: 'o',
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  '\u093E': 'aa', '\u093F': 'i', '\u0940': 'ee', '\u0941': 'u',
  '\u0942': 'oo', '\u0943': 'ri', '\u0947': 'e', '\u0948': 'ai',
  '\u094B': 'o', '\u094C': 'au', '\u0945': 'a', '\u0949': 'o',
};

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'ng',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'ny',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h', ळ: 'l',
  '\u0958': 'q', '\u0959': 'kh', '\u095A': 'gh', '\u095B': 'z',
  '\u095C': 'd', '\u095D': 'dh', '\u095E': 'f', '\u095F': 'y',
};

const CYRILLIC_MAP: Record<string, string> = {
  А: 'A', а: 'a', Б: 'B', б: 'b', В: 'V', в: 'v', Г: 'G', г: 'g',
  Д: 'D', д: 'd', Е: 'E', е: 'e', Ё: 'Yo', ё: 'yo', Ж: 'Zh', ж: 'zh',
  З: 'Z', з: 'z', И: 'I', и: 'i', Й: 'Y', й: 'y', К: 'K', к: 'k',
  Л: 'L', л: 'l', М: 'M', м: 'm', Н: 'N', н: 'n', О: 'O', о: 'o',
  П: 'P', п: 'p', Р: 'R', р: 'r', С: 'S', с: 's', Т: 'T', т: 't',
  У: 'U', у: 'u', Ф: 'F', ф: 'f', Х: 'Kh', х: 'kh', Ц: 'Ts', ц: 'ts',
  Ч: 'Ch', ч: 'ch', Ш: 'Sh', ш: 'sh', Щ: 'Shch', щ: 'shch',
  Ъ: '', ъ: '', Ы: 'Y', ы: 'y', Ь: '', ь: '',
  Э: 'E', э: 'e', Ю: 'Yu', ю: 'yu', Я: 'Ya', я: 'ya',
  І: 'I', і: 'i', Ї: 'Yi', ї: 'yi', Є: 'Ye', є: 'ye',
};

export function needsRomanization(text: string): boolean {
  return Boolean(text && NON_LATIN_RE.test(text));
}

function romanizeHangul(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = code - 0xac00;
      const cho = Math.floor(idx / (21 * 28));
      const jung = Math.floor((idx % (21 * 28)) / 28);
      const jong = idx % 28;
      out += (HANGUL_CHO[cho] ?? '') + (HANGUL_JUNG[jung] ?? '') + (HANGUL_JONG[jong] ?? '');
    } else {
      out += text[i];
    }
  }
  return out;
}

function romanizeKana(text: string): string {
  let kata = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    kata += code >= 0x3041 && code <= 0x3096 ? String.fromCharCode(code + 0x60) : text[i];
  }
  let out = '';
  let i = 0;
  while (i < kata.length) {
    const ch = kata[i];
    if (ch === 'ッ') {
      const next = KANA_DIGRAPHS[kata.slice(i + 1, i + 3)] ?? KANA_SINGLE[kata[i + 1]] ?? '';
      if (next && /^[bcdfghjklmnpqrstvwxyz]/i.test(next)) out += next[0];
      i++;
      continue;
    }
    if (ch === 'ー') {
      const prev = out[out.length - 1];
      if (prev && /[aeiou]/i.test(prev)) out += prev === 'o' ? 'u' : prev;
      i++;
      continue;
    }
    const two = kata.slice(i, i + 2);
    if (KANA_DIGRAPHS[two]) {
      out += KANA_DIGRAPHS[two];
      i += 2;
      continue;
    }
    out += KANA_SINGLE[ch] ?? ch;
    i++;
  }
  return out;
}

const NUKTA_MAP: Record<string, string> = {
  '\u0915': 'q',  // क + ़ = क़
  '\u0916': 'kh', // ख + ़ = ख़
  '\u0917': 'gh', // ग + ़ = ग़
  '\u091C': 'z',  // ज + ़ = ज़
  '\u0921': 'r',  // ड + ़ = ड़
  '\u0922': 'rh', // ढ + ़ = ढ़
  '\u092B': 'f',  // फ + ़ = फ़
  '\u092F': 'y',  // य + ़ = य़
  '\u0930': 'r',  // र + ़
};

function romanizeDevanagari(text: string): string {
  // Normalize precomposed nukta forms so combining \u093C never leaks into output
  const normalized = text
    .replace(/\u0958/g, 'q')
    .replace(/\u0959/g, 'kh')
    .replace(/\u095A/g, 'gh')
    .replace(/\u095B/g, 'z')
    .replace(/\u095C/g, 'r')
    .replace(/\u095D/g, 'rh')
    .replace(/\u095E/g, 'f')
    .replace(/\u095F/g, 'y');

  let out = '';
  let i = 0;
  const n = normalized.length;
  while (i < n) {
    const ch = normalized[i];
    // Swallow any stray nukta combining mark so it never renders as a dotted circle
    if (ch === '\u093C') {
      i++;
      continue;
    }
    if (DEVANAGARI_VOWELS[ch]) {
      out += DEVANAGARI_VOWELS[ch];
      i++;
      continue;
    }
    if (ch === '\u0902' || ch === '\u0901') {
      out += 'n';
      i++;
      continue;
    }
    if (ch === '\u0903') {
      out += 'h';
      i++;
      continue;
    }
    if (DEVANAGARI_CONSONANTS[ch]) {
      let step = 1;
      let cons = DEVANAGARI_CONSONANTS[ch];
      // Consume combining nukta right after consonant (e.g. ड + ़ = ड़)
      if (normalized[i + 1] === '\u093C') {
        cons = NUKTA_MAP[ch] ?? cons;
        step = 2;
      }
      const next = normalized[i + step] ?? '';
      if (next === '\u094D') {
        out += cons;
        i += step + 1;
      } else if (DEVANAGARI_MATRAS[next]) {
        out += cons + DEVANAGARI_MATRAS[next];
        i += step + 1;
      } else {
        const isDev = (c: string) => c.charCodeAt(0) >= 0x0900 && c.charCodeAt(0) <= 0x097f;
        const atWordEnd = !next || !isDev(next);
        const hadPrev = i > 0 && isDev(normalized[i - 1]);
        out += atWordEnd && hadPrev && ch !== 'य' ? cons : cons + 'a';
        i += step;
      }
      continue;
    }
    out += DEVANAGARI_MATRAS[ch] ?? (ch === '।' || ch === '॥' ? '.' : ch);
    i++;
  }
  // Guarantee no stray combining nukta or replacement glyph ever reaches UI
  return out.replace(/[\u093C\uFFFD]/g, '');
}

function romanizeCyrillic(text: string): string {
  let out = '';
  for (const ch of text) out += CYRILLIC_MAP[ch] ?? ch;
  return out;
}

export function romanizeText(text: string): string | null {
  if (!needsRomanization(text)) return null;
  let result = text;
  if (/[\uAC00-\uD7A3]/.test(result)) result = romanizeHangul(result);
  if (/[\u3040-\u30FF]/.test(result)) result = romanizeKana(result);
  if (/[\u0900-\u097F]/.test(result)) result = romanizeDevanagari(result);
  if (/[\u0400-\u04FF]/.test(result)) result = romanizeCyrillic(result);
  const cleaned = result.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.toLowerCase() === text.trim().toLowerCase()) return null;
  return cleaned;
}

export function romanizeLyricLines(lines: readonly LyricLine[]): LyricLine[] {
  return lines.map((line) => {
    if (line.romanized?.trim() && !/[\u093C\uFFFD]/.test(line.romanized)) return line;
    const rom = romanizeText(line.text);
    return rom ? { ...line, romanized: rom } : line;
  });
}
