import { describe, it, expect, beforeEach } from 'vitest';
import { useReviewStore } from './reviewStore';
import { card } from '../test/factories';
import type { ReviewResult } from '../services/srs';

const answered = (c: ReturnType<typeof card>, oldState = {}): ReviewResult => ({
  card: c,
  undo: { cardId: c.id, logId: 'log', syncOpId: 'op', oldCardState: oldState },
});

describe('useReviewStore — requeueCurrent', () => {
  beforeEach(() => {
    useReviewStore.getState().reset();
  });

  it('moves current card to the end of the queue and shows the next one', () => {
    const cards = [
      card({ id: 'a' }),
      card({ id: 'b' }),
      card({ id: 'c' }),
    ];
    const store = useReviewStore.getState();
    store.setQueue(cards, { freeReview: true });

    store.requeueCurrent();

    const { session, currentCard, remaining } = useReviewStore.getState();
    expect(currentCard()?.id).toBe('b');
    expect(session!.main[session!.main.length - 1].id).toBe('a');
    expect(remaining()).toBe(3);
  });

  it('single-card queue ends the session instead of looping', () => {
    const cards = [card({ id: 'only' })];
    const store = useReviewStore.getState();
    store.setQueue(cards, { freeReview: true });

    store.requeueCurrent();

    const state = useReviewStore.getState();
    expect(state.currentCard()).toBeNull();
    expect(state.remaining()).toBe(0);
  });

  it('clears isFlipped and undoInfo', () => {
    const cards = [card({ id: 'a' }), card({ id: 'b' }), card({ id: 'c' })];
    const store = useReviewStore.getState();
    store.setQueue(cards, { freeReview: true });

    // Flip first
    store.flip();
    expect(useReviewStore.getState().isFlipped).toBe(true);

    store.requeueCurrent();

    const after = useReviewStore.getState();
    expect(after.isFlipped).toBe(false);
    expect(after.undoInfo).toBeNull();
  });
});

describe('useReviewStore — answering', () => {
  beforeEach(() => {
    useReviewStore.getState().reset();
  });

  it('brings a card in a sub-day learning step back later in the session', () => {
    const now = Date.now();
    const a = card({ id: 'a', state: 0 });
    const b = card({ id: 'b', state: 2, due: now - 86_400_000 });
    useReviewStore.getState().setBuiltQueue({ intraday: [], main: [a, b] });

    // Again on a new card: 1-minute step.
    useReviewStore.getState().next(answered({ ...a, state: 1, reps: 1, due: now + 60_000, lastReview: now }));
    expect(useReviewStore.getState().currentCard()?.id).toBe('b');
    expect(useReviewStore.getState().remaining()).toBe(2);

    // b graduates out of today; a is within learn-ahead, so it shows now.
    useReviewStore.getState().next(answered({ ...b, due: now + 5 * 86_400_000 }));
    expect(useReviewStore.getState().currentCard()?.id).toBe('a');
  });

  it('waits when the only cards left are learning cards beyond learn-ahead', () => {
    const now = Date.now();
    const a = card({ id: 'a', state: 0 });
    useReviewStore.getState().setBuiltQueue({ intraday: [], main: [a] });
    useReviewStore.getState().next(answered({ ...a, state: 1, reps: 1, due: now + 60 * 60_000, lastReview: now }));

    const s = useReviewStore.getState();
    expect(s.currentCard()).toBeNull();
    expect(s.remaining()).toBe(0);
    expect(s.waitingUntil()).toBe(now + 60 * 60_000);
  });

  it('undo puts the card back on screen with its old state', () => {
    const now = Date.now();
    const a = card({ id: 'a', state: 0 });
    const b = card({ id: 'b', state: 0 });
    useReviewStore.getState().setBuiltQueue({ intraday: [], main: [a, b] });
    useReviewStore.getState().next(answered({ ...a, state: 1, reps: 1, due: now + 60_000, lastReview: now }, { state: 0, reps: 0 }));
    expect(useReviewStore.getState().currentCard()?.id).toBe('b');

    useReviewStore.getState().prev();
    const s = useReviewStore.getState();
    expect(s.currentCard()?.id).toBe('a');
    expect(s.currentCard()?.state).toBe(0);
    expect(s.remaining()).toBe(2);
  });
});
