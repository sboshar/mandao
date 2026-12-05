import { describe, it, expect, beforeEach } from 'vitest';
import {
  pacificDay,
  parseDailyCapFrom429,
  recordRequest,
  recordDailyCap,
  getUsage,
  remainingToday,
} from './aiUsage';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

describe('pacificDay', () => {
  it('uses Pacific time, not UTC', () => {
    // 2026-12-05 07:00 UTC is still 2026-12-04 in Los Angeles (UTC-8).
    expect(pacificDay(new Date('2026-12-05T07:00:00Z'))).toBe('2026-12-04');
    expect(pacificDay(new Date('2026-12-05T09:00:00Z'))).toBe('2026-12-05');
  });
});

describe('parseDailyCapFrom429', () => {
  it('reads the per-day quota from a Gemini RESOURCE_EXHAUSTED body', () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                quotaValue: '20',
              },
            ],
          },
        ],
      },
    });
    expect(parseDailyCapFrom429(body)).toBe(20);
  });

  it('ignores per-minute violations', () => {
    const body = JSON.stringify({
      error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', quotaValue: '5' }] }] },
    });
    expect(parseDailyCapFrom429(body)).toBeNull();
  });

  it('returns null for non-JSON bodies', () => {
    expect(parseDailyCapFrom429('Too Many Requests')).toBeNull();
  });
});

describe('usage counting', () => {
  const day1 = new Date('2026-12-05T20:00:00Z');
  const day2 = new Date('2026-12-06T20:00:00Z');

  it('counts today and total, against the free-tier table cap', () => {
    recordRequest('gemini', 'gemini-4-hydrogen', day1);
    recordRequest('gemini', 'gemini-4-hydrogen', day1);
    const u = getUsage('gemini', 'gemini-4-hydrogen', day1);
    expect(u).toMatchObject({ today: 2, total: 2, dailyCap: 20, perMinuteCap: 5, capLearned: false });
    expect(remainingToday('gemini', 'gemini-4-hydrogen', day1)).toBe(18);
  });

  it('resets today on a new Pacific day but keeps the total', () => {
    recordRequest('gemini', 'gemini-4-hydrogen', day1);
    recordRequest('gemini', 'gemini-4-hydrogen', day2);
    expect(getUsage('gemini', 'gemini-4-hydrogen', day2)).toMatchObject({ today: 1, total: 2 });
  });

  it('keeps models separate', () => {
    recordRequest('gemini', 'gemini-4-hydrogen', day1);
    expect(getUsage('gemini', 'gemini-3.5-flash-lite', day1).today).toBe(0);
  });

  it('prefers a cap learned from a 429 and marks the day used up', () => {
    recordRequest('gemini', 'gemini-3.5-flash-lite', day1);
    recordDailyCap('gemini', 'gemini-3.5-flash-lite', 250, day1);
    const u = getUsage('gemini', 'gemini-3.5-flash-lite', day1);
    expect(u).toMatchObject({ dailyCap: 250, capLearned: true, today: 250 });
    expect(remainingToday('gemini', 'gemini-3.5-flash-lite', day1)).toBe(0);
  });

  it('has no cap for providers without a free tier', () => {
    recordRequest('openai', 'gpt-4o-mini', day1);
    expect(getUsage('openai', 'gpt-4o-mini', day1).dailyCap).toBeNull();
    expect(remainingToday('openai', 'gpt-4o-mini', day1)).toBeNull();
  });
});
