/**
 * SRS service. Scheduling and queue order follow Anki with FSRS on, via the
 * port in src/lib/anki (checked against Anki's own backend by its tests).
 */
import * as repo from '../db/repo';
import { enqueueSync } from '../db/repo';
import type { SrsCard, ReviewLog, ReviewMode } from '../db/schema';
import { v4 as uuid } from 'uuid';
import { getDeviceId } from '../db/syncEngine';
import { getFSRSSettings, toSchedConfig, toQueueOptions } from '../stores/fsrsSettingsStore';
import { getNewLimitBumpToday, getReviewLimitBumpToday } from '../lib/dailyLimits';
import {
  nextStates,
  fuzzSeed,
  inferRemainingSteps,
  type SchedCard,
  type CardStateNum,
  type Rating,
} from '../lib/anki/states';
import { buildQueue, isIntradayLearningCard, type BuiltQueue } from '../lib/anki/queue';
import { dayTiming } from '../lib/anki/timing';

export type Grade = Rating;

export interface UndoInfo {
  cardId: string;
  logId: string;
  oldCardState: Partial<SrsCard>;
  /** The opId of the sync op in the outbox — used to delete it on undo. */
  syncOpId: string;
}

export interface ReviewResult {
  undo: UndoInfo;
  /** The card as saved after the answer, for requeueing in the session. */
  card: SrsCard;
}

/** Our card → the scheduler's view of it. */
export function toSchedCard(card: SrsCard, learnSteps: number[], relearnSteps: number[]): SchedCard {
  const steps = card.state === 3 ? relearnSteps : learnSteps;
  return {
    state: card.state as CardStateNum,
    stability: card.stability,
    difficulty: card.difficulty,
    lastReview: card.lastReview,
    scheduledDays: card.scheduledDays,
    remainingSteps: card.remainingSteps ?? inferRemainingSteps(card, steps),
    reps: card.reps,
    lapses: card.lapses,
  };
}

/** Review a card with a given rating. Updates the card and logs the review. */
export async function reviewCard(cardId: string, rating: Grade, nowMs = Date.now()): Promise<ReviewResult> {
  const card = await repo.getSrsCard(cardId);
  if (!card) throw new Error(`Card not found: ${cardId}`);

  const config = toSchedConfig(getFSRSSettings());
  const sched = toSchedCard(card, config.learnSteps, config.relearnSteps);
  // Anki seeds fuzz with the card id and its rep count, so the same answer
  // on the same card always lands on the same interval.
  const next = nextStates(sched, nowMs, config, fuzzSeed(card.id, card.reps))[rating];

  const newCardState = {
    due: next.due,
    stability: next.stability,
    difficulty: next.difficulty,
    elapsedDays: next.elapsedDays,
    scheduledDays: next.scheduledDays,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state,
    lastReview: nowMs,
    remainingSteps: next.remainingSteps,
  };

  const oldCardState: Partial<SrsCard> = {
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsedDays,
    scheduledDays: card.scheduledDays,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    lastReview: card.lastReview,
    remainingSteps: card.remainingSteps ?? null,
  };

  await repo.updateSrsCard(cardId, newCardState);

  const logId = uuid();
  const opId = uuid();
  const log: ReviewLog = {
    id: logId,
    cardId,
    rating,
    state: card.state,
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsedDays,
    scheduledDays: card.scheduledDays,
    reviewedAt: nowMs,
  };
  await repo.insertReviewLog(log);

  // Enqueue sync immediately so it persists even if the tab closes.
  // If the user undoes, we delete the outbox entry (compensating transaction).
  await enqueueSync({
    op: 'reviewCard',
    payload: {
      id: logId,
      card_id: cardId,
      rating,
      state: card.state,
      due: card.due,
      stability: card.stability,
      difficulty: card.difficulty,
      elapsed_days: card.elapsedDays,
      scheduled_days: card.scheduledDays,
      reviewed_at: nowMs,
      op_id: opId,
      device_id: getDeviceId(),
      new_due: newCardState.due,
      new_stability: newCardState.stability,
      new_difficulty: newCardState.difficulty,
      new_elapsed_days: newCardState.elapsedDays,
      new_scheduled_days: newCardState.scheduledDays,
      new_reps: newCardState.reps,
      new_lapses: newCardState.lapses,
      new_state: newCardState.state,
      new_remaining_steps: newCardState.remainingSteps,
    },
  });

  return {
    undo: { cardId, logId, oldCardState, syncOpId: opId },
    card: { ...card, ...newCardState },
  };
}

