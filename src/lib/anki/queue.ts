/**
 * Anki's study queue, ported from rslib/src/scheduler/queue (Anki main).
 *
 * Building (builder/mod.rs, gathering.rs, sorting.rs):
 *   - Intraday learning cards (sub-day steps) live in their own queue, sorted
 *     by (never answered last, due).
 *   - Interday learning cards and reviews are gathered in that order against
 *     the review limit, each sorted by the review order. Every order ends with
 *     a per-card hash of (id, last modified), so cards due the same day come
 *     out shuffled, and the shuffle is stable until the card changes.
 *   - New cards are gathered (by position or randomly), then sorted (by
 *     template, i.e. review mode, by default).
 *   - Interday learning is mixed into reviews, then new cards into that, using
 *     the Intersperser, which spreads the shorter list evenly through the
 *     longer one.
 *
 * Studying (queue/mod.rs, learning.rs):
 *   - Next card: intraday learning due now, then the main queue, then
 *     intraday learning due within the learn-ahead limit (20 minutes).
 *   - A card answered into a sub-day step goes back into the learning queue,
 *     placed after the next card if it would otherwise come straight back.
 */
import type { SrsCard, ReviewMode } from '../../db/schema';
import { FsrsModel } from './fsrsModel';
import { DEFAULT_ROLLOVER_HOUR, dayOffset, dayTiming } from './timing';
import { isInterdayLearning } from './states';

export type ReviewOrder =
  | 'day'
  | 'random'
  | 'intervals-ascending'
  | 'intervals-descending'
  | 'difficulty-ascending'
  | 'difficulty-descending'
  | 'retrievability-ascending'
  | 'retrievability-descending'
  | 'relative-overdueness'
  | 'added'
  | 'reverse-added';

export type NewGatherOrder = 'lowest-position' | 'highest-position' | 'random-notes' | 'random-cards';

export type NewSortOrder =
  | 'template'
  | 'template-then-random'
  | 'random-note-then-template'
  | 'random-card'
  | 'no-sort';

export type ReviewMix = 'mix' | 'after-reviews' | 'before-reviews';

export interface QueueOptions {
  reviewOrder: ReviewOrder;
  newGatherOrder: NewGatherOrder;
  newSortOrder: NewSortOrder;
  /** Where new cards go relative to reviews. */
  newMix: ReviewMix;
  /** Where interday learning cards go relative to reviews. */
  interdayLearningMix: ReviewMix;
  rolloverHour: number;
  /** FSRS, for the retrievability orders. */
  params?: readonly number[];
  desiredRetention: number;
}

/** Anki's defaults for a new deck. */
export const ANKI_QUEUE_DEFAULTS: QueueOptions = {
  reviewOrder: 'day',
  newGatherOrder: 'lowest-position',
  newSortOrder: 'template',
  newMix: 'mix',
  interdayLearningMix: 'mix',
  rolloverHour: DEFAULT_ROLLOVER_HOUR,
  desiredRetention: 0.9,
};

/** Anki's default learn-ahead limit, in seconds. */
export const DEFAULT_LEARN_AHEAD_SECS = 20 * 60;

/** Card "templates": the review modes, in the order the app creates them. */
export const TEMPLATE_ORDER: readonly ReviewMode[] = ['zh-to-en', 'en-to-zh', 'py-to-en-zh', 'listen-type', 'speak'];

// ── mixing ───────────────────────────────────────────────────────────

/** builder/intersperser.rs: evenly mix `two` into `one`. */
export function intersperse<T>(one: readonly T[], two: readonly T[]): T[] {
  const ratio = (one.length + 1) / (two.length + 1);
  const out: T[] = [];
  let i = 0;
  let j = 0;
  while (i < one.length || j < two.length) {
    if (i < one.length && j < two.length) {
      if ((j + 1) * ratio < i + 1) out.push(two[j++]);
      else out.push(one[i++]);
    } else if (i < one.length) {
      out.push(one[i++]);
    } else {
      out.push(two[j++]);
    }
  }
  return out;
}

function mix<T>(reviews: readonly T[], other: readonly T[], mode: ReviewMix): T[] {
  switch (mode) {
    case 'after-reviews':
      return [...reviews, ...other];
    case 'before-reviews':
      return [...other, ...reviews];
    case 'mix':
      return intersperse(reviews, other);
  }
}

// ── hashing ──────────────────────────────────────────────────────────

