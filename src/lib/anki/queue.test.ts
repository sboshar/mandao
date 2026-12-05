import { describe, it, expect, beforeAll } from 'vitest';
import { card } from '../../test/factories';
import {
  intersperse,
  buildQueue,
  sortDueCards,
  newSession,
  peek,
  afterAnswer,
  sessionCounts,
  nextLearningDue,
  ANKI_QUEUE_DEFAULTS,
  type QueueOptions,
} from './queue';
import { dayTiming } from './timing';

const MIN = 60_000;
const DAY = 86_400_000;

beforeAll(() => {
  process.env.TZ = 'America/New_York';
});

// Noon, so "today" is unambiguous whatever the rollover.
const NOW = new Date('2026-12-05T12:00:00-05:00').getTime();

describe('intersperse (Anki intersperser.rs test vectors)', () => {
  const a = [1, 2, 3];
  it('mixes evenly', () => {
    expect(intersperse(a, [11, 22, 33])).toEqual([1, 11, 2, 22, 3, 33]);
    expect(intersperse(a, [11, 22])).toEqual([1, 11, 2, 22, 3]);
  });
  it('adds from the longer list first', () => {
    expect(intersperse(a, [11, 22, 33, 44, 55, 66])).toEqual([11, 1, 22, 33, 2, 44, 55, 3, 66]);
  });
  it('spreads space evenly', () => {
    expect(intersperse(a, [11, 22, 33, 44, 55, 66, 77, 88])).toEqual([11, 22, 1, 33, 44, 2, 55, 66, 3, 77, 88]);
  });
  it('handles an empty list', () => {
    expect(intersperse(a, [])).toEqual([1, 2, 3]);
  });
});

describe('review order "day"', () => {
  const opts: QueueOptions = ANKI_QUEUE_DEFAULTS;
  const reviews = Array.from({ length: 40 }, (_, i) =>
    card({ id: `r${i}`, state: 2, due: NOW - 2 * 3600_000 + i * 1000, lastReview: NOW - 5 * DAY }),
  );

  it('shuffles cards due the same day', () => {
    const order = sortDueCards(reviews, opts, NOW).map((c) => c.id);
    expect(order).not.toEqual(reviews.map((c) => c.id));
    expect(new Set(order).size).toBe(reviews.length);
  });

  it('is stable while the cards are unchanged', () => {
    expect(sortDueCards(reviews, opts, NOW)).toEqual(sortDueCards([...reviews].reverse(), opts, NOW));
  });

  it('reshuffles a card once it changes', () => {
    const before = sortDueCards(reviews, opts, NOW).map((c) => c.id);
    const touched = reviews.map((c) => ({ ...c, lastReview: NOW - 4 * DAY }));
    expect(sortDueCards(touched, opts, NOW).map((c) => c.id)).not.toEqual(before);
  });

  it('puts earlier days first', () => {
    const old = card({ id: 'old', state: 2, due: NOW - 3 * DAY });
    const order = sortDueCards([...reviews, old], opts, NOW);
    expect(order[0].id).toBe('old');
  });
});

describe('buildQueue', () => {
  const opts = ANKI_QUEUE_DEFAULTS;
  const { nextDayAt } = dayTiming(NOW, 4);

  it('counts a review due later today as due, like Anki', () => {
    const r = card({ id: 'r', state: 2, due: nextDayAt - 1 });
    const q = buildQueue({ learning: [], review: [r], newCards: [], reviewLimit: 100, newLimit: () => 0 }, opts, NOW);
    expect(q.main.map((c) => c.id)).toEqual(['r']);
  });

  it('applies the review limit to interday learning first', () => {
    const dayLearn = card({ id: 'dl', state: 1, due: dayTiming(NOW, 4).dayStart });
    const reviews = [1, 2, 3].map((i) => card({ id: `r${i}`, state: 2, due: NOW - DAY }));
    const q = buildQueue({ learning: [dayLearn], review: reviews, newCards: [], reviewLimit: 2, newLimit: () => 0 }, opts, NOW);
    expect(q.counts).toEqual({ newCount: 0, reviewCount: 1, interdayLearningCount: 1 });
    expect(q.reviewBacklog).toBe(2);
  });

  it('keeps intraday learning out of the main queue', () => {
    const learn = card({ id: 'l', state: 1, due: NOW + 5 * MIN, reps: 1, lastReview: NOW - 5 * MIN });
    const q = buildQueue({ learning: [learn], review: [], newCards: [], reviewLimit: 100, newLimit: () => 0 }, opts, NOW);
    expect(q.intraday.map((c) => c.id)).toEqual(['l']);
    expect(q.main).toEqual([]);
  });

  it('mixes new cards through the reviews', () => {
    const reviews = [1, 2, 3].map((i) => card({ id: `r${i}`, state: 2, due: NOW - DAY }));
    const news = [1, 2, 3].map((i) => card({ id: `n${i}`, state: 0, createdAt: i }));
    const q = buildQueue({ learning: [], review: reviews, newCards: news, reviewLimit: 100, newLimit: () => 3 }, opts, NOW);
    const kinds = q.main.map((c) => (c.state === 0 ? 'n' : 'r'));
    expect(kinds).toEqual(['r', 'n', 'r', 'n', 'r', 'n']);
  });

  it('gathers new cards by position, then sorts by template', () => {
    const news = [
      card({ id: 'a-en', sentenceId: 'a', reviewMode: 'en-to-zh', state: 0, createdAt: 1 }),
      card({ id: 'a-zh', sentenceId: 'a', reviewMode: 'zh-to-en', state: 0, createdAt: 1 }),
      card({ id: 'b-en', sentenceId: 'b', reviewMode: 'en-to-zh', state: 0, createdAt: 2 }),
      card({ id: 'b-zh', sentenceId: 'b', reviewMode: 'zh-to-en', state: 0, createdAt: 2 }),
      card({ id: 'c-zh', sentenceId: 'c', reviewMode: 'zh-to-en', state: 0, createdAt: 3 }),
    ];
    const q = buildQueue({ learning: [], review: [], newCards: news, reviewLimit: 100, newLimit: () => 4 }, opts, NOW);
    expect(q.main.map((c) => c.id)).toEqual(['a-zh', 'b-zh', 'a-en', 'b-en']);
    expect(q.newBacklog).toBe(1);
  });
});

