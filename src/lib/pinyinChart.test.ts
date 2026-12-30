import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  ALL_SYLLABLES,
  ERHUA,
  FINALS,
  INITIALS,
  erhuaRule,
  finalSpellings,
  hasSpellingTrap,
  markTone,
  northernSound,
  parseSyllable,
  sayLike,
  soundParts,
  specialNotes,
  spell,
} from './pinyinChart';
import { allDictEntries, loadCedict } from './cedict';
import { exampleChars, speakableChar, syllableWords } from './pinyinExamples';

beforeAll(async () => {
  const text = readFileSync(resolve(__dirname, '../../public/cedict.txt'), 'utf-8');
  // @ts-expect-error -- test shim: cedict.ts fetches /cedict.txt
  global.fetch = async () => ({ text: async () => text, ok: true });
  await loadCedict();
});

describe('spell', () => {
  it('writes y and w for the zero initial', () => {
    expect(spell('', 'i')).toBe('yi');
    expect(spell('', 'iou')).toBe('you');
    expect(spell('', 'u')).toBe('wu');
    expect(spell('', 'uei')).toBe('wei');
    expect(spell('', 'ü')).toBe('yu');
    expect(spell('', 'üan')).toBe('yuan');
  });

  it('drops the dots on ü after j, q, x but keeps them after n, l', () => {
    expect(spell('j', 'ü')).toBe('ju');
    expect(spell('q', 'üe')).toBe('que');
    expect(spell('x', 'ün')).toBe('xun');
    expect(spell('n', 'ü')).toBe('nü');
    expect(spell('l', 'üe')).toBe('lüe');
  });

  it('shortens iou, uei, uen after a consonant', () => {
    expect(spell('l', 'iou')).toBe('liu');
    expect(spell('g', 'uei')).toBe('gui');
    expect(spell('d', 'uen')).toBe('dun');
  });

  it('returns null for syllables Mandarin does not have', () => {
    expect(spell('j', 'u')).toBeNull(); // ju is ü, never u
    expect(spell('b', 'uo')).toBeNull(); // written bo
    expect(spell('g', 'i')).toBeNull();
    expect(spell('z', 'i')).toBeNull(); // zi is the buzzing -i
    expect(spell('z', '-i')).toBe('zi');
    expect(spell('b', '-i')).toBeNull();
  });

  it('reaches every syllable in the list from exactly one cell', () => {
    const cells = new Map<string, number>();
    for (const i of INITIALS) {
      for (const f of FINALS) {
        const s = spell(i.id, f.id);
        if (s) cells.set(s, (cells.get(s) ?? 0) + 1);
      }
    }
    for (const s of ALL_SYLLABLES) expect(cells.get(s), s).toBe(1);
    expect(cells.size).toBe(ALL_SYLLABLES.length);
  });

  it('round-trips through parseSyllable', () => {
    expect(parseSyllable('jun')).toEqual({ initial: 'j', final: 'ün' });
    expect(parseSyllable('yue')).toEqual({ initial: '', final: 'üe' });
    expect(parseSyllable('dui')).toEqual({ initial: 'd', final: 'uei' });
  });
});

describe('every chart syllable is real', () => {
  it('appears in CC-CEDICT in some tone', () => {
    const seen = new Set<string>();
    for (const e of allDictEntries()) {
      for (const syl of e.pinyin.toLowerCase().split(/\s+/)) seen.add(syl.replace(/[1-5]$/, ''));
    }
    const missing = ALL_SYLLABLES.filter((s) => !seen.has(s));
    expect(missing).toEqual([]);
  });
});

describe('markTone', () => {
  it('marks a or e first', () => {
    expect(markTone('hao', 3)).toBe('hǎo');
    expect(markTone('xue', 2)).toBe('xué');
    expect(markTone('lüe', 4)).toBe('lüè');
  });
  it('marks the o of ou', () => {
    expect(markTone('gou', 4)).toBe('gòu');
  });
  it('marks the last vowel otherwise, so gui and liu', () => {
    expect(markTone('gui', 4)).toBe('guì');
    expect(markTone('liu', 4)).toBe('liù');
    expect(markTone('nü', 3)).toBe('nǚ');
  });
  it('leaves the neutral tone unmarked', () => {
    expect(markTone('ma', 5)).toBe('ma');
  });
});

