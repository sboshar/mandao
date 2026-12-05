import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  sentenceMasteryFromCards,
  sentenceMasteryForMode,
  groupCardsBySentence,
  getFreeReviewQueue,
  getReviewQueue,
  getDueBreakdown,
  reviewCard,
} from './srs';
import type { SrsCard, ReviewMode } from '../db/schema';
import { card } from '../test/factories';
import { useFSRSSettingsStore } from '../stores/fsrsSettingsStore';
import type { BuiltQueue } from '../lib/anki/queue';
import { dayTiming, DEFAULT_ROLLOVER_HOUR } from '../lib/anki/timing';

vi.mock('../db/repo', () => ({
  getSrsCard: vi.fn(),
  updateSrsCard: vi.fn(),
  insertReviewLog: vi.fn(),
  enqueueSync: vi.fn(),
  getSrsCardsByDeckAndStates: vi.fn(),
  getSrsCardsByDeckAndState: vi.fn(),
  getSrsCardsByIds: vi.fn(),
  getDeck: vi.fn(),
  getReviewLogsSince: vi.fn(),
  getSentencesByTags: vi.fn(),
}));
vi.mock('../db/syncEngine', () => ({
  getDeviceId: () => 'test-device',
}));
vi.mock('../lib/dailyLimits', () => ({
  getNewLimitBumpToday: vi.fn(() => 0),
  getReviewLimitBumpToday: vi.fn(() => 0),
}));

import * as repo from '../db/repo';

describe('sentenceMasteryFromCards', () => {
  it('returns 0 when a sentence has no cards', () => {
    expect(sentenceMasteryFromCards([])).toBe(0);
  });

  it('scores a fully-new sentence as 0', () => {
    const cards = [0, 1, 2, 3].map(() => card({ state: 0, stability: 10 }));
    expect(sentenceMasteryFromCards(cards)).toBe(0);
  });

  it('penalizes a weak mode — one reviewed card, three new, drags the average down', () => {
    const cards = [
      card({ state: 2, stability: 30 }),
      card({ state: 0, stability: 0 }),
      card({ state: 0, stability: 0 }),
      card({ state: 0, stability: 0 }),
    ];
    const score = sentenceMasteryFromCards(cards);
    // One mature card (tanh(1) ≈ 0.76) averaged with three zeros ≈ 0.19
    expect(score).toBeGreaterThan(0.15);
    expect(score).toBeLessThan(0.25);
  });

  it('approaches 1 for a sentence mature across every mode', () => {
    const cards = [1, 2, 3, 4].map(() => card({ state: 2, stability: 365 }));
    const score = sentenceMasteryFromCards(cards);
    expect(score).toBeGreaterThan(0.95);
  });
});

describe('sentenceMasteryForMode', () => {
  it('scores 0 when no card exists for the mode', () => {
    const cards = [card({ reviewMode: 'zh-to-en', state: 2, stability: 100 })];
    expect(sentenceMasteryForMode(cards, 'en-to-zh')).toBe(0);
  });

  it('ignores other modes — surfaces asymmetric mastery', () => {
    const cards: SrsCard[] = [
      card({ reviewMode: 'zh-to-en', state: 2, stability: 365 }),
      card({ reviewMode: 'en-to-zh', state: 0, stability: 0 }),
    ];
    // The whole-sentence overall would be meh (0.5ish) but EN→ZH alone is 0
    expect(sentenceMasteryForMode(cards, 'en-to-zh')).toBe(0);
    expect(sentenceMasteryForMode(cards, 'zh-to-en')).toBeGreaterThan(0.95);
  });
});

describe('groupCardsBySentence', () => {
  it('buckets cards by sentenceId', () => {
    const cards = [
      card({ id: 'a', sentenceId: 's1' }),
      card({ id: 'b', sentenceId: 's2' }),
      card({ id: 'c', sentenceId: 's1' }),
    ];
    const grouped = groupCardsBySentence(cards);
    expect(grouped.get('s1')?.map((c) => c.id)).toEqual(['a', 'c']);
    expect(grouped.get('s2')?.map((c) => c.id)).toEqual(['b']);
  });
});

