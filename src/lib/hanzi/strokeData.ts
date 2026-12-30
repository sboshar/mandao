/**
 * Stroke data for the writing pad.
 *
 * Hanzi Writer draws and grades from per-character JSON (outline paths plus
 * stroke medians) published as the `hanzi-writer-data` npm package, which is
 * derived from Make Me a Hanzi's graphics.txt (Arphic Public License). The
 * full set is ~9,500 files / 32 MB, far too much to ship in the PWA, so each
 * character is fetched from jsDelivr the first time it is needed and kept in
 * IndexedDB (`localDb.hanziStrokes`). `prefetchStrokeData` fills the cache for
 * a whole deck in one go, after which the pad works offline.
 */
import type { HanziStrokeRecord } from '../../db/localDb';

export type StrokeJson = HanziStrokeRecord['data'];

/** Pinned so cached data never silently changes shape under the pad. */
export const HANZI_WRITER_DATA_VERSION = '2.0.1';

export function strokeDataUrl(char: string): string {
  return `https://cdn.jsdelivr.net/npm/hanzi-writer-data@${HANZI_WRITER_DATA_VERSION}/${encodeURIComponent(char)}.json`;
}

/** The slice of a Dexie table this module uses, so tests can swap in a Map. */
export interface StrokeStore {
  get(char: string): Promise<HanziStrokeRecord | undefined>;
  put(record: HanziStrokeRecord): Promise<unknown>;
  /** Which of `chars` are already cached. */
  has(chars: string[]): Promise<Set<string>>;
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface StrokeLoaderDeps {
  store: StrokeStore;
  fetch: FetchLike;
  now?: () => number;
}

/** Thrown when the data set has no entry for a character (HTTP 404). */
export class NoStrokeDataError extends Error {
  readonly char: string;
  constructor(char: string) {
    super(`No stroke data for ${char}`);
    this.char = char;
    this.name = 'NoStrokeDataError';
  }
}

function isStrokeJson(v: unknown): v is StrokeJson {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return Array.isArray(o.strokes) && Array.isArray(o.medians) && o.strokes.length === o.medians.length && o.strokes.length > 0;
}

export function createStrokeLoader(deps: StrokeLoaderDeps) {
  const now = deps.now ?? Date.now;
  // In-flight and known-missing lookups, so one pad re-render or a prefetch
  // racing the pad never fetches the same character twice.
  const inflight = new Map<string, Promise<StrokeJson>>();
  const missing = new Set<string>();

  async function load(char: string): Promise<StrokeJson> {
    const cached = await deps.store.get(char);
    if (cached) return cached.data;
    if (missing.has(char)) throw new NoStrokeDataError(char);

    const res = await deps.fetch(strokeDataUrl(char));
    if (res.status === 404) {
      missing.add(char);
      throw new NoStrokeDataError(char);
    }
    if (!res.ok) throw new Error(`Stroke data request for ${char} failed (${res.status})`);
    const data = await res.json();
    if (!isStrokeJson(data)) throw new Error(`Stroke data for ${char} is malformed`);
    await deps.store.put({ char, data, fetchedAt: now() });
    return data;
  }

  function getStrokeData(char: string): Promise<StrokeJson> {
    const existing = inflight.get(char);
    if (existing) return existing;
    const p = load(char).finally(() => inflight.delete(char));
    inflight.set(char, p);
    return p;
  }

  /**
   * Download every character in `chars` that is not cached yet. Characters
   * the data set lacks are reported in `missing`, network failures in
   * `failed`; neither stops the rest.
   */
  async function prefetchStrokeData(
    chars: string[],
    onProgress?: (done: number, total: number) => void,
    concurrency = 6,
  ): Promise<{ fetched: string[]; missing: string[]; failed: string[] }> {
    const unique = [...new Set(chars)];
    const have = await deps.store.has(unique);
    const todo = unique.filter((c) => !have.has(c));
    const fetched: string[] = [];
    const missingOut: string[] = [];
    const failed: string[] = [];
    let done = 0;
    onProgress?.(0, todo.length);

    let next = 0;
    async function worker() {
      while (next < todo.length) {
        const char = todo[next++];
        try {
          await getStrokeData(char);
          fetched.push(char);
        } catch (e) {
          (e instanceof NoStrokeDataError ? missingOut : failed).push(char);
        }
        done++;
        onProgress?.(done, todo.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
    return { fetched, missing: missingOut, failed };
  }

  /** Which of `chars` can be drawn offline right now. */
  function cachedChars(chars: string[]): Promise<Set<string>> {
    return deps.store.has([...new Set(chars)]);
  }

  return { getStrokeData, prefetchStrokeData, cachedChars };
}

// ── App-wide instance backed by Dexie ──────────────────────────────────────

let defaultLoader: ReturnType<typeof createStrokeLoader> | null = null;

async function getDefaultLoader() {
  if (defaultLoader) return defaultLoader;
  const { localDb } = await import('../../db/localDb');
  const store: StrokeStore = {
    get: (char) => localDb.hanziStrokes.get(char),
    put: (record) => localDb.hanziStrokes.put(record),
    has: async (chars) => {
      const keys = await localDb.hanziStrokes.where('char').anyOf(chars).primaryKeys();
      return new Set(keys);
    },
  };
  defaultLoader = createStrokeLoader({ store, fetch: (url) => fetch(url) });
  return defaultLoader;
}

export async function getStrokeData(char: string): Promise<StrokeJson> {
  return (await getDefaultLoader()).getStrokeData(char);
}

export async function prefetchStrokeData(
  chars: string[],
  onProgress?: (done: number, total: number) => void,
) {
  return (await getDefaultLoader()).prefetchStrokeData(chars, onProgress);
}

export async function cachedStrokeChars(chars: string[]): Promise<Set<string>> {
  return (await getDefaultLoader()).cachedChars(chars);
}