/**
 * Anki sorts with fnvhash(...) in SQL: FNV-1a over the arguments. IDs here are
 * strings, so the bytes (and the order they give) differ, but the property is
 * the same: random-looking, and stable for the same inputs.
 */
export function fnvHash(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0xff; // separator, so ("ab","c") and ("a","bc") differ
    h = Math.imul(h, 0x01000193);
  }
  // FNV barely mixes its last bytes into the high bits, so a changed
  // timestamp would hardly move the order. Finish with murmur3's fmix32.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** gathering.rs knuth_salt: spread a small day number over 32 bits. */
function knuthSalt(day: number): number {
  return Math.imul(day >>> 0, 2654435761) >>> 0;
}

function templateIndex(mode: ReviewMode): number {
  const i = TEMPLATE_ORDER.indexOf(mode);
  return i === -1 ? TEMPLATE_ORDER.length : i;
}

type Key = number[];

function byKeys<T>(cards: readonly T[], key: (c: T) => Key): T[] {
  const keyed = cards.map((c, i) => ({ c, k: key(c), i }));
  keyed.sort((a, b) => {
    for (let n = 0; n < a.k.length; n++) {
      if (a.k[n] !== b.k[n]) return a.k[n] < b.k[n] ? -1 : 1;
    }
    return a.i - b.i; // stable
  });
  return keyed.map((x) => x.c);
}

// ── ordering ─────────────────────────────────────────────────────────

/** Anki's "today" day number for ordering: rollover-aware day of `due`. */
function dueDay(card: SrsCard, nowMs: number, rolloverHour: number): number {
  return dayOffset(card.due, nowMs, rolloverHour);
}

/** storage/card/mod.rs review_order_sql, for reviews and interday learning. */
export function sortDueCards(cards: readonly SrsCard[], opts: QueueOptions, nowMs: number): SrsCard[] {
  const { reviewOrder, rolloverHour } = opts;
  // Anki hashes (id, mod). The last answer time stands in for mod here: it
  // changes when the card is answered and is the same on every device.
  const random = (c: SrsCard) => fnvHash(c.id, c.lastReview ?? c.createdAt);
  const model = new FsrsModel(opts.params);
  const elapsedDays = (c: SrsCard) => (c.lastReview == null ? 0 : Math.max(0, nowMs - c.lastReview) / 86_400_000);
  const retrievability = (c: SrsCard) =>
    c.stability > 0 ? model.powerForgettingCurve(elapsedDays(c), c.stability) : 1;
  const decay = -(opts.params?.[20] ?? 0.1542);
  const relativeOverdueness = (c: SrsCard) => {
    // extract_fsrs_relative_retrievability, ascending = most overdue first.
    const r = Math.max(0.0001, retrievability(c));
    const dr = Math.max(0.0001, opts.desiredRetention);
    return -(Math.pow(r, 1 / decay) - 1) / (Math.pow(dr, 1 / decay) - 1);
  };

  const key = (c: SrsCard): Key => {
    switch (reviewOrder) {
      case 'day':
        return [dueDay(c, nowMs, rolloverHour), random(c)];
      case 'random':
        return [random(c)];
      case 'intervals-ascending':
        return [c.scheduledDays, random(c)];
      case 'intervals-descending':
        return [-c.scheduledDays, random(c)];
      // Anki's "ease" orders become difficulty with FSRS: low ease = high difficulty.
      case 'difficulty-descending':
        return [-c.difficulty, random(c)];
      case 'difficulty-ascending':
        return [c.difficulty, random(c)];
      case 'retrievability-ascending':
        return [retrievability(c), random(c)];
      case 'retrievability-descending':
        return [-retrievability(c), random(c)];
      case 'relative-overdueness':
        return [relativeOverdueness(c), random(c)];
      // nid asc, ord asc: the note (sentence) added first, then its templates.
      case 'added':
        return [c.createdAt, templateIndex(c.reviewMode), random(c)];
      case 'reverse-added':
        return [-c.createdAt, templateIndex(c.reviewMode), random(c)];
    }
  };
  return byKeys(cards, key);
}

/**
 * Gather order (storage NewCardSorting). Position is the order cards were
 * added; siblings (same sentence) share it and come out together.
 */
