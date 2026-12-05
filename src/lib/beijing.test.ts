import { describe, it, expect, beforeAll } from 'vitest';
import { beijingVariant, beijingSentenceText, type TokenLike } from './beijing';
import { loadCedict } from './cedict';
import { readFileSync } from 'fs';
import { resolve } from 'path';

beforeAll(async () => {
  const text = readFileSync(resolve(__dirname, '../../public/cedict.txt'), 'utf-8');
  // @ts-expect-error -- test shim
  global.fetch = async () => ({ text: async () => text, ok: true });
  await loadCedict();
});

const tok = (surfaceForm: string, pinyinSandhi: string): TokenLike => ({ surfaceForm, pinyinSandhi });
const render = (tokens: TokenLike[]) => {
  const v = beijingVariant(tokens);
  return v && { hanzi: v.map((s) => s.hanzi).join(''), pinyin: v.map((s) => s.pinyin).filter(Boolean).join(' ') };
};

describe('beijingVariant', () => {
  it('adds erhua where CC-CEDICT lists an erhua variant', () => {
    expect(render([tok('我', 'wǒ'), tok('有', 'yǒu'), tok('一点', 'yì diǎn'), tok('累', 'lèi'), tok('。', '')])).toEqual({
      hanzi: '我有一点儿累。',
      pinyin: 'wǒ yǒu yì diǎnr lèi',
    });
  });

  it('marks only the changed segments', () => {
    const v = beijingVariant([tok('我', 'wǒ'), tok('一口气', 'yì kǒu qì'), tok('读完', 'dú wán')])!;
    expect(v.map((s) => s.changed)).toEqual([false, true, false]);
    expect(v[1]).toMatchObject({ hanzi: '一口气儿', pinyin: 'yì kǒu qìr' });
  });

  it('replaces 这里/那里/哪里 with 这儿/那儿/哪儿, using the citation tone for 哪', () => {
    // 哪里 is stored as ná lǐ after third-tone sandhi; 哪儿 is nǎr.
    expect(render([tok('你', 'nǐ'), tok('去', 'qù'), tok('哪里', 'ná lǐ')])).toEqual({
      hanzi: '你去哪儿',
      pinyin: 'nǐ qù nǎr',
    });
  });

  it('says 今儿/明儿/昨儿 for 今天/明天/昨天', () => {
    expect(render([tok('今天', 'jīn tiān'), tok('太', 'tài'), tok('热', 'rè'), tok('了', 'le')])).toEqual({
      hanzi: '今儿太热了',
      pinyin: 'jīnr tài rè le',
    });
    expect(render([tok('明天', 'míng tiān'), tok('见', 'jiàn')])?.pinyin).toBe('míngr jiàn');
  });

  it('applies the hand-checked words CC-CEDICT does not mark', () => {
    expect(render([tok('我们', 'wǒ men'), tok('玩', 'wán'), tok('吧', 'ba')])?.hanzi).toBe('我们玩儿吧');
    expect(render([tok('等', 'děng'), tok('一会', 'yí huì')])?.pinyin).toBe('děng yí huìr');
  });

  it('leaves single characters alone unless hand-checked, since 儿 can change the word', () => {
    // 花 "to spend" is not 花儿 "flower"; 点 "o'clock" is not 点儿 "a bit".
    expect(beijingVariant([tok('花', 'huā'), tok('钱', 'qián')])).toBeNull();
    expect(beijingVariant([tok('三', 'sān'), tok('点', 'diǎn')])).toBeNull();
  });

  it('matches whole tokens only, so 十一点 is not read as 一点', () => {
    expect(beijingVariant([tok('现在', 'xiàn zài'), tok('十一点', 'shí yī diǎn')])).toBeNull();
  });

  it('does not double an existing 儿', () => {
    expect(beijingVariant([tok('一点儿', 'yì diǎnr')])).toBeNull();
    expect(beijingVariant([tok('一点', 'yì diǎn'), tok('儿', 'r')])).toBeNull();
  });

  it('returns null when nothing would change', () => {
    expect(beijingVariant([tok('他们', 'tā men'), tok('在', 'zài'), tok('图书馆', 'tú shū guǎn')])).toBeNull();
  });
});

describe('beijingSentenceText', () => {
  it('rewrites the sentence for the voice, keeping punctuation the tokens left out', () => {
    expect(
      beijingSentenceText('我只吃了一点。', [tok('我', 'wǒ'), tok('只', 'zhǐ'), tok('吃', 'chī'), tok('了', 'le'), tok('一点', 'yì diǎn')]),
    ).toBe('我只吃了一点儿。');
  });

  it('returns null when nothing changes or the tokens do not line up', () => {
    expect(beijingSentenceText('我很好', [tok('我', 'wǒ'), tok('很', 'hěn'), tok('好', 'hǎo')])).toBeNull();
    expect(beijingSentenceText('我吃了一点', [tok('你', 'nǐ'), tok('一点', 'yì diǎn')])).toBeNull();
  });
});
