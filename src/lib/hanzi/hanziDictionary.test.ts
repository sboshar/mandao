import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  parseDictionary,
  parseIds,
  idsLeaves,
  characterComponents,
  strokeComponentIndex,
  glossComponents,
  breakdownFormula,
  shortDefinition,
  subCharacters,
  isRadical,
} from './hanziDictionary';

const SAMPLE = [
  '{"character":"女","definition":"woman, girl; female","pinyin":["nǚ"],"decomposition":"？","radical":"女","matches":[null,null,null]}',
  '{"character":"马","definition":"horse; surname","pinyin":["mǎ"],"decomposition":"？","radical":"马","matches":[null,null,null]}',
  '{"character":"妈","definition":"mother, mama","pinyin":["mā"],"decomposition":"⿰女马","etymology":{"type":"pictophonetic","phonetic":"马","semantic":"女","hint":"woman"},"radical":"女","matches":[[0],[0],[0],[1],[1],[1]]}',
  'not json',
  '',
].join('\n');

describe('parseDictionary', () => {
  it('keys entries by character and skips bad lines', () => {
    const d = parseDictionary(SAMPLE);
    expect(d.size).toBe(3);
    expect(d.get('妈')?.radical).toBe('女');
  });

  it('parses the bundled dictionary.txt', () => {
    const text = readFileSync(resolve(__dirname, '../../../public/makemeahanzi/dictionary.txt'), 'utf8');
    const d = parseDictionary(text);
    expect(d.size).toBeGreaterThan(9000);
    const ma = d.get('妈')!;
    expect(ma.decomposition).toBe('⿰女马');
    expect(ma.etymology?.semantic).toBe('女');
  });
});

describe('parseIds', () => {
  it('parses binary, ternary and nested sequences', () => {
    expect(parseIds('⿰女马')).toEqual({
      kind: 'op', op: '⿰', children: [{ kind: 'leaf', char: '女' }, { kind: 'leaf', char: '马' }],
    });
    const t = parseIds('⿲彳⿱山王土')!;
    expect(t.kind === 'op' && t.children.length).toBe(3);
    expect(idsLeaves(t)).toBe('彳山王土');
  });

  it('treats a lone component as a leaf and rejects truncated input', () => {
    expect(parseIds('？')).toEqual({ kind: 'leaf', char: '？' });
    expect(parseIds('⿰女')).toBeNull();
    expect(parseIds('⿰女马口')).toBeNull();
  });
});

describe('components', () => {
  const dict = parseDictionary(SAMPLE);
  const ma = dict.get('妈')!;

  it('assigns strokes and meaning/sound roles to top-level parts', () => {
    expect(characterComponents(ma)).toEqual([
      { index: 0, text: '女', unknown: false, role: 'meaning', strokes: [0, 1, 2] },
      { index: 1, text: '马', unknown: false, role: 'sound', strokes: [3, 4, 5] },
    ]);
    expect(strokeComponentIndex(ma)).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('returns nothing for characters that do not split', () => {
    expect(characterComponents(dict.get('马')!)).toEqual([]);
  });

  it('prefers the deck gloss over the dictionary', () => {
    const parts = glossComponents(ma, dict, (c) => (c === '女' ? 'female (my gloss)' : undefined));
    expect(parts[0]).toMatchObject({ text: '女', gloss: 'female (my gloss)', glossSource: 'deck', pinyin: 'nǚ' });
    expect(parts[1]).toMatchObject({ text: '马', gloss: 'horse', glossSource: 'dictionary', pinyin: 'mǎ' });
  });

  it('writes the formula with the sound part as pinyin', () => {
    const parts = glossComponents(ma, dict, () => undefined);
    expect(breakdownFormula('妈', parts)).toBe('妈 = 女 (woman, meaning) + 马 (mǎ, sound)');
    expect(breakdownFormula('马', [])).toBeNull();
  });

  it('shortDefinition takes the first sense', () => {
    expect(shortDefinition('woman, girl; female')).toBe('woman');
    expect(shortDefinition(undefined)).toBeUndefined();
  });
});

describe('subCharacters (bundled data)', () => {
  const dict = parseDictionary(
    readFileSync(resolve(__dirname, '../../../public/makemeahanzi/dictionary.txt'), 'utf8'),
  );
  const parts = (c: string) => subCharacters(c, dict).map((s) => s.char);

  it('gives the parts of a character with reading and gloss', () => {
    expect(subCharacters('视', dict)).toEqual([
      { char: '礻', english: 'spirit', pinyin: 'shì' },
      { char: '见', english: 'to see', pinyin: 'jiàn' },
    ]);
  });

  it('flattens nested parts, and drops strokes, unknowns and repeats', () => {
    expect(parts('爱')).toEqual(['爫', '冖', '友']);
    expect(parts('中')).toEqual(['口']);
    expect(parts('友')).toEqual(['又']);
    expect(parts('林')).toEqual(['木']);
    expect(parts('?')).toEqual([]);
  });

  it('knows which parts are radicals', () => {
    expect(isRadical('扌', dict)).toBe(true);
    expect(isRadical('射', dict)).toBe(false);
  });
});
