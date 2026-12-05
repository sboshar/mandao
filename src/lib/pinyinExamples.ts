/**
 * Example characters and words for one pinyin syllable and tone.
 *
 * Examples come from the HSK vocabulary lists first, easiest level and most
 * frequent first, so a learner sees 波 "wave" and 爸爸 rather than 檗 or
 * 譒. CC-CEDICT only fills in where HSK has nothing for a syllable, ranked by
 * how many dictionary entries a character appears in (人 heads thousands of
 * compounds, an archaic variant heads none).
 */
import hskWords from '../data/hskWords.json';
import { allDictEntries, lookup, type DictEntry } from './cedict';
import type { ToneNumber } from './pinyinChart';

export interface ExampleChar {
  char: string;
  /** Numbered reading, e.g. "ma1". */
  reading: string;
  gloss: string;
  /** HSK level (1 easiest) of the easiest word using this character in this reading. */
  level?: number;
  /**
   * Whether every CC-CEDICT reading of this character is this one. Only these
   * are safe to send to text-to-speech: 了 would be read "le", not "liǎo".
   */
  unambiguous: boolean;
}

export interface ExampleWord {
  word: string;
  /** Numbered pinyin of the whole word, e.g. "ma1 ma5". */
  reading: string;
  gloss: string;
  level?: number;
}

/** [word, numbered pinyin, HSK level, frequency rank, meaning], easiest first. */
type HskRow = [string, string, number, number, string];
const HSK = hskWords as HskRow[];

interface CharUse {
  level: number;
  /** The HSK row that first used this character in this reading. */
  row: HskRow;
  /** The character's own HSK entry, when it is a word by itself. */
  self?: HskRow;
}

let hskByReading: Map<string, Map<string, CharUse>> | null = null;
let commonness: Map<string, number> | null = null;
let cedictByReading: Map<string, DictEntry[]> | null = null;

function buildHsk() {
  if (hskByReading) return;
  hskByReading = new Map();
  for (const row of HSK) {
    const chars = Array.from(row[0]);
    const syls = row[1].split(' ');
    chars.forEach((c, i) => {
      const reading = syls[i];
      let uses = hskByReading!.get(reading);
      if (!uses) hskByReading!.set(reading, (uses = new Map()));
      const use = uses.get(c);
      // Rows are sorted easiest first, so the first row seen sets the level.
      if (!use) uses.set(c, { level: row[2], row, self: chars.length === 1 ? row : undefined });
      else if (chars.length === 1 && !use.self) use.self = row;
    });
  }
}

function buildCedict() {
  if (commonness && cedictByReading) return;
  commonness = new Map();
  cedictByReading = new Map();
  for (const e of allDictEntries()) {
    const chars = Array.from(e.simplified);
    if (chars.length > 1) {
      for (const c of new Set(chars)) commonness.set(c, (commonness.get(c) ?? 0) + 1);
    } else if (!/[A-Z]/.test(e.pinyin)) {
      // Capitalised readings are proper nouns: 波 Bo1 is "Poland", 波 bo1 is "wave".
      const key = e.pinyin.trim().toLowerCase();
      const list = cedictByReading.get(key);
      if (list) list.push(e);
      else cedictByReading.set(key, [e]);
    }
  }
}