export function gatherNewCards(cards: readonly SrsCard[], order: NewGatherOrder, today: number): SrsCard[] {
  const salt = knuthSalt(today);
  switch (order) {
    case 'lowest-position':
      return byKeys(cards, (c) => [c.createdAt, templateIndex(c.reviewMode)]);
    case 'highest-position':
      return byKeys(cards, (c) => [-c.createdAt, templateIndex(c.reviewMode)]);
    case 'random-notes':
      return byKeys(cards, (c) => [fnvHash(c.sentenceId, salt), templateIndex(c.reviewMode)]);
    case 'random-cards':
      return byKeys(cards, (c) => [fnvHash(c.id, salt)]);
  }
}

/** builder/sorting.rs, applied to the gathered (limited) new cards. */
export function sortNewCards(cards: readonly SrsCard[], order: NewSortOrder, today: number): SrsCard[] {
  const byId = (c: SrsCard) => fnvHash(c.id, today);
  const byNote = (c: SrsCard) => fnvHash(c.sentenceId, today);
  switch (order) {
    case 'no-sort':
      return [...cards];
    case 'template':
      return byKeys(cards, (c) => [templateIndex(c.reviewMode)]);
    case 'template-then-random':
      return byKeys(cards, (c) => [templateIndex(c.reviewMode), byId(c)]);
    case 'random-note-then-template':
      return byKeys(cards, (c) => [byNote(c), templateIndex(c.reviewMode)]);
    case 'random-card':
      return byKeys(cards, (c) => [byId(c)]);
  }
}

// ── building ─────────────────────────────────────────────────────────

/** True for a learning card waiting on a sub-day step. */
export function isIntradayLearningCard(card: SrsCard, rolloverHour: number): boolean {
  return (card.state === 1 || card.state === 3) && !isInterdayLearning(card, rolloverHour);
}

export interface QueueInput {
  /** Learning and relearning cards, any due. */
  learning: readonly SrsCard[];
  /** Review cards, any due. */
  review: readonly SrsCard[];
  /** New cards. */
  newCards: readonly SrsCard[];
  reviewLimit: number;
  /** New cards still allowed today, given the reviews gathered. */
  newLimit: (reviewsGathered: number) => number;
}

export interface BuiltQueue {
  /** Sub-day learning cards due before the next rollover. */
  intraday: SrsCard[];
  /** Interday learning, reviews and new cards, mixed. */
  main: SrsCard[];
  counts: { newCount: number; reviewCount: number; interdayLearningCount: number };
  /** Due reviews and interday learning left out by the review limit. */
  reviewBacklog: number;
  /** New cards left out by the new limit. */
  newBacklog: number;
}

export function buildQueue(input: QueueInput, opts: QueueOptions, nowMs: number): BuiltQueue {
  const { rolloverHour } = opts;
  const { nextDayAt } = dayTiming(nowMs, rolloverHour);
  const today = Math.floor(dayTiming(nowMs, rolloverHour).dayStart / 86_400_000);

  const intraday: SrsCard[] = [];
  const dayLearning: SrsCard[] = [];
  for (const c of input.learning) {
    if (isIntradayLearningCard(c, rolloverHour)) {
      if (c.due < nextDayAt) intraday.push(c);
    } else if (c.due < nextDayAt) {
      dayLearning.push(c);
    }
  }
  const dueReviews = input.review.filter((c) => c.due < nextDayAt);

  // gathering.rs: interday learning first, then reviews, against one limit.
  let limit = Math.max(0, input.reviewLimit);
  const learnSorted = sortDueCards(dayLearning, opts, nowMs);
  const takenLearning = learnSorted.slice(0, limit);
  limit -= takenLearning.length;
  const reviewSorted = sortDueCards(dueReviews, opts, nowMs);
  const takenReviews = reviewSorted.slice(0, limit);
  const reviewsGathered = takenLearning.length + takenReviews.length;

  const newLimit = Math.max(0, input.newLimit(reviewsGathered));
  const gathered = gatherNewCards(input.newCards, opts.newGatherOrder, today).slice(0, newLimit);
  const newSorted = sortNewCards(gathered, opts.newSortOrder, today);

  const withLearning = mix(takenReviews, takenLearning, opts.interdayLearningMix);
  const main = mix(withLearning, newSorted, opts.newMix);

  return {
    intraday: sortLearning(intraday),
    main,
    counts: {
      newCount: newSorted.length,
      reviewCount: takenReviews.length,
      interdayLearningCount: takenLearning.length,
    },
    reviewBacklog: dayLearning.length + dueReviews.length - reviewsGathered,
    newBacklog: input.newCards.length - newSorted.length,
  };
}

