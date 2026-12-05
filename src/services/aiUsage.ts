/**
 * Counts AI requests per model, so the app can show how much of the free-tier
 * daily cap is used.
 *
 * Google exposes neither the cap nor the remaining quota in API responses, so
 * this is a local count: it sees requests made from THIS browser only, while
 * Google counts per project. A key shared across devices will hit its cap
 * sooner than this count suggests, so the UI says "on this device".
 *
 * The cap comes from MODEL_OPTIONS' free-tier table, unless a 429 has taught
 * us the real figure; Google's quota error names the limit it enforced, and
 * that beats a table read by hand.
 */
import { MODEL_OPTIONS, type AIProvider } from '../stores/aiSettingsStore';

const STORAGE_KEY = 'mandao_ai_usage';

interface ModelUsage {
  /** The Pacific-time date `today` counts, as YYYY-MM-DD. */
  day: string;
  today: number;
  total: number;
  /** Daily cap reported by a 429 from the provider, if one has been seen. */
  learnedDailyCap?: number;
}

type UsageStore = Record<string, ModelUsage>;

export interface UsageSummary {
  today: number;
  total: number;
  /** Requests allowed per day, or null when unknown (paid providers). */
  dailyCap: number | null;
  /** Requests allowed per minute, or null when unknown. */
  perMinuteCap: number | null;
  /** Whether dailyCap came from the provider rather than the static table. */
  capLearned: boolean;
}

/**
 * Google's daily quotas reset at midnight Pacific time, not local midnight, so
 * the day boundary has to be computed in that zone or the count would reset
 * hours early or late.
 */
export function pacificDay(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function key(provider: AIProvider, model: string): string {
  return `${provider}:${model}`;
}

function load(): UsageStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as UsageStore) : {};
  } catch {
    return {};
  }
}

function save(store: UsageStore) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage full or unavailable: the count is advisory, never block a request.
  }
  listeners.forEach((l) => l());
}

/** Read one model's entry, rolling `today` over if the Pacific day changed. */
function entry(store: UsageStore, k: string, now: Date): ModelUsage {
  const day = pacificDay(now);
  const e = store[k] ?? { day, today: 0, total: 0 };
  return e.day === day ? e : { ...e, day, today: 0 };
}

/** Record one request sent to the provider, successful or not. */
export function recordRequest(provider: AIProvider, model: string, now: Date = new Date()) {
  const store = load();
  const k = key(provider, model);
  const e = entry(store, k, now);
  store[k] = { ...e, today: e.today + 1, total: e.total + 1 };
  save(store);
}

/**
 * Pull the enforced per-day limit out of a Gemini 429 body.
 *
 * Gemini's RESOURCE_EXHAUSTED error carries google.rpc.QuotaFailure details;
 * a violation whose quotaId mentions "PerDay" has the cap in quotaValue.
 * Returns null for any other shape, including per-minute violations.
 */
export function parseDailyCapFrom429(body: string): number | null {
  try {
    const parsed = JSON.parse(body);
    const details: unknown[] = parsed?.error?.details ?? [];
    for (const d of details) {
      const violations = (d as { violations?: unknown[] })?.violations ?? [];
      for (const v of violations) {
        const { quotaId, quotaValue } = v as { quotaId?: string; quotaValue?: string };
        if (quotaId && /PerDay/i.test(quotaId) && quotaValue) {
          const n = Number(quotaValue);
          if (Number.isFinite(n) && n > 0) return n;
        }
      }
    }
  } catch {
    // Not JSON: nothing to learn.
  }
  return null;
}

/** Store a cap the provider reported, and mark today as used up. */
export function recordDailyCap(provider: AIProvider, model: string, cap: number, now: Date = new Date()) {
  const store = load();
  const k = key(provider, model);
  const e = entry(store, k, now);
  // The provider just refused for the day, so today is spent whatever this
  // device counted; the rest of the quota went to other devices.
  store[k] = { ...e, learnedDailyCap: cap, today: Math.max(e.today, cap) };
  save(store);
}

export function getUsage(provider: AIProvider, model: string, now: Date = new Date()): UsageSummary {
  const e = entry(load(), key(provider, model), now);
  const free = MODEL_OPTIONS[provider].find((o) => o.id === model)?.freeTier;
  const dailyCap = e.learnedDailyCap ?? free?.rpd ?? null;
  return {
    today: e.today,
    total: e.total,
    dailyCap,
    perMinuteCap: free?.rpm ?? null,
    capLearned: e.learnedDailyCap !== undefined,
  };
}

/** Requests left today, or null when the cap is unknown. */
export function remainingToday(provider: AIProvider, model: string, now: Date = new Date()): number | null {
  const u = getUsage(provider, model, now);
  return u.dailyCap === null ? null : Math.max(0, u.dailyCap - u.today);
}

const listeners = new Set<() => void>();

/** For React: re-render when a count changes. Returns an unsubscribe. */
export function subscribeUsage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