/** Glosses that say nothing about meaning to a learner. */
const UNHELPFUL =
  /^(surname|variant of|old variant of|archaic variant of|used in|\(used |see |also pr\.|Taiwan pr\.|abbr\. for|\(Tw\)|\(bound form\)$)/i;

function usefulGloss(english: string): string | null {
  const glosses = english.split('/').map((g) => g.trim()).filter(Boolean);
  return glosses.find((g) => !UNHELPFUL.test(g) && !g.startsWith('CL:')) ?? null;
}

/** Drop register tags that mean nothing to a learner: "(Tw) (coll.) what?" → "what?". */
function clean(gloss: string): string {
  return gloss.replace(/^(\((Tw|coll\.|bound form|dialect)\)\s*)+/i, '') || gloss;
}

function cedictGloss(char: string, reading: string): string | null {
  buildCedict();
  for (const e of cedictByReading!.get(reading) ?? []) {
    if (e.simplified !== char) continue;
    // Skip glosses that just echo the sound, like 妈 "ma".
    const syllable = reading.replace(/[1-5]$/, '');
    const g = e.english
      .split('/')
      .map((x) => x.trim())
      .find((x) => x && x.toLowerCase() !== syllable && usefulGloss(x));
    if (g) return g;
  }
  return null;
}

/**
 * Whether text-to-speech reading this character alone can only say it this
 * way: every other ordinary CC-CEDICT reading is just an archaic or variant
 * form. So 女 counts (its rǔ is an archaic variant of 汝), but 吗 (also ma)
 * and 数 (also shù "number") do not.
 */
function isUnambiguous(char: string, reading: string): boolean {
  let hasThis = false;
  for (const e of lookup(char)) {
    if (/[A-Z]/.test(e.pinyin)) continue;
    const r = e.pinyin.trim().toLowerCase();
    if (r === reading) hasThis = true;
    else if (usefulGloss(e.english)) return false;
  }
  return hasThis;
}

/** How many CC-CEDICT fill-ins to show when HSK has nothing for a syllable. */
const MIN_EXAMPLES = 2;

/** The simplest characters read `syllable` + `tone`, best first. */
export function exampleChars(syllable: string, tone: ToneNumber | 5, limit = 6): ExampleChar[] {
  buildHsk();
  const reading = `${syllable}${tone}`;
  const out: ExampleChar[] = [];

  const uses = [...(hskByReading!.get(reading) ?? new Map<string, CharUse>()).entries()];
  // Easiest level first; within a level, prefer characters that are words by
  // themselves, then the more frequent word.
  uses.sort(
    ([, a], [, b]) =>
      a.level - b.level || Number(!!b.self) - Number(!!a.self) || a.row[3] - b.row[3],
  );
  for (const [char, use] of uses) {
    if (out.length >= limit) break;
    const own = use.self && use.self[4].toLowerCase() !== syllable ? use.self[4] : null;
    const gloss = clean(own ?? cedictGloss(char, reading) ?? `as in ${use.row[0]}`);
    out.push({ char, reading, gloss, level: use.level, unambiguous: isUnambiguous(char, reading) });
  }

  // Rare syllables only: an obscure character is worse than none at all.
  if (out.length === 0) {
    buildCedict();
    const have = new Set(out.map((c) => c.char));
    const extra = (cedictByReading!.get(reading) ?? [])
      .filter((e) => !have.has(e.simplified) && usefulGloss(e.english))
      .sort((a, b) => (commonness!.get(b.simplified) ?? 0) - (commonness!.get(a.simplified) ?? 0));
    for (const e of extra) {
      if (out.length >= Math.min(limit, MIN_EXAMPLES)) break;
      if (have.has(e.simplified)) continue;
      have.add(e.simplified);
      out.push({
        char: e.simplified,
        reading,
        gloss: clean(usefulGloss(e.english)!),
        unambiguous: isUnambiguous(e.simplified, reading),
      });
    }
  }
  return out;
}

/**
 * The character to speak for a syllable and tone: the simplest one that
 * text-to-speech cannot read any other way.
 */
export function speakableChar(syllable: string, tone: ToneNumber | 5): string | null {
  return exampleChars(syllable, tone, 30).find((c) => c.unambiguous)?.char ?? null;
}

/** Simple words that use `char` with this exact reading, easiest first. */
export function exampleWords(char: string, reading: string, limit = 3): ExampleWord[] {
  const out: ExampleWord[] = [];
  for (const row of HSK) {
    if (out.length >= limit) break;
    const chars = Array.from(row[0]);
    if (chars.length < 2 || chars.length > 4) continue;
    const syls = row[1].split(' ');
    if (!chars.some((c, i) => c === char && syls[i] === reading)) continue;
    out.push({ word: row[0], reading: row[1], gloss: row[4], level: row[2] });
  }
  if (out.length > 0) return out;

  // Fall back to CC-CEDICT two-character words, ranked by the other character.
  buildCedict();
  const have = new Set(out.map((w) => w.word));
  const extra: (ExampleWord & { score: number })[] = [];
  for (const e of allDictEntries()) {
    const chars = Array.from(e.simplified);
    if (chars.length !== 2 || have.has(e.simplified)) continue;
    const idx = chars.indexOf(char);
    if (idx === -1 || /[A-Z]/.test(e.pinyin)) continue;
    const syls = e.pinyin.toLowerCase().split(/\s+/);
    if (syls[idx] !== reading) continue;
    const gloss = usefulGloss(e.english);
    if (!gloss) continue;
    have.add(e.simplified);
    extra.push({ word: e.simplified, reading: syls.join(' '), gloss, score: commonness!.get(chars[1 - idx]) ?? 0 });
  }
  extra.sort((a, b) => b.score - a.score);
  for (const w of extra.slice(0, limit - out.length)) out.push({ word: w.word, reading: w.reading, gloss: w.gloss });
  return out;
}