describe('session', () => {
  const mainCard = card({ id: 'm', state: 2, due: NOW - DAY });

  it('shows due learning first, then main, then learning within learn-ahead', () => {
    const dueNow = card({ id: 'now', state: 1, reps: 1, due: NOW - MIN, lastReview: NOW - 2 * MIN });
    const soon = card({ id: 'soon', state: 1, reps: 1, due: NOW + 10 * MIN, lastReview: NOW });
    let s = newSession({ intraday: [dueNow, soon], main: [mainCard] }, NOW);
    expect(peek(s, NOW).card?.id).toBe('now');
    s = afterAnswer(s, { ...dueNow, state: 2, due: NOW + 3 * DAY }, NOW);
    expect(peek(s, NOW).card?.id).toBe('m');
    s = afterAnswer(s, { ...mainCard, due: NOW + 9 * DAY }, NOW);
    expect(peek(s, NOW).card?.id).toBe('soon');
  });

  it('requeues a card answered into a sub-day step', () => {
    const fresh = card({ id: 'n', state: 0 });
    let s = newSession({ intraday: [], main: [fresh, mainCard] }, NOW);
    s = afterAnswer(s, { ...fresh, state: 1, reps: 1, due: NOW + MIN, lastReview: NOW }, NOW);
    expect(peek(s, NOW).card?.id).toBe('m');
    expect(sessionCounts(s)).toEqual({ learning: 1, main: 1, total: 2 });
    s = afterAnswer(s, { ...mainCard, due: NOW + 9 * DAY }, NOW + 30_000);
    // Learn-ahead: the 1-minute step is shown now rather than waited on.
    expect(peek(s, NOW + 30_000).card?.id).toBe('n');
  });

  it('does not show the same card twice in a row when it can avoid it', () => {
    const a = card({ id: 'a', state: 1, reps: 1, due: NOW - MIN, lastReview: NOW - 2 * MIN });
    const b = card({ id: 'b', state: 1, reps: 1, due: NOW, lastReview: NOW - MIN });
    let s = newSession({ intraday: [a, b], main: [] }, NOW);
    s = afterAnswer(s, { ...a, due: NOW + MIN }, NOW);
    expect(peek(s, NOW).card?.id).toBe('b');
    s = afterAnswer(s, { ...b, due: NOW + MIN }, NOW);
    // b would come back first (due NOW+1min, same as a) — a is placed before it.
    expect(peek(s, NOW).card?.id).toBe('a');
  });

  it('waits for learning cards beyond learn-ahead', () => {
    const later = card({ id: 'l', state: 1, reps: 1, due: NOW + 60 * MIN, lastReview: NOW });
    const s = newSession({ intraday: [later], main: [] }, NOW);
    expect(peek(s, NOW).card).toBeNull();
    expect(nextLearningDue(s)).toBe(NOW + 60 * MIN);
    expect(peek(s, NOW + 41 * MIN).card?.id).toBe('l');
  });

  it('drops a card that graduates out of today', () => {
    const fresh = card({ id: 'n', state: 0 });
    let s = newSession({ intraday: [], main: [fresh] }, NOW);
    s = afterAnswer(s, { ...fresh, state: 2, reps: 1, due: NOW + 3 * DAY, lastReview: NOW }, NOW);
    expect(peek(s, NOW).card).toBeNull();
    expect(sessionCounts(s).total).toBe(0);
  });
});