describe('soundParts', () => {
  // [x] is said but not written that way, (x) is written but silent.
  const show = (i: string, f: string) =>
    soundParts(i, f)
      .map((p) => (p.kind === 'real' ? `[${p.text}]` : p.kind === 'silent' ? `(${p.text})` : p.text))
      .join('');

  it('shows hidden, silent and changed sounds', () => {
    expect(show('d', 'uei')).toBe('du[e]i');
    expect(show('l', 'iou')).toBe('li[o]u');
    expect(show('b', 'o')).toBe('b[u]o');
    expect(show('', 'i')).toBe('(y)i');
    expect(show('', 'ü')).toBe('(y)[ü]');
    expect(show('q', 'üan')).toBe('q[ü][e]n');
    expect(show('t', 'ian')).toBe('ti[e]n');
    expect(show('sh', '-i')).toBe('sh[r]');
  });
  it('leaves syllables that sound as written alone', () => {
    expect(show('', 'uei')).toBe('wei');
    expect(show('n', 'ü')).toBe('nü');
    expect(hasSpellingTrap('m', 'a')).toBe(false);
  });
  it('only ever hides or adds letters it marks', () => {
    for (const i of INITIALS)
      for (const f of FINALS) {
        const s = spell(i.id, f.id);
        const parts = soundParts(i.id, f.id);
        if (!s) expect(parts).toEqual([]);
        else if (!hasSpellingTrap(i.id, f.id)) expect(parts[0].text).toBe(s);
        else expect(parts.map((p) => p.text).join(''), s).toContain(i.id);
      }
  });
});

describe('sayLike and finalSpellings', () => {
  it('sounds out a syllable in English', () => {
    expect(sayLike('d', 'uei')).toEqual(['d', 'way']);
    expect(sayLike('q', 'i')).toEqual(['ch', 'ee']);
    expect(sayLike('', 'iou')).toEqual(['yo']);
  });
  it('contrasts a final on its own with the same final after a consonant', () => {
    expect(finalSpellings('uei')).toMatchObject({ alone: 'wei', joined: [{ ending: 'ui' }] });
    expect(finalSpellings('ü')?.joined.map((j) => j.ending)).toEqual(['ü', 'u']);
    expect(finalSpellings('ueng')).toEqual({ alone: 'weng', joined: [] });
    expect(finalSpellings('ang')).toBeNull();
  });
});

describe('specialNotes', () => {
  const ids = (i: string, f: string) => specialNotes(i, f).map((n) => n.id);

  it('explains that yu is ü', () => {
    expect(ids('', 'ü')).toContain('yu-is-u');
    expect(ids('', 'ü')).not.toContain('yw-spelling');
  });
  it('explains the silent w and y', () => {
    expect(ids('', 'u')).toContain('yw-spelling');
    expect(ids('', 'uo')).toContain('yw-spelling');
    expect(specialNotes('', 'ing')[0].text).toContain('adds no sound');
  });
  it('explains that bo, po, mo, fo sound like "bwo"', () => {
    expect(ids('p', 'o')).toContain('bo-is-buo');
  });
  it('explains the hidden vowels in iu, ui, un', () => {
    expect(ids('l', 'iou')).toContain('iu-is-iou');
    expect(ids('g', 'uei')).toContain('ui-is-uei');
    expect(ids('d', 'uen')).toContain('un-is-uen');
    expect(ids('j', 'ün')).toContain('un-is-ün');
  });
  it('explains the buzzing i after z c s and zh ch sh r', () => {
    expect(ids('s', '-i')).toContain('zi-buzz');
    expect(ids('sh', '-i')).toContain('zhi-buzz');
    expect(ids('x', 'i')).not.toContain('zi-buzz');
  });
  it('explains u after j q x and nü vs nu', () => {
    expect(ids('q', 'ü')).toContain('u-after-jqx');
    expect(ids('n', 'ü')).toContain('nu-vs-nü');
  });
  it('has nothing to say about syllables that do not exist', () => {
    expect(specialNotes('g', 'i')).toEqual([]);
  });
});