/** Undo the most recent review — reverts local state and removes the pending sync op. */
export async function undoReview(undo: UndoInfo): Promise<void> {
  await repo.updateSrsCard(undo.cardId, undo.oldCardState);
  await repo.deleteReviewLog(undo.logId);
  await repo.deletePendingSyncOp(undo.syncOpId);
}

/** Start of the current Anki day (the rollover hour, not midnight). */
function todayStartMs(nowMs = Date.now()): number {
  return dayTiming(nowMs, getFSRSSettings().nextDayStartsAt).dayStart;
}

/**
 * How many new cards the user can still see today, deck-wide. The cap is
 * shared across review modes — matches Anki's "new cards/day" semantic.
 * Adds any "Increase today's new card limit" bump the user has applied.
 */
async function newCardsRemainingToday(deckId: string, newCardsPerDay: number): Promise<number> {
  const todayLogs = await repo.getReviewLogsSince(todayStartMs());
  // A card first answered today was new when it was answered (its log's state is 0).
  const newReviewedToday = new Set(todayLogs.filter((r) => r.state === 0).map((r) => r.cardId)).size;
  const cap = newCardsPerDay + getNewLimitBumpToday(deckId);
  return Math.max(0, cap - newReviewedToday);
}

/**
 * How many new cards to deliver after the review bucket is filled. Anki's
 * default has the two caps share a budget; the newCardsIgnoreReviewLimit
 * toggle reverts to independent caps.
 */
function newCardSlots(newRemaining: number, reviewLimit: number, reviewBucketSize: number): number {
  if (getFSRSSettings().newCardsIgnoreReviewLimit) return newRemaining;
  return Math.min(newRemaining, Math.max(0, reviewLimit - reviewBucketSize));
}

/**
 * Today's study queue for a deck, optionally filtered by review mode and/or
 * tags, built the way Anki builds it: intraday learning in its own queue;
 * interday learning, reviews (shuffled within each day) and new cards mixed
 * into the main queue, within the daily limits.
 */
export async function getReviewQueue(
  deckId: string,
  modeFilter?: ReviewMode | 'both',
  tagFilter?: string[] | null,
  nowMs = Date.now(),
): Promise<BuiltQueue> {
  const settings = getFSRSSettings();
  const deck = await repo.getDeck(deckId);
  if (!deck) {
    return { intraday: [], main: [], counts: { newCount: 0, reviewCount: 0, interdayLearningCount: 0 }, reviewBacklog: 0, newBacklog: 0 };
  }

  // If filtering by tags, get the set of matching sentence IDs (union of all selected tags)
  let tagSentenceIds: Set<string> | null = null;
  if (tagFilter && tagFilter.length > 0) {
    const tagged = await repo.getSentencesByTags(tagFilter);
    tagSentenceIds = new Set(tagged.map((s) => s.id));
  }

  const modeOk = (c: SrsCard) =>
    !modeFilter || modeFilter === 'both' || c.reviewMode === modeFilter;
  const tagOk = (c: SrsCard) =>
    !tagSentenceIds || tagSentenceIds.has(c.sentenceId);
  const ok = (c: SrsCard) => modeOk(c) && tagOk(c);

  const [learning, reviews, newCards, newRemaining] = await Promise.all([
    repo.getSrsCardsByDeckAndStates(deckId, [1, 3]),
    repo.getSrsCardsByDeckAndState(deckId, 2),
    repo.getSrsCardsByDeckAndState(deckId, 0),
    newCardsRemainingToday(deckId, deck.newCardsPerDay),
  ]);

  const reviewLimit = deck.reviewsPerDay + getReviewLimitBumpToday(deckId);
  return buildQueue(
    {
      learning: learning.filter(ok),
      review: reviews.filter(ok),
      newCards: newCards.filter(ok),
      reviewLimit,
      newLimit: (gathered) => newCardSlots(newRemaining, reviewLimit, gathered),
    },
    toQueueOptions(settings),
    nowMs,
  );
}

/**
 * Cards today's queue won't show: reviews and interday learning due after
 * today, and intraday learning due beyond the learn-ahead limit.
 */
function notDueTodayFilter(nowMs: number): (c: SrsCard) => boolean {
  const settings = getFSRSSettings();
  const { nextDayAt } = dayTiming(nowMs, settings.nextDayStartsAt);
  const learnAheadCutoff = nowMs + settings.learnAheadMinutes * 60_000;
  return (c) =>
    isIntradayLearningCard(c, settings.nextDayStartsAt) ? c.due > learnAheadCutoff : c.due >= nextDayAt;
}

/**
 * Bonus queue of cards that aren't due yet but are coming up soonest. The
 * regular queue is empty (or close to it) and the user wants to keep going.
 *
 * Ratings still write to FSRS as normal early reviews — elapsed-time is
 * meaningful, so this isn't cram-mode. New cards (state 0) are excluded;
 * they aren't "ahead", they're always available and have their own daily cap.
 */
