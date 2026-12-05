/**
 * Example characters and words for one pinyin syllable and tone, drawn from
 * CC-CEDICT.
 *
 * CC-CEDICT carries no frequency data, so commonness is estimated by how many
 * dictionary entries a character appears in: 人 and 大 head thousands of
 * compounds, an archaic variant heads none. That proxy is good enough to put
 * 妈 before 嬷 and 书 before 摅, which is all an example list needs.
 */
import { allDictEntries, lookup, type DictEntry } from './cedict';
import type { ToneNumber } from './pinyinChart';

export interface ExampleChar {
  char: string;
  /** CC-CEDICT's numbered reading, e.g. "ma1". */
  reading: string;
  gloss: string;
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
}

let commonness: Map<string, number> | null = null;
let byReading: Map<string, DictEntry[]> | null = null;

/** Lowercase, and fold CEDICT's capitalised proper-noun readings in with the rest. */
function norm(reading: string): string {
  return reading.trim().toLowerCase();
}

function build() {
  if (commonness && byReading) return;
  commonness = new Map();
  byReading = new Map();
  for (const e of allDictEntries()) {
    const chars = Array.from(e.simplified);
    if (chars.length > 1) {
      for (const c of new Set(chars)) commonness.set(c, (commonness.get(c) ?? 0) + 1);
    } else {
      const key = norm(e.pinyin);
      const list = byReading.get(key);
      if (list) list.push(e);
      else byReading.set(key, [e]);
    }
  }
}

/** Glosses that say nothing about meaning to a learner. */
const UNHELPFUL = /^(surname|variant of|old variant of|archaic variant of|used in|see |also pr\.|Taiwan pr\.|\(Tw\)|\(bound form\)$)/i;

function usefulGloss(english: string): string | null {
  const glosses = english.split('/').map((g) => g.trim()).filter(Boolean);
  const good = glosses.find((g) => !UNHELPFUL.test(g) && !g.startsWith('CL:'));
  return good ?? null;
}

/** Most common characters read `syllable` + `tone`, best first. */
export function exampleChars(syllable: string, tone: ToneNumber | 5, limit = 6): ExampleChar[] {
  build();
  const reading = `${syllable}${tone}`;
  const seen = new Set<string>();
  const out: (ExampleChar & { score: number })[] = [];
  for (const e of byReading!.get(reading) ?? []) {
    if (seen.has(e.simplified)) continue;
    const gloss = usefulGloss(e.english);
    if (!gloss) continue;
    seen.add(e.simplified);
    const readings = new Set(lookup(e.simplified).map((x) => norm(x.pinyin)));
    out.push({
      char: e.simplified,
      reading,
      gloss,
      unambiguous: readings.size === 1,
      score: commonness!.get(e.simplified) ?? 0,
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit).map((c) => ({ char: c.char, reading: c.reading, gloss: c.gloss, unambiguous: c.unambiguous }));
}

/**
 * The character to speak for a syllable and tone: the most common one whose
 * only reading is this one, so text-to-speech cannot pick another reading.
 */
export function speakableChar(syllable: string, tone: ToneNumber | 5): string | null {
  return exampleChars(syllable, tone, 30).find((c) => c.unambiguous)?.char ?? null;
}

/** Common two-character words that use `char` with this exact reading. */
export function exampleWords(char: string, reading: string, limit = 3): ExampleWord[] {
  build();
  const out: (ExampleWord & { score: number })[] = [];
  for (const e of allDictEntries()) {
    const chars = Array.from(e.simplified);
    if (chars.length !== 2) continue;
    const idx = chars.indexOf(char);
    if (idx === -1) continue;
    const syls = e.pinyin.split(/\s+/).map(norm);
    if (syls[idx] !== reading) continue;
    // Proper nouns (capitalised readings) make poor examples.
    if (/[A-Z]/.test(e.pinyin)) continue;
    const gloss = usefulGloss(e.english);
    if (!gloss) continue;
    const other = chars[1 - idx];
    out.push({
      word: e.simplified,
      reading: syls.join(' '),
      gloss,
      score: commonness!.get(other) ?? 0,
    });
  }
  out.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return out
    .filter((w) => (seen.has(w.word) ? false : (seen.add(w.word), true)))
    .slice(0, limit)
    .map((w) => ({ word: w.word, reading: w.reading, gloss: w.gloss }));
}