/** LearningQueueEntry::cmp_by_reps_then_due. */
function learningKey(c: SrsCard): Key {
  return [c.reps === 0 ? 1 : 0, c.due];
}

function sortLearning(cards: readonly SrsCard[]): SrsCard[] {
  return byKeys(cards, learningKey);
}

// ── studying ─────────────────────────────────────────────────────────

export interface SessionState {
  intraday: SrsCard[];
  main: SrsCard[];
  /** current_learning_cutoff: learning cards due by this are "due now". */
  cutoff: number;
  learnAheadMs: number;
  rolloverHour: number;
}

export function newSession(
  built: Pick<BuiltQueue, 'intraday' | 'main'>,
  nowMs: number,
  opts: { learnAheadSecs?: number; rolloverHour?: number } = {},
): SessionState {
  return {
    intraday: [...built.intraday],
    main: [...built.main],
    cutoff: nowMs,
    learnAheadMs: (opts.learnAheadSecs ?? DEFAULT_LEARN_AHEAD_SECS) * 1000,
    rolloverHour: opts.rolloverHour ?? DEFAULT_ROLLOVER_HOUR,
  };
}

const aheadCutoff = (s: SessionState) => s.cutoff + s.learnAheadMs;

/** CardQueues::iter: the order cards will be shown. */
function ordered(s: SessionState): SrsCard[] {
  const now = s.intraday.filter((c) => c.due <= s.cutoff);
  const ahead = s.intraday.filter((c) => c.due > s.cutoff && c.due <= aheadCutoff(s));
  return [...now, ...s.main, ...ahead];
}

/**
 * The next card. As in Anki's counts(), when nothing is left the cutoff moves
 * up to now first, so learning cards that have since come due appear.
 */
export function peek(s: SessionState, nowMs: number): { card: SrsCard | null; session: SessionState } {
  let first = ordered(s)[0] ?? null;
  if (!first && nowMs > s.cutoff) {
    s = { ...s, cutoff: nowMs };
    first = ordered(s)[0] ?? null;
  }
  return { card: first, session: s };
}

/** Learning cards due now or within learn-ahead, plus the main queue. */
export function sessionCounts(s: SessionState): { learning: number; main: number; total: number } {
  const learning = s.intraday.filter((c) => c.due <= aheadCutoff(s)).length;
  return { learning, main: s.main.length, total: learning + s.main.length };
}

/** When the next learning card beyond learn-ahead comes due, if any. */
export function nextLearningDue(s: SessionState): number | null {
  const later = s.intraday.filter((c) => c.due > aheadCutoff(s));
  return later.length ? Math.min(...later.map((c) => c.due)) : null;
}

/**
 * After answering `answered` (the card as it is now saved): take it off the
 * queues, put it back into learning if its next step is still today, and move
 * the cutoff to now (update_queues_after_answering_card).
 */
export function afterAnswer(s: SessionState, answered: SrsCard, nowMs: number): SessionState {
  const intraday = s.intraday.filter((c) => c.id !== answered.id);
  let main = s.main;
  if (main[0]?.id === answered.id) main = main.slice(1);
  else main = main.filter((c) => c.id !== answered.id);

  let next: SessionState = { ...s, intraday, main };
  const { nextDayAt } = dayTiming(nowMs, s.rolloverHour);
  if (isIntradayLearningCard(answered, s.rolloverHour) && answered.due < nextDayAt) {
    next = requeueLearning(next, answered);
  }
  return { ...next, cutoff: Math.max(next.cutoff, nowMs) };
}

/** learning.rs requeue_learning_entry. */
function requeueLearning(s: SessionState, card: SrsCard): SessionState {
  let entry = card;
  const cutoff = aheadCutoff(s);
  // If it would be shown again straight away and nothing else is waiting in
  // the main queue, place it just after the next learning card instead.
  if (entry.due <= cutoff && s.main.length === 0) {
    const front = s.intraday[0];
    if (front && front.due >= entry.due && front.due + 1000 < cutoff) {
      entry = { ...entry, due: front.due + 1000 };
    }
  }
  const intraday = [...s.intraday];
  const k = learningKey(entry);
  let idx = intraday.findIndex((c) => {
    const o = learningKey(c);
    return o[0] > k[0] || (o[0] === k[0] && o[1] > k[1]);
  });
  if (idx === -1) idx = intraday.length;
  intraday.splice(idx, 0, entry);
  return { ...s, intraday };
}