export async function getStudyAheadQueue(
  deckId: string,
  modeFilter?: ReviewMode | 'both',
  tagFilter?: string[] | null,
  limit?: number,
): Promise<SrsCard[]> {
  const now = Date.now();

  let tagSentenceIds: Set<string> | null = null;
  if (tagFilter && tagFilter.length > 0) {
    const tagged = await repo.getSentencesByTags(tagFilter);
    tagSentenceIds = new Set(tagged.map((s) => s.id));
  }

  const modeOk = (c: SrsCard) =>
    !modeFilter || modeFilter === 'both' || c.reviewMode === modeFilter;
  const tagOk = (c: SrsCard) =>
    !tagSentenceIds || tagSentenceIds.has(c.sentenceId);

  const [learningRelearning, reviewCards] = await Promise.all([
    repo.getSrsCardsByDeckAndStates(deckId, [1, 3]),
    repo.getSrsCardsByDeckAndState(deckId, 2),
  ]);

  const notDueToday = notDueTodayFilter(now);
  const future = [...learningRelearning, ...reviewCards]
    .filter((c) => notDueToday(c) && modeOk(c) && tagOk(c))
    .sort((a, b) => a.due - b.due);

  return typeof limit === 'number' ? future.slice(0, limit) : future;
}

export interface FreeReviewQueueArgs {
  deckId: string;
  mode: ReviewMode | 'both';
  sentenceIds: string[];
  shuffle?: boolean;
  limit?: number | null;
}

/**
 * Build a queue for free review. Unlike {@link getReviewQueue} this ignores
 * due dates and daily limits — the user is opting in to drill specific cards.
 * Cards returned here are NEVER passed to FSRS scheduling; the caller must
 * skip {@link reviewCard} writes.
 */
export async function getFreeReviewQueue(args: FreeReviewQueueArgs): Promise<SrsCard[]> {
  const { deckId, mode, sentenceIds, shuffle = true, limit } = args;
  if (sentenceIds.length === 0) return [];

  const restrict = new Set(sentenceIds);
  const all = await repo.getSrsCardsByDeckAndStates(deckId, [0, 1, 2, 3]);
  let filtered = all.filter(
    (c) => (mode === 'both' || c.reviewMode === mode) && restrict.has(c.sentenceId)
  );

  if (shuffle) {
    for (let i = filtered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [filtered[i], filtered[j]] = [filtered[j], filtered[i]];
    }
  }

  if (limit && limit > 0) filtered = filtered.slice(0, limit);
  return filtered;
}

/** Get counts for dashboard display */
export async function getDueCounts(
  deckId: string
): Promise<{ newCount: number; reviewCount: number; learningCount: number }> {
  const now = Date.now();

  const [newCount, reviewCount, learningCount] = await Promise.all([
    repo.countSrsCardsByDeckAndState(deckId, 0),
    repo.countDueSrsCardsByDeckAndStates(deckId, [2], now),
    repo.countDueSrsCardsByDeckAndStates(deckId, [1, 3], now),
  ]);

  return { newCount, reviewCount, learningCount };
}

/** Per-card mastery — 0 for new, saturates near 1 around ~30 days of stability. */
function cardMastery(card: SrsCard): number {
  if (card.state === 0) return 0;
  return Math.tanh(card.stability / 30);
}

/**
 * Overall per-sentence mastery derived from its 4 SRS cards (one per review mode).
 *
 * Averages the per-card mastery across all modes, so weak modes drag the score
 * down — "I can read it but can't produce it" shouldn't count as fully known.
 * A sentence fresh across every mode scores 0; fully mature scores near 1.
 */
export function sentenceMasteryFromCards(cards: SrsCard[]): number {
  if (cards.length === 0) return 0;
  const total = cards.reduce((sum, c) => sum + cardMastery(c), 0);
  return total / cards.length;
}

/**
 * Mastery for a single review mode — useful when the user wants to drill one
 * direction (e.g. sort by "least known EN→ZH"). Returns 0 if no card exists
 * for the given mode, since having no card is equivalent to having a new one.
 */
export function sentenceMasteryForMode(cards: SrsCard[], mode: ReviewMode): number {
  const card = cards.find((c) => c.reviewMode === mode);
  return card ? cardMastery(card) : 0;
}

