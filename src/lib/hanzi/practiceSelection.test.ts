import { describe, it, expect } from 'vitest';
import type { Meaning } from '../../db/schema';
import {
  buildPracticeItems,
  filterPracticeItems,
  hanziOf,
  pickPracticeSet,
  uniqueHanzi,
  type PracticeItem,
} from './practiceSelection';

function meaning(o: Partial<Meaning>): Meaning {
  return {
    id: o.headword ?? 'm', headword: '', pinyinNumeric: '', partOfSpeech: '', englishShort: '', englishFull: '',
    type: 'word', level: 0, createdAt: 0, updatedAt: 0, ...o,
  };
}

describe('hanzi helpers', () => {
  it('keeps only Chinese characters', () => {
    expect(hanziOf('我爱A货!，妈妈')).toEqual(['我', '爱', '货', '妈', '妈']);
    expect(uniqueHanzi('妈妈好')).toEqual(['妈', '好']);
  });
});

describe('buildPracticeItems', () => {
  const meanings = [
    meaning({ id: 'w1', headword: '妈妈', pinyinNumeric: 'ma1 ma5', englishShort: 'mum', createdAt: 10 }),
    meaning({ id: 'w2', headword: '妈妈', pinyinNumeric: 'ma1 ma5', englishShort: 'mother', createdAt: 30 }),
    meaning({ id: 'c1', headword: '妈', pinyinNumeric: 'ma1', englishShort: 'mum', type: 'character', createdAt: 10 }),
    meaning({ id: 'w3', headword: '好', pinyinNumeric: 'hao3', englishShort: 'good', type: 'word', createdAt: 5 }),
    meaning({ id: 'c2', headword: '好', pinyinNumeric: 'hao4', englishShort: 'to like', type: 'character', createdAt: 4 }),
    meaning({ id: 'k1', headword: '女', pinyinNumeric: 'nv3', englishShort: 'woman', type: 'component', createdAt: 1 }),
    meaning({ id: 'x', headword: 'OK', type: 'word', createdAt: 50 }),
  ];
  const sentences = [
    { chinese: '你好！', createdAt: 20, english: 'Hello!', pinyinSandhi: 'nǐ hǎo' },
    { chinese: '妈妈，你好。', createdAt: 25 },
    { chinese: '你好', createdAt: 1 },
  ];
  const { characters, words } = buildPracticeItems(meanings, sentences);

  it('collects multi-character words once, merging glosses, newest first', () => {
    expect(words).toEqual([
      { kind: 'word', text: '妈妈', pinyin: 'mā ma', english: 'mum; mother', meaningId: 'w1', addedAt: 30 },
    ]);
  });

  it('collects sentences without punctuation, once each, newest first', () => {
    expect(sentences.length).toBe(3);
    expect(buildPracticeItems(meanings, sentences).sentences).toEqual([
      { kind: 'sentence', text: '妈妈你好', pinyin: undefined, english: undefined, addedAt: 25 },
      { kind: 'sentence', text: '你好', pinyin: 'nǐ hǎo', english: 'Hello!', addedAt: 20 },
    ]);
  });

  it('collects every character from meanings and sentences', () => {
    expect(characters.map((c) => c.text)).toEqual(['妈', '你', '好', '女']);
  });

  it('labels characters from the character meaning first, a component last', () => {
    const hao = characters.find((c) => c.text === '好')!;
    expect(hao).toMatchObject({ pinyin: 'hào', english: 'to like', meaningId: 'c2' });
    expect(characters.find((c) => c.text === '你')!.english).toBeUndefined();
    expect(characters.find((c) => c.text === '女')!).toMatchObject({ english: 'woman', meaningId: 'k1' });
  });

  it('filters by characters, toneless pinyin, or English', () => {
    expect(filterPracticeItems(characters, '好').map((c) => c.text)).toEqual(['好']);
    expect(filterPracticeItems(characters, 'hao').map((c) => c.text)).toEqual(['好']);
    expect(filterPracticeItems(words, 'mama').map((c) => c.text)).toEqual(['妈妈']);
    expect(filterPracticeItems(words, 'MOTHER').map((c) => c.text)).toEqual(['妈妈']);
    expect(filterPracticeItems(characters, '  ')).toHaveLength(4);
  });
});

describe('pickPracticeSet', () => {
  const items: PracticeItem[] = ['一', '二', '三', '四', '五'].map((t, i) => ({ kind: 'character', text: t, addedAt: i }));

  it('picks distinct items, at most what exists', () => {
    const picked = pickPracticeSet(items, 3, () => 0.5);
    expect(new Set(picked.map((p) => p.text)).size).toBe(3);
    expect(pickPracticeSet(items, 10)).toHaveLength(5);
    expect(pickPracticeSet(items, 0)).toEqual([]);
  });

  it('is deterministic for a given rng', () => {
    let s = 1;
    const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const a = pickPracticeSet(items, 5, rng).map((p) => p.text);
    s = 1;
    expect(pickPracticeSet(items, 5, rng).map((p) => p.text)).toEqual(a);
  });

  it('skips excluded items unless too few remain', () => {
    const ex = new Set(['一', '二']);
    expect(pickPracticeSet(items, 3, Math.random, ex).every((p) => !ex.has(p.text))).toBe(true);
    expect(pickPracticeSet(items, 5, Math.random, ex)).toHaveLength(5);
  });
});
