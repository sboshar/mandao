/**
 * The port must answer exactly as Anki does.
 *
 * The fixture was recorded from Anki's own backend by
 * scripts/anki-parity/anki_states.py (fuzz off, TZ fixed), and records "now"
 * and Anki's next rollover, so the test can replay the same moment.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fixture from './__fixtures__/anki-states.json';
import { nextStates, minimumReviewFuzzInterval, type SchedCard, type Rating } from './states';
import { dayTiming } from './timing';

const RATINGS: [Rating, 'again' | 'hard' | 'good' | 'easy'][] = [
  [1, 'again'],
  [2, 'hard'],
  [3, 'good'],
  [4, 'easy'],
];

type Expected = {
  kind: 'learning' | 'review' | 'relearning';
  s: number;
  d: number;
  secs?: number;
  days?: number;
  remaining_steps?: number;
  review_days?: number;
  lapses?: number;
};

const nowMs = fixture.now * 1000;

beforeAll(() => {
  // Anki's "today" is in local time; replay the zone the fixture was made in.
  process.env.TZ = fixture.tz;
});

const relErr = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));

describe(`parity with Anki ${fixture.anki_version}`, () => {
  it('derives the same day rollover', () => {
    expect(dayTiming(nowMs).nextDayAt).toBe(fixture.next_day_at * 1000);
  });

  for (const group of fixture.cases) {
    const cfg = group.config;
    describe(`settings: ${cfg.name}`, () => {
      for (const c of group.cases) {
        const k = c.card;
        const label = `state=${k.state} s=${k.s} d=${k.d} ago=${k.ago}s ivl=${k.ivl} remaining=${k.remaining}`;
        it(label, () => {
          const card: SchedCard = {
            state: k.state as SchedCard['state'],
            stability: k.s,
            difficulty: k.d,
            lastReview: k.ago === null ? null : nowMs - k.ago * 1000,
            scheduledDays: k.ivl,
            remainingSteps: k.remaining,
            reps: k.reps,
            lapses: k.lapses,
          };
          const got = nextStates(
            card,
            nowMs,
            {
              desiredRetention: cfg.retention,
              maximumInterval: cfg.max_ivl,
              learnSteps: cfg.learn,
              relearnSteps: cfg.relearn,
              legacyFuzzFloor: true,
            },
            null,
          );
          for (const [rating, name] of RATINGS) {
            const want = (c.out as Record<string, Expected>)[name];
            const r = got[rating];
            const at = `${label} [${name}]`;
            const kind = r.state === 2 ? 'review' : r.state === 1 ? 'learning' : 'relearning';
            expect(kind, at).toBe(want.kind);
            // Anki computes in f32, so allow a relative error of 1e-5.
            expect(relErr(r.stability, want.s), `${at} stability ${r.stability} vs ${want.s}`).toBeLessThan(1e-5);
            expect(relErr(r.difficulty, want.d), `${at} difficulty ${r.difficulty} vs ${want.d}`).toBeLessThan(1e-5);
            if (want.kind === 'review') {
              expect(r.scheduledDays, `${at} interval`).toBe(want.days);
              expect(r.lapses, `${at} lapses`).toBe(want.lapses);
            } else {
              const secs = Math.round((r.due - nowMs) / 1000);
              if (r.intraday) expect(secs, `${at} step`).toBe(want.secs);
              else expect(want.secs, `${at} step crosses rollover`).toBeGreaterThanOrEqual(fixture.next_day_at - fixture.now);
              expect(r.remainingSteps, `${at} remaining steps`).toBe(want.remaining_steps);
              if (want.kind === 'relearning') {
                expect(r.scheduledDays, `${at} post-lapse interval`).toBe(want.review_days);
                expect(r.lapses, `${at} lapses`).toBe(want.lapses);
              }
            }
          }
        });
      }
    });
  }
});

// Anki main's fuzz.rs test vectors for the newer floor rule.
describe('minimumReviewFuzzInterval', () => {
  it('keeps the previous interval only while it is within the fuzz range', () => {
    expect(minimumReviewFuzzInterval(2.7269483, 4, 36500)).toBe(4);
    expect(minimumReviewFuzzInterval(2.7269483, 5, 36500)).toBe(0);
    expect(minimumReviewFuzzInterval(4.591988, 4, 36500)).toBe(5);
  });
});
