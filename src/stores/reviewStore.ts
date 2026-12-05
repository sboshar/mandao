/**
 * Review session store.
 *
 * A session works like Anki's study queues (src/lib/anki/queue.ts): learning
 * cards due now come first, then the main queue (reviews and new cards,
 * mixed), then learning cards due within the learn-ahead limit. A card
 * answered into a sub-day learning step comes back later in the session.
 */
import { create } from 'zustand';
import type { SrsCard } from '../db/schema';
import type { UndoInfo, ReviewResult } from '../services/srs';
import {
  newSession,
  peek,
  afterAnswer,
  sessionCounts,
  nextLearningDue,
  type SessionState,
  type BuiltQueue,
} from '../lib/anki/queue';

interface ReviewState {
  session: SessionState | null;
  /** The card on screen, chosen when the session last moved. */
  current: SrsCard | null;
  isFlipped: boolean;
  isLoading: boolean;
  undoInfo: UndoInfo | null;
  /** The session as it was before the last answer, for undo. */
  beforeLastAnswer: SessionState | null;
  /** When true, ratings/actions must NOT write to FSRS. */
  isFreeReview: boolean;

  /** A fixed list of cards: free review and study ahead. */
  setQueue: (cards: SrsCard[], opts?: { freeReview?: boolean; learnAheadSecs?: number; rolloverHour?: number }) => void;
  /** Today's queue as Anki builds it. */
  setBuiltQueue: (built: Pick<BuiltQueue, 'intraday' | 'main'>, opts?: { learnAheadSecs?: number; rolloverHour?: number }) => void;
  flip: () => void;
  /**
   * Move on from the current card. Pass the review result after a rating so a
   * card still in learning is requeued; pass nothing to just drop it (free review).
   */
  next: (result?: ReviewResult) => void;
  prev: () => void;
  /** Free-review only: send the current card to the back of the queue and advance. */
  requeueCurrent: () => void;
  /** Look again for a card, e.g. once a waiting learning card comes due. */
  refresh: () => void;
  currentCard: () => SrsCard | null;
  /** Cards left now: learning due within learn-ahead, plus the main queue. */
  remaining: () => number;
  /** When nothing is left now: when the next learning card comes due, if any. */
  waitingUntil: () => number | null;
  clearUndo: () => void;
  reset: () => void;
}

const EMPTY = {
  session: null,
  current: null,
  isFlipped: false,
  isLoading: false,
  undoInfo: null,
  beforeLastAnswer: null,
  isFreeReview: false,
};

function show(session: SessionState, now = Date.now()) {
  const { card, session: s } = peek(session, now);
  return { session: s, current: card };
}

function dropCard(s: SessionState, id: string): SessionState {
  return { ...s, intraday: s.intraday.filter((c) => c.id !== id), main: s.main.filter((c) => c.id !== id) };
}

export const useReviewStore = create<ReviewState>((set, get) => ({
  ...EMPTY,

  setQueue: (cards, opts) => {
    const now = Date.now();
    const session = newSession({ intraday: [], main: cards }, now, opts);
    set({ ...EMPTY, isFreeReview: opts?.freeReview ?? false, ...show(session, now) });
  },

  setBuiltQueue: (built, opts) => {
    const now = Date.now();
    const session = newSession(built, now, opts);
    set({ ...EMPTY, ...show(session, now) });
  },

  flip: () => set({ isFlipped: true }),

  next: (result) => {
    const { session, current } = get();
    if (!session || !current) return;
    const now = Date.now();
    const moved = result ? afterAnswer(session, result.card, now) : dropCard(session, current.id);
    set({
      ...show(moved, now),
      isFlipped: false,
      undoInfo: result?.undo ?? null,
      beforeLastAnswer: result ? session : null,
    });
  },

  prev: () => {
    const { beforeLastAnswer, undoInfo } = get();
    if (!beforeLastAnswer) return;
    // Put the answered card back where it was, with its pre-answer state so
    // the UI isn't stale after undo.
    const patch = (c: SrsCard) =>
      undoInfo && c.id === undoInfo.cardId ? { ...c, ...undoInfo.oldCardState } : c;
    const restored: SessionState = {
      ...beforeLastAnswer,
      intraday: beforeLastAnswer.intraday.map(patch),
      main: beforeLastAnswer.main.map(patch),
    };
    const { card } = peek(restored, restored.cutoff);
    set({ session: restored, current: card, isFlipped: false, undoInfo: null, beforeLastAnswer: null });
  },

  requeueCurrent: () => {
    const { session, current } = get();
    if (!session || !current) return;
    const rest = dropCard(session, current.id);
    // Only one card left: requeueing would put it right back on screen and
    // trap the user. Treat "Again later" as "next" and end the session instead.
    const moved = sessionCounts(rest).total === 0 ? rest : { ...rest, main: [...rest.main, current] };
    set({ ...show(moved), isFlipped: false, undoInfo: null, beforeLastAnswer: null });
  },

  refresh: () => {
    const { session, current } = get();
    if (!session || current) return;
    set(show(session));
  },

  currentCard: () => get().current,

  remaining: () => {
    const { session } = get();
    return session ? sessionCounts(session).total : 0;
  },

  waitingUntil: () => {
    const { session, current } = get();
    if (!session || current) return null;
    return nextLearningDue(session);
  },

  clearUndo: () => set({ undoInfo: null }),

  reset: () => set({ ...EMPTY }),
}));