describe('getFreeReviewQueue', () => {
  const mockedRepo = vi.mocked(repo);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns [] when sentenceIds is empty', async () => {
    const result = await getFreeReviewQueue({
      deckId: 'd1',
      mode: 'both',
      sentenceIds: [],
    });
    expect(result).toEqual([]);
    expect(mockedRepo.getSrsCardsByDeckAndStates).not.toHaveBeenCalled();
  });

  it('ignores due dates — includes cards due far in the future', async () => {
    const farFuture = Date.now() + 1000 * 60 * 60 * 24 * 365; // 1 year
    const cards = [
      card({ id: 'c1', sentenceId: 's1', due: farFuture, state: 2 }),
      card({ id: 'c2', sentenceId: 's2', due: farFuture, state: 2 }),
    ];
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue(cards);

    const result = await getFreeReviewQueue({
      deckId: 'd1',
      mode: 'both',
      sentenceIds: ['s1', 's2'],
      shuffle: false,
    });
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id).sort()).toEqual(['c1', 'c2']);
  });

  it('filters to sentenceIds', async () => {
    const cards = [
      card({ id: 'c1', sentenceId: 's1' }),
      card({ id: 'c2', sentenceId: 's2' }),
      card({ id: 'c3', sentenceId: 's3' }),
      card({ id: 'c4', sentenceId: 's4' }),
      card({ id: 'c5', sentenceId: 's5' }),
    ];
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue(cards);

    const result = await getFreeReviewQueue({
      deckId: 'd1',
      mode: 'both',
      sentenceIds: ['s2', 's4'],
      shuffle: false,
    });
    expect(result.map((c) => c.id).sort()).toEqual(['c2', 'c4']);
  });

  it("filters by mode when not 'both'", async () => {
    const cards: SrsCard[] = [
      card({ id: 'c1', sentenceId: 's1', reviewMode: 'en-to-zh' }),
      card({ id: 'c2', sentenceId: 's1', reviewMode: 'zh-to-en' }),
      card({ id: 'c3', sentenceId: 's2', reviewMode: 'en-to-zh' }),
      card({ id: 'c4', sentenceId: 's2', reviewMode: 'listen-type' }),
    ];
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue(cards);

    const result = await getFreeReviewQueue({
      deckId: 'd1',
      mode: 'en-to-zh',
      sentenceIds: ['s1', 's2'],
      shuffle: false,
    });
    expect(result.map((c) => c.id).sort()).toEqual(['c1', 'c3']);
    expect(result.every((c) => c.reviewMode === 'en-to-zh')).toBe(true);
  });

  it("includes all modes when mode is 'both'", async () => {
    const allModes: ReviewMode[] = [
      'en-to-zh',
      'zh-to-en',
      'py-to-en-zh',
      'listen-type',
      'speak',
    ];
    const cards: SrsCard[] = allModes.map((m, i) =>
      card({ id: `c${i}`, sentenceId: 's1', reviewMode: m }),
    );
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue(cards);

    const result = await getFreeReviewQueue({
      deckId: 'd1',
      mode: 'both',
      sentenceIds: ['s1'],
      shuffle: false,
    });
    const presentModes = new Set(result.map((c) => c.reviewMode));
    for (const m of allModes) {
      expect(presentModes.has(m)).toBe(true);
    }
  });

  it('respects limit', async () => {
    const cards = [
      card({ id: 'c1', sentenceId: 's1' }),
      card({ id: 'c2', sentenceId: 's2' }),
      card({ id: 'c3', sentenceId: 's3' }),
      card({ id: 'c4', sentenceId: 's4' }),
      card({ id: 'c5', sentenceId: 's5' }),
    ];
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue(cards);

    const result = await getFreeReviewQueue({
      deckId: 'd1',
      mode: 'both',
      sentenceIds: ['s1', 's2', 's3', 's4', 's5'],
      shuffle: false,
      limit: 3,
    });
    expect(result.length).toBeLessThanOrEqual(3);
    expect(result).toHaveLength(3);
  });
});