describe('examples from CC-CEDICT', () => {
  it('ranks common characters first', () => {
    const ma1 = exampleChars('ma', 1).map((c) => c.char);
    expect(ma1[0]).toBe('妈');
    const shu1 = exampleChars('shu', 1).map((c) => c.char);
    expect(shu1).toContain('书');
  });
  it('picks a character with a single reading to speak', () => {
    const c = speakableChar('ma', 3);
    expect(c).not.toBeNull();
    expect(exampleChars('ma', 3, 30).find((x) => x.char === c)?.unambiguous).toBe(true);
  });
  it('prefers easy HSK characters and skips proper-noun glosses', () => {
    const bo1 = exampleChars('bo', 1);
    expect(bo1.every((c) => c.level !== undefined)).toBe(true);
    expect(bo1.find((c) => c.char === '波')?.gloss).toBe('wave');
    expect(exampleChars('shu', 4)[0]).toMatchObject({ char: '树', level: 1 });
  });
  it('finds words for syllables that only exist in the neutral tone', () => {
    expect(syllableWords('me', 5).map((w) => w.word)).toContain('什么');
    expect(syllableWords('me', 1)).toEqual([]);
  });
  it('has example words for every syllable in the chart', () => {
    const none = ALL_SYLLABLES.filter((s) => ([1, 2, 3, 4, 5] as const).every((t) => !syllableWords(s, t, 1).length));
    expect(none).toEqual([]);
  }, 60_000);
  it('files words under their everyday reading', () => {
    const has = (syl: string, t: 1 | 2 | 3 | 4, w: string) => syllableWords(syl, t, 50).some((x) => x.word === w);
    expect(has('zhui', 1, '追')).toBe(true);
    expect(has('dui', 1, '追')).toBe(false); // a rare reading, "to sculpt"
    expect(has('jie', 2, '结果')).toBe(true);
    expect(has('da', 3, '打')).toBe(true);
  });
  it('only plays characters TTS cannot misread', () => {
    expect(speakableChar('ma', 2)).toBe('麻'); // not 吗, which TTS reads as ma
    expect(speakableChar('shu', 3)).not.toBe('数'); // 数 is also shù
    expect(speakableChar('nü', 3)).toBe('女'); // its rǔ reading is only archaic
  });
  it('gives common words containing the syllable, not just the character alone', () => {
    const a1 = syllableWords('a', 1).map((w) => w.word);
    expect(a1).toContain('阿姨');
    const bo1 = syllableWords('bo', 1);
    expect(bo1.map((w) => w.word)).toContain('玻璃');
    expect(bo1.every((w) => w.level !== undefined)).toBe(true);
    for (const w of bo1) expect(w.reading.split(' ')[w.at]).toBe('bo1');
  });
  it('fills a syllable with one common character, and marks rare fallbacks', () => {
    expect(syllableWords('nü', 3).length).toBeGreaterThan(2);
    const bo4 = syllableWords('bo', 4);
    expect(bo4.length).toBeGreaterThan(0);
    expect(bo4.every((w) => w.level === undefined)).toBe(true);
  });
  it('handles ü syllables', () => {
    expect(exampleChars('nü', 3).map((c) => c.char)).toContain('女');
    expect(exampleChars('lü', 4).length).toBeGreaterThan(0);
  });
});

describe('northern versions', () => {
  it('stars exactly the -ing syllables', () => {
    const starred = INITIALS.flatMap((i) =>
      FINALS.filter((f) => northernSound(i.id, f.id)).map((f) => spell(i.id, f.id)),
    );
    expect(starred.sort()).toEqual(
      ['bing', 'ding', 'jing', 'ling', 'ming', 'ning', 'ping', 'qing', 'ting', 'xing', 'ying'],
    );
    expect(northernSound('t', 'ing')).toBe('t + ee-uhng');
    expect(northernSound('t', 'in')).toBeNull();
  });
  it('files every érhuà word under a real syllable that has a rule', () => {
    for (const w of ERHUA) {
      expect(w.word.endsWith('儿')).toBe(true);
      expect(w.pinyin.endsWith('r') && w.said.endsWith('r')).toBe(true);
      const plain = w.pinyin.split(' ').at(-1)!.slice(0, -1);
      expect([1, 2, 3, 4, 5].map((t) => markTone(w.syllable, t as 1 | 2 | 3 | 4 | 5))).toContain(plain);
      expect(ALL_SYLLABLES).toContain(w.syllable);
    }
  });
  it('says what the r does to each final', () => {
    expect(erhuaRule('uan')).toContain('n drops');
    expect(erhuaRule('ong')).toContain('ng drops');
    expect(erhuaRule('-i')).toContain('buzzing');
    expect(erhuaRule('er')).toBeNull();
    expect(erhuaRule('ua')).toContain('simply added');
  });
});
