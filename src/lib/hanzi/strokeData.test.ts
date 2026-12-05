import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import {
  createStrokeLoader,
  NoStrokeDataError,
  strokeDataUrl,
  type FetchLike,
  type StrokeStore,
} from './strokeData';
import type { HanziStrokeRecord } from '../../db/localDb';

const MA = { strokes: ['M 0 0 L 1 1', 'M 2 2 L 3 3'], medians: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]], radStrokes: [0] };

function memoryStore(): StrokeStore & { rows: Map<string, HanziStrokeRecord> } {
  const rows = new Map<string, HanziStrokeRecord>();
  return {
    rows,
    get: async (c) => rows.get(c),
    put: async (r) => { rows.set(r.char, r); },
    has: async (cs) => new Set(cs.filter((c) => rows.has(c))),
  };
}

function fakeFetch(table: Record<string, unknown>, fail: Set<string> = new Set()) {
  return vi.fn<FetchLike>(async (url) => {
    const char = decodeURIComponent(url.split('/').pop()!.replace(/\.json$/, ''));
    if (fail.has(char)) return { ok: false, status: 503, json: async () => ({}) };
    if (!(char in table)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => table[char] };
  });
}

describe('strokeDataUrl', () => {
  it('pins the data version and encodes the character', () => {
    expect(strokeDataUrl('妈')).toBe('https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/%E5%A6%88.json');
  });
});

describe('createStrokeLoader', () => {
  it('fetches once, then serves from the cache', async () => {
    const store = memoryStore();
    const fetch = fakeFetch({ 妈: MA });
    const loader = createStrokeLoader({ store, fetch, now: () => 42 });

    expect(await loader.getStrokeData('妈')).toEqual(MA);
    expect(store.rows.get('妈')).toEqual({ char: '妈', data: MA, fetchedAt: 42 });
    expect(await loader.getStrokeData('妈')).toEqual(MA);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('works offline for cached characters', async () => {
    const store = memoryStore();
    await store.put({ char: '妈', data: MA, fetchedAt: 1 });
    const fetch = vi.fn<FetchLike>(async () => { throw new TypeError('Failed to fetch'); });
    const loader = createStrokeLoader({ store, fetch });
    expect(await loader.getStrokeData('妈')).toEqual(MA);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shares one request between concurrent callers', async () => {
    const fetch = fakeFetch({ 妈: MA });
    const loader = createStrokeLoader({ store: memoryStore(), fetch });
    await Promise.all([loader.getStrokeData('妈'), loader.getStrokeData('妈')]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reports a 404 as NoStrokeDataError and does not ask again', async () => {
    const fetch = fakeFetch({});
    const loader = createStrokeLoader({ store: memoryStore(), fetch });
    await expect(loader.getStrokeData('𠀀')).rejects.toBeInstanceOf(NoStrokeDataError);
    await expect(loader.getStrokeData('𠀀')).rejects.toBeInstanceOf(NoStrokeDataError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not cache server errors or malformed data', async () => {
    const store = memoryStore();
    const loader = createStrokeLoader({ store, fetch: fakeFetch({ 好: { strokes: [] } }, new Set(['妈'])) });
    await expect(loader.getStrokeData('妈')).rejects.toThrow(/503/);
    await expect(loader.getStrokeData('好')).rejects.toThrow(/malformed/);
    expect(store.rows.size).toBe(0);
  });

  it('prefetches only what is missing and sorts out failures', async () => {
    const store = memoryStore();
    await store.put({ char: '好', data: MA, fetchedAt: 1 });
    const fetch = fakeFetch({ 妈: MA, 马: MA, 好: MA }, new Set(['女']));
    const loader = createStrokeLoader({ store, fetch });
    const progress: [number, number][] = [];

    const r = await loader.prefetchStrokeData(['妈', '马', '好', '妈', '女', '𠀀'], (d, t) => progress.push([d, t]), 2);

    expect(r.fetched.sort()).toEqual(['妈', '马'].sort());
    expect(r.missing).toEqual(['𠀀']);
    expect(r.failed).toEqual(['女']);
    expect(fetch).toHaveBeenCalledTimes(4); // not 好 (cached), not 妈 twice
    expect(progress[0]).toEqual([0, 4]);
    expect(progress.at(-1)).toEqual([4, 4]);
    expect([...(await loader.cachedChars(['妈', '马', '好', '女']))].sort()).toEqual(['好', '妈', '马'].sort());
  });
});

describe('Dexie hanziStrokes table', () => {
  it('round-trips a record and finds cached keys', async () => {
    const { localDb } = await import('../../db/localDb');
    await localDb.hanziStrokes.put({ char: '妈', data: MA, fetchedAt: 5 });
    expect((await localDb.hanziStrokes.get('妈'))?.data).toEqual(MA);
    const keys = await localDb.hanziStrokes.where('char').anyOf(['妈', '马']).primaryKeys();
    expect(keys).toEqual(['妈']);
  });
});