describe('getReviewQueue daily-cap semantics', () => {
  const mockedRepo = vi.mocked(repo);
  const now = Date.now();
  const past = now - 1000;
  // Interday learning is due at a day's rollover, as the scheduler sets it.
  const todayRollover = dayTiming(now, DEFAULT_ROLLOVER_HOUR).dayStart;
  const ids = (q: BuiltQueue) => [...q.intraday, ...q.main].map((c) => c.id);

  function setupDeck(reviewsPerDay = 5, newCardsPerDay = 0) {
    mockedRepo.getDeck.mockResolvedValue({
      id: 'd1',
      name: 'd',
      description: '',
      newCardsPerDay,
      reviewsPerDay,
      createdAt: 0,
    });
    mockedRepo.getReviewLogsSince.mockResolvedValue([]);
    mockedRepo.getSrsCardsByIds.mockResolvedValue([]);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useFSRSSettingsStore.setState({ newCardsIgnoreReviewLimit: false });
  });

  it('caps interday learning + reviews together, leaves intraday uncapped', async () => {
    setupDeck(5);
    const intraday = Array.from({ length: 3 }, (_, i) =>
      card({ id: `i${i}`, state: 1, reps: 1, due: past - (3 - i), lastReview: past - 60_000 }),
    );
    const interday = Array.from({ length: 4 }, (_, i) =>
      card({ id: `r${i}`, state: 3, scheduledDays: 2, due: todayRollover, lastReview: past - 86_400_000 }),
    );
    const reviews = Array.from({ length: 4 }, (_, i) =>
      card({ id: `v${i}`, state: 2, scheduledDays: 30, due: past, lastReview: past }),
    );
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([...intraday, ...interday]);
    mockedRepo.getSrsCardsByDeckAndState.mockImplementation(async (_d, state) =>
      state === 2 ? reviews : [],
    );

    const result = await getReviewQueue('d1', undefined, undefined, now);
    expect(result.intraday.map((c) => c.id)).toEqual(['i0', 'i1', 'i2']);
    // Anki gathers interday learning first: all 4, then 1 review fills the cap of 5.
    expect(result.counts).toEqual({ newCount: 0, reviewCount: 1, interdayLearningCount: 4 });
    expect(result.main).toHaveLength(5);
    expect(result.reviewBacklog).toBe(3);
  });

  it('counts a review due later today, as Anki does', async () => {
    setupDeck(5);
    const laterToday = card({ id: 'v', state: 2, scheduledDays: 3, due: now + 60_000, lastReview: past });
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([]);
    mockedRepo.getSrsCardsByDeckAndState.mockImplementation(async (_d, state) =>
      state === 2 ? [laterToday] : [],
    );
    const result = await getReviewQueue('d1', undefined, undefined, now);
    expect(ids(result)).toEqual(['v']);
  });

  it('shared budget: new cards stop appearing once the review bucket fills', async () => {
    setupDeck(3, 10);
    const reviews = Array.from({ length: 3 }, (_, i) =>
      card({ id: `r${i}`, state: 2, scheduledDays: 30, due: past, lastReview: past }),
    );
    const news = Array.from({ length: 5 }, (_, i) => card({ id: `n${i}`, state: 0 }));
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([]);
    mockedRepo.getSrsCardsByDeckAndState.mockImplementation(async (_d, state) =>
      state === 2 ? reviews : state === 0 ? news : [],
    );

    const result = await getReviewQueue('d1', undefined, undefined, now);
    // Reviews fill the 3-slot cap; no slots left for new cards.
    expect(result.main).toHaveLength(3);
    expect(result.main.every((c) => c.state === 2)).toBe(true);
  });

  it('independent budgets when newCardsIgnoreReviewLimit is on, new cards mixed in', async () => {
    setupDeck(3, 10);
    useFSRSSettingsStore.setState({ newCardsIgnoreReviewLimit: true });
    const reviews = Array.from({ length: 3 }, (_, i) =>
      card({ id: `r${i}`, state: 2, scheduledDays: 30, due: past, lastReview: past }),
    );
    const news = Array.from({ length: 5 }, (_, i) => card({ id: `n${i}`, state: 0, createdAt: i }));
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([]);
    mockedRepo.getSrsCardsByDeckAndState.mockImplementation(async (_d, state) =>
      state === 2 ? reviews : state === 0 ? news : [],
    );

    const result = await getReviewQueue('d1', undefined, undefined, now);
    // Reviews use their full cap, AND new cards still flow up to newCardsPerDay,
    // spread through the reviews rather than after them.
    expect(result.main).toHaveLength(3 + 5);
    expect(result.main.map((c) => (c.state === 0 ? 'n' : 'r')).join('')).toBe('nrnrnnrn');
  });

  it('treats a learning card with no lastReview as intraday (uncapped)', async () => {
    setupDeck(0); // hard cap blocks the review bucket entirely
    const seeded = card({ id: 'l0', state: 1, lastReview: null, due: past });
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([seeded]);
    mockedRepo.getSrsCardsByDeckAndState.mockResolvedValue([]);

    const result = await getReviewQueue('d1', undefined, undefined, now);
    expect(ids(result)).toEqual(['l0']);
  });

  it('applies the cap after mode filtering — modeFilter scopes the bucket', async () => {
    setupDeck(2);
    const zh = Array.from({ length: 3 }, (_, i) =>
      card({ id: `zh${i}`, state: 2, scheduledDays: 1, due: past, lastReview: past, reviewMode: 'zh-to-en' }),
    );
    const en = Array.from({ length: 3 }, (_, i) =>
      card({ id: `en${i}`, state: 2, scheduledDays: 1, due: past, lastReview: past, reviewMode: 'en-to-zh' }),
    );
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([]);
    mockedRepo.getSrsCardsByDeckAndState.mockImplementation(async (_d, state) =>
      state === 2 ? [...zh, ...en] : [],
    );

    const result = await getReviewQueue('d1', 'zh-to-en', undefined, now);
    expect(result.main).toHaveLength(2);
    expect(result.main.every((c) => c.reviewMode === 'zh-to-en')).toBe(true);
  });
});

