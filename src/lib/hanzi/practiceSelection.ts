/**
 * Which characters and words to offer on the writing page.
 *
 * Everything comes from the user's own deck: words and characters they have
 * saved as meanings, plus any character that appears in a saved sentence
 * (so a character met only inside a sentence can still be practised).
 */
import type { Meaning, Sentence } from '../../db/schema';
import { getMeaningPinyin } from '../meaningPinyin';

/** CJK Unified Ideographs, Extension A, and Compatibility Ideographs. */
export function isHanzi(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ebef)
  );
}

/** The Chinese characters in `text`, in order (duplicates kept). */
export function hanziOf(text: string): string[] {
  return Array.from(text).filter(isHanzi);
}

/** Distinct Chinese characters in `text`, first occurrence order. */
export function uniqueHanzi(text: string): string[] {
  return [...new Set(hanziOf(text))];
}

export interface PracticeItem {
  kind: 'character' | 'word' | 'sentence';
  /** What gets drawn, in order: one character, a word, or a sentence's characters (punctuation dropped). */
  text: string;
  pinyin?: string;
  english?: string;
  /** Meaning to open from the session, when the item is a saved meaning. */
  meaningId?: string;
  /** Latest createdAt among the meanings/sentences it came from, for "newest first". */
  addedAt: number;
}

/** Which saved meaning labels a character when it has several. */
const LABEL_RANK: Record<Meaning['type'], number> = { character: 0, word: 1, component: 2 };

/**
 * Build the practice list from the deck.
 *
 * - Words: meanings of type 'word' whose headword has two or more characters.
 *   Several senses of one headword collapse into one item (glosses joined).
 * - Characters: every distinct character across all meanings and sentences.
 *   Pinyin and English come from the user's 'character' meaning when there is
 *   one, else a one-character word, else a component (sub-character).
 *
 * - Sentences: each saved sentence, as its characters without punctuation.
 *
 * All lists are sorted newest first.
 */
export function buildPracticeItems(
  meanings: Meaning[],
  sentences: (Pick<Sentence, 'chinese' | 'createdAt'> & Partial<Pick<Sentence, 'english' | 'pinyinSandhi'>>)[],
): { characters: PracticeItem[]; words: PracticeItem[]; sentences: PracticeItem[] } {
  const words = new Map<string, PracticeItem>();
  const chars = new Map<string, PracticeItem>();
  // Best meaning for each single character: prefer type 'character'.
  const charMeaning = new Map<string, Meaning>();

  const touchChar = (ch: string, at: number) => {
    const cur = chars.get(ch);
    if (cur) cur.addedAt = Math.max(cur.addedAt, at);
    else chars.set(ch, { kind: 'character', text: ch, addedAt: at });
  };

  for (const m of meanings) {
    const hz = hanziOf(m.headword);
    if (hz.length === 0) continue;
    for (const ch of hz) touchChar(ch, m.createdAt);

    if (hz.length === 1) {
      const prev = charMeaning.get(hz[0]);
      if (!prev || LABEL_RANK[m.type] < LABEL_RANK[prev.type]) charMeaning.set(hz[0], m);
    }

    if (m.type === 'word' && hz.length >= 2) {
      const text = hz.join('');
      const cur = words.get(text);
      if (cur) {
        cur.addedAt = Math.max(cur.addedAt, m.createdAt);
        if (m.englishShort && !cur.english?.split('; ').includes(m.englishShort)) {
          cur.english = cur.english ? `${cur.english}; ${m.englishShort}` : m.englishShort;
        }
      } else {
        words.set(text, {
          kind: 'word',
          text,
          pinyin: getMeaningPinyin(m),
          english: m.englishShort || undefined,
          meaningId: m.id,
          addedAt: m.createdAt,
        });
      }
    }
  }

  const sentenceItems = new Map<string, PracticeItem>();
  for (const s of sentences) {
    for (const ch of uniqueHanzi(s.chinese)) touchChar(ch, s.createdAt);
    const text = hanziOf(s.chinese).join('');
    if (text && !sentenceItems.has(text)) {
      sentenceItems.set(text, {
        kind: 'sentence',
        text,
        pinyin: s.pinyinSandhi || undefined,
        english: s.english || undefined,
        addedAt: s.createdAt,
      });
    }
  }

  for (const [ch, item] of chars) {
    const m = charMeaning.get(ch);
    if (m) {
      item.pinyin = getMeaningPinyin(m);
      item.english = m.englishShort || undefined;
      item.meaningId = m.id;
    }
  }

  const newestFirst = (a: PracticeItem, b: PracticeItem) => b.addedAt - a.addedAt || a.text.localeCompare(b.text);
  return {
    characters: [...chars.values()].sort(newestFirst),
    words: [...words.values()].sort(newestFirst),
    sentences: [...sentenceItems.values()].sort(newestFirst),
  };
}

/** Case-insensitive match on the characters, pinyin (tone marks ignored) or English. */
export function filterPracticeItems(items: PracticeItem[], query: string): PracticeItem[] {
  const q = stripTones(query.trim().toLowerCase());
  if (!q) return items;
  return items.filter(
    (it) =>
      it.text.includes(query.trim()) ||
      (it.pinyin && stripTones(it.pinyin.toLowerCase()).replace(/\s+/g, '').includes(q.replace(/\s+/g, ''))) ||
      (it.english && it.english.toLowerCase().includes(q)),
  );
}

function stripTones(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ü/g, 'u');
}

/**
 * Pick `count` items at random (no repeats). `rng` is injectable for tests.
 * When `exclude` is given, those texts are skipped unless nothing else is left.
 */
export function pickPracticeSet(
  items: PracticeItem[],
  count: number,
  rng: () => number = Math.random,
  exclude: Set<string> = new Set(),
): PracticeItem[] {
  const fresh = items.filter((it) => !exclude.has(it.text));
  const pool = fresh.length >= Math.min(count, items.length) ? fresh : items;
  const arr = [...pool];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, Math.max(0, count));
}
