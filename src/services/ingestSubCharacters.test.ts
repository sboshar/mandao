import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('../db/syncEngine', () => ({ getDeviceId: () => 'test', scheduleSyncSoon: () => {} }));

import { localDb } from '../db/localDb';
import { setCachedUserId } from '../db/repo';
import { deleteSentence, ingestSentence, type TokenInput } from './ingestion';

const DICT = readFileSync(resolve(__dirname, '../../public/makemeahanzi/dictionary.txt'), 'utf8');

const TV: TokenInput = {
  surfaceForm: '电视', pinyinNumeric: 'dian4 shi4', english: 'television', partOfSpeech: 'n',
  characters: [
    { char: '电', pinyinNumeric: 'dian4', english: 'electricity' },
    { char: '视', pinyinNumeric: 'shi4', english: 'to look at' },
  ],
};
const char = (surfaceForm: string, pinyinNumeric: string, english: string): TokenInput =>
  ({ surfaceForm, pinyinNumeric, english, partOfSpeech: 'v' });
const add = (chinese: string, tokens: TokenInput[]) => ingestSentence({ chinese, english: chinese, tokens });

async function partsOf(headword: string): Promise<string[]> {
  const parent = await localDb.meanings.where('headword').equals(headword).first();
  const links = await localDb.meaningLinks.where('parentMeaningId').equals(parent!.id).sortBy('position');
  return Promise.all(links.map(async (l) => (await localDb.meanings.get(l.childMeaningId))!.headword));
}

describe('ingestSentence saves sub-characters', () => {
  let online = true;
  beforeEach(async () => {
    online = true;
    vi.stubGlobal('fetch', async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return { ok: true, status: 200, text: async () => DICT };
    });
    setCachedUserId('test-user');
    await Promise.all(localDb.tables.map((t) => t.clear()));
  });
  afterEach(() => vi.unstubAllGlobals());

  // First, because a successful load is kept for the life of the module.
  it('still saves the sentence when the dictionary is unavailable', async () => {
    online = false;
    await add('电视', [TV]);
    expect(await localDb.sentences.count()).toBe(1);
    expect((await localDb.meanings.toArray()).filter((m) => m.type === 'component')).toEqual([]);
  });

  it('links the parts of each character and syncs them with the sentence', async () => {
    await add('电视', [TV]);
    expect(await partsOf('视')).toEqual(['礻', '见']);
    const jian = await localDb.meanings.where('headword').equals('见').first();
    expect(jian).toMatchObject({ type: 'component', pinyinNumeric: 'jian4', englishShort: 'to see' });

    const { payload } = (await localDb.outbox.toArray()).find((o) => o.op === 'ingestBundle')!;
    const ids = new Set(payload.meanings.map((m: { id: string }) => m.id));
    expect(payload.meaning_links.filter((l: { role: string }) => l.role === 'component').length).toBeGreaterThanOrEqual(2);
    for (const l of payload.meaning_links) {
      expect(ids.has(l.parent_meaning_id) && ids.has(l.child_meaning_id)).toBe(true);
    }
  });

  it('continues through real characters and stops at radicals', async () => {
    await add('谢', [char('谢', 'xie4', 'to thank')]);
    expect(await partsOf('谢')).toEqual(['讠', '射']);
    expect(await partsOf('射')).toEqual(['身', '寸']);
    expect(await partsOf('寸')).toEqual([]);
  });

  it('reuses a character the deck already has', async () => {
    await add('见', [char('见', 'jian4', 'to meet')]);
    await add('电视', [TV]);
    const jian = await localDb.meanings.where('headword').equals('见').toArray();
    expect(jian.map((m) => m.englishShort)).toEqual(['to meet']);
  });

  it('does not link twice when a character comes up again', async () => {
    await add('视', [char('视', 'shi4', 'to look at')]);
    await add('视视', [char('视', 'shi4', 'to look at'), char('视', 'shi4', 'to look at')]);
    expect(await partsOf('视')).toEqual(['礻', '见']);
  });

  it('removes the parts again when the only sentence using them is deleted', async () => {
    const id = await add('电视', [TV]);
    await deleteSentence(id);
    expect(await localDb.meanings.count()).toBe(0);
    expect(await localDb.meaningLinks.count()).toBe(0);
  });
});