describe('getDueBreakdown reflects the capped queue', () => {
  const mockedRepo = vi.mocked(repo);
  const now = Date.now();
  const past = now - 1000;
  const todayRollover = dayTiming(now, DEFAULT_ROLLOVER_HOUR).dayStart;

  beforeEach(() => {
    vi.clearAllMocks();
    useFSRSSettingsStore.setState({ newCardsIgnoreReviewLimit: false });
    mockedRepo.getDeck.mockResolvedValue({
      id: 'd1',
      name: 'd',
      description: '',
      newCardsPerDay: 0,
      reviewsPerDay: 3,
      createdAt: 0,
    });
    mockedRepo.getReviewLogsSince.mockResolvedValue([]);
    mockedRepo.getSrsCardsByIds.mockResolvedValue([]);
  });

  it('reports learningCount as intraday-only, reviewCount as the capped bucket, and reviewBacklog accordingly', async () => {
    const intraday = Array.from({ length: 2 }, (_, i) =>
      card({ id: `i${i}`, state: 1, reps: 1, due: past, lastReview: past - 60_000, reviewMode: 'zh-to-en' }),
    );
    const interday = Array.from({ length: 3 }, (_, i) =>
      card({ id: `j${i}`, state: 3, scheduledDays: 1, due: todayRollover, lastReview: past - 86_400_000, reviewMode: 'zh-to-en' }),
    );
    const reviews = Array.from({ length: 4 }, (_, i) =>
      card({ id: `r${i}`, state: 2, scheduledDays: 10, due: past, lastReview: past, reviewMode: 'zh-to-en' }),
    );
    mockedRepo.getSrsCardsByDeckAndStates.mockResolvedValue([...intraday, ...interday]);
    mockedRepo.getSrsCardsByDeckAndState.mockImplementation(async (_d, state) =>
      state === 2 ? reviews : [],
    );

    const breakdown = await getDueBreakdown('d1', now);
    expect(breakdown.byModeAndState['all']).toMatchObject({
      newCount: 0,
      learningCount: 2, // intraday only
      reviewCount: 3, // min(reviewsPerDay=3, interday 3 + review 4 = 7)
      reviewBacklog: 4, // 7 - 3
    });
    expect(breakdown.byMode['zh-to-en']).toBe(5);
  });
});

describe('reviewCard', () => {
  const mockedRepo = vi.mocked(repo);
  const now = new Date('2026-12-05T12:00:00').getTime();

  beforeEach(() => {
    vi.clearAllMocks();
    useFSRSSettingsStore.setState({ learningSteps: ['1m', '10m'], relearningSteps: ['10m'], nextDayStartsAt: 4 });
  });

  async function answer(c: SrsCard, rating: 1 | 2 | 3 | 4) {
    mockedRepo.getSrsCard.mockResolvedValue(c);
    return reviewCard(c.id, rating, now);
  }

  it('walks a new card through the learning steps and graduates it', async () => {
    const fresh = card({ id: 'n', state: 0 });
    const step1 = (await answer(fresh, 3)).card;
    expect(step1).toMatchObject({ state: 1, remainingSteps: 1 });
    expect(step1.due - now).toBeGreaterThanOrEqual(10 * 60_000);

    const graduated = (await answer({ ...step1, lastReview: now - 10 * 60_000 }, 3)).card;
    expect(graduated.state).toBe(2);
    expect(graduated.remainingSteps).toBe(0);
    // Review intervals are whole days, due at the rollover.
    expect(graduated.due).toBe(dayTiming(graduated.due, 4).dayStart);
  });

  it('sends remaining steps with the sync op', async () => {
    await answer(card({ id: 'n', state: 0 }), 1);
    const op = mockedRepo.enqueueSync.mock.calls[0][0] as { payload: Record<string, unknown> };
    expect(op.payload.new_remaining_steps).toBe(2);
    expect(op.payload.new_state).toBe(1);
  });

  it('gives the same interval for the same card and rep (seeded fuzz)', async () => {
    const review = card({ id: 'r', state: 2, stability: 20, difficulty: 5, scheduledDays: 15, reps: 6, lastReview: now - 15 * 86_400_000, due: now });
    const a = (await answer(review, 3)).card;
    const b = (await answer(review, 3)).card;
    expect(a.scheduledDays).toBe(b.scheduledDays);
  });
});
