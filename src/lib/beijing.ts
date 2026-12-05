/**
 * Beijing-style rendering of a sentence: 儿化 (erhua), and the 这儿/那儿/哪儿
 * and 今儿/明儿/昨儿 forms Beijing speakers use where standard Mandarin writes
 * 这里/那里/哪里 and 今天/明天/昨天.
 *
 * DERIVED, NEVER STORED. The variant is computed from a sentence's existing
 * tokens at display time, so it applies to every sentence already in the deck
 * with no migration, no backfill and no model call, and improving these rules
 * improves every sentence at once.
 *
 * Deliberately conservative. Which words take 儿 is lexical, not a rule, and a
 * wrong 儿 changes meaning (花 "to spend" vs 花儿 "flower"; 点 "o'clock" vs
 * 点儿 "a bit"). So a word is changed only when:
 *   - CC-CEDICT lists W儿 as an "erhua variant of" W, and W has two or more
 *     characters (single characters are too often a different word), or
 *   - W is in the hand-checked table below.
 * Anything else is left standard. Missing a 儿 costs nothing; inventing one
 * teaches a learner something no Beijinger says.
 *
 * Matches whole tokens only, so 十一点 ("eleven o'clock") is never mistaken for
 * 一点 ("a bit").
 */
import { lookup } from './cedict';

export interface TokenLike {
  surfaceForm: string;
  /** Diacritic pinyin for this token in context, space-separated syllables. */
  pinyinSandhi: string;
}

export interface BeijingSegment {
  hanzi: string;
  pinyin: string;
  /** True where the Beijing form differs from the standard one. */
  changed: boolean;
  /**
   * How it changed: 'erhua' appends 儿 / r to the standard word, so only the
   * ending is new; 'substitution' replaces the word (这里 → 这儿).
   */
  kind?: 'erhua' | 'substitution';
}

/**
 * Words where Beijing speech replaces the standard form outright. Pinyin is
 * written in full rather than derived, because 哪里 is stored as ná lǐ after
 * third-tone sandhi, and 哪儿 is nǎr.
 */
const SUBSTITUTIONS: Record<string, { hanzi: string; pinyin: string }> = {
  这里: { hanzi: '这儿', pinyin: 'zhèr' },
  那里: { hanzi: '那儿', pinyin: 'nàr' },
  哪里: { hanzi: '哪儿', pinyin: 'nǎr' },
  // Days: Beijing says 今儿 / 明儿 / 昨儿 (often 今儿个) for 今天 / 明天 / 昨天.
  今天: { hanzi: '今儿', pinyin: 'jīnr' },
  明天: { hanzi: '明儿', pinyin: 'míngr' },
  昨天: { hanzi: '昨儿', pinyin: 'zuór' },
};

/**
 * Common Beijing erhua that CC-CEDICT does not mark as an "erhua variant", or
 * that is a single character safe to change in any sense. Each was checked to
 * keep its meaning with 儿 added.
 *
 * Left out on purpose: 好好 and 慢慢, whose erhua forms also change tone
 * (hǎohāor, mànmānr), which this simple append would get wrong.
 */
const CURATED_ERHUA = new Set<string>([
  '玩', // 玩儿 wánr, "to play"
  '一会', // 一会儿 yíhuìr, "a moment"
  '有点', // 有点儿 yǒudiǎnr, "a little"
  '那边', // 那边儿 nàbiānr; CEDICT marks 这边儿 but not 那边儿
  '门口', // 门口儿 ménkǒur, "doorway"
  '事', // 事儿 shìr, "matter"; CEDICT marks it but it is a single character
]);

/** Whether CC-CEDICT lists word+儿 as an erhua variant of word. */
function cedictHasErhua(word: string): boolean {
  if (Array.from(word).length < 2) return false;
  // "erhua variant of 一點|一点[yi1 dian3]", or without the traditional form
  // when it matches: "erhua variant of 一大早[yi1 da4 zao3]".
  const pattern = new RegExp(`erhua variant of (?:[^\\[/|]+\\|)?${escape(word)}\\[`);
  return lookup(`${word}儿`).some((e) => pattern.test(e.english));
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Append the erhua r to the last syllable: "yì diǎn" → "yì diǎnr". */
function addR(pinyin: string): string {
  return pinyin.trimEnd() + 'r';
}

/**
 * The sentence as a Beijing speaker would typically say it, segment by segment,
 * or null when nothing would change, so callers show nothing extra for the
 * great majority of sentences.
 */
export function beijingVariant(tokens: TokenLike[]): BeijingSegment[] | null {
  let anyChanged = false;
  const segments = tokens.map((t, i): BeijingSegment => {
    const word = t.surfaceForm;
    const same = { hanzi: word, pinyin: t.pinyinSandhi, changed: false };
    if (!word || !t.pinyinSandhi) return same; // punctuation

    const sub = SUBSTITUTIONS[word];
    if (sub) {
      anyChanged = true;
      return { ...sub, changed: true, kind: 'substitution' };
    }

    // Already erhua, or the 儿 is the next token: nothing to add.
    if (word.endsWith('儿') || tokens[i + 1]?.surfaceForm.startsWith('儿')) return same;

    if (CURATED_ERHUA.has(word) || cedictHasErhua(word)) {
      anyChanged = true;
      return { hanzi: `${word}儿`, pinyin: addR(t.pinyinSandhi), changed: true, kind: 'erhua' };
    }
    return same;
  });
  return anyChanged ? segments : null;
}

/**
 * The full sentence text in its Beijing form, for the voice to read, or null
 * when nothing would change.
 *
 * Built by walking the original sentence rather than joining tokens, because
 * tokens can leave out punctuation the voice needs for its pauses. Where the
 * tokens do not line up with the sentence the standard text is kept: a voice
 * reading a garbled sentence is worse than one reading the standard form.
 */
export function beijingSentenceText(chinese: string, tokens: TokenLike[]): string | null {
  const segments = beijingVariant(tokens);
  if (!segments) return null;
  let out = '';
  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i].surfaceForm;
    if (!word) continue;
    const at = chinese.indexOf(word, pos);
    if (at === -1) return null;
    out += chinese.slice(pos, at) + segments[i].hanzi;
    pos = at + word.length;
  }
  return out + chinese.slice(pos);
}