/** Group all SrsCards by their sentenceId for bulk mastery scoring. */
export function groupCardsBySentence(cards: SrsCard[]): Map<string, SrsCard[]> {
  const map = new Map<string, SrsCard[]>();
  for (const card of cards) {
    const existing = map.get(card.sentenceId);
    if (existing) existing.push(card);
    else map.set(card.sentenceId, [card]);
  }
  return map;
}

export type ModeCounts = Record<ReviewMode, number>;

/**
 * Per-mode counts. The first three are what the user can review *right now*
 * (cap-applied, matches getReviewQueue). The "*Backlog" / futureCount fields
 * are what *could* be reviewed via Custom Study actions — used by the
 * Dashboard to decide which Custom Study rows to show when due === 0.
 */
export interface ModeStateCounts {
  newCount: number;
  learningCount: number;
  reviewCount: number;
  /** Unseen new cards held back by the daily new-card cap. */
  newBacklog: number;
  /** Already-due review cards held back by the daily review cap. */
  reviewBacklog: number;
  /** Cards scheduled in the future (study-ahead candidates). */
  futureCount: number;
}

export const EMPTY_MODE_STATE: ModeStateCounts = {
  newCount: 0, learningCount: 0, reviewCount: 0,
  newBacklog: 0, reviewBacklog: 0, futureCount: 0,
};

export interface DueBreakdown {
  byMode: ModeCounts;
  byModeAndState: Record<ReviewMode | 'all', ModeStateCounts>;
}

/**
 * Due card counts broken down by review mode and card state. Counts are
 * cap-aware: they reflect what `getReviewQueue` would actually return for
 * each mode, so "X due (today)" matches what clicking Study delivers.
 *
 * Also surfaces "what could be unlocked": newBacklog/reviewBacklog (cards
 * the daily caps are holding back) and futureCount (study-ahead candidates).
 */
export async function getDueBreakdown(deckId: string, nowMs = Date.now()): Promise<DueBreakdown> {
  const deck = await repo.getDeck(deckId);
  if (!deck) {
    const empty = EMPTY_MODE_STATE;
    const byModeAndState = {
      'all': empty, 'en-to-zh': empty, 'zh-to-en': empty,
      'py-to-en-zh': empty, 'listen-type': empty, 'speak': empty,
    };
    return {
      byMode: { 'en-to-zh': 0, 'zh-to-en': 0, 'py-to-en-zh': 0, 'listen-type': 0, 'speak': 0 },
      byModeAndState,
    };
  }

  const settings = getFSRSSettings();
  const opts = toQueueOptions(settings);
  const learnAheadCutoff = nowMs + settings.learnAheadMinutes * 60_000;

  const [newCards, learningCards, reviewCards, newRemaining] = await Promise.all([
    repo.getSrsCardsByDeckAndState(deckId, 0),
    repo.getSrsCardsByDeckAndStates(deckId, [1, 3]),
    repo.getSrsCardsByDeckAndState(deckId, 2),
    newCardsRemainingToday(deckId, deck.newCardsPerDay),
  ]);

  const reviewLimit = deck.reviewsPerDay + getReviewLimitBumpToday(deckId);
  const futureCards = [...learningCards, ...reviewCards].filter(notDueTodayFilter(nowMs));

  const modes: (ReviewMode | 'all')[] = ['all', 'en-to-zh', 'zh-to-en', 'py-to-en-zh', 'listen-type', 'speak'];
  const byMode: ModeCounts = { 'en-to-zh': 0, 'zh-to-en': 0, 'py-to-en-zh': 0, 'listen-type': 0, 'speak': 0 };
  const byModeAndState = {} as DueBreakdown['byModeAndState'];

  for (const m of modes) {
    const modeOk = (c: SrsCard) => m === 'all' || c.reviewMode === m;
    // The same build getReviewQueue does, so the counts match what Study delivers.
    const q = buildQueue(
      {
        learning: learningCards.filter(modeOk),
        review: reviewCards.filter(modeOk),
        newCards: newCards.filter(modeOk),
        reviewLimit,
        newLimit: (gathered) => newCardSlots(newRemaining, reviewLimit, gathered),
      },
      opts,
      nowMs,
    );
    // Anki's learning count: intraday cards due now or within learn-ahead.
    const learningCount = q.intraday.filter((c) => c.due <= learnAheadCutoff).length;
    const reviewCount = q.counts.reviewCount + q.counts.interdayLearningCount;

    byModeAndState[m] = {
      newCount: q.counts.newCount,
      learningCount,
      reviewCount,
      newBacklog: q.newBacklog,
      reviewBacklog: q.reviewBacklog,
      futureCount: futureCards.filter(modeOk).length,
    };
    if (m !== 'all') byMode[m] = q.counts.newCount + learningCount + reviewCount;
  }

  return { byMode, byModeAndState };
}
