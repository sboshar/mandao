/**
 * Anki's notion of "today" (rslib/src/scheduler/timing.rs).
 *
 * A day starts at the rollover hour in LOCAL time (Anki's default is 4am), not
 * at midnight and not in UTC. This matters: ts-fsrs counts elapsed days in UTC
 * calendar days, so for a learner in the Americas two reviews on the same
 * evening could count as a day apart (the UTC date changes at 4–7pm). Anki
 * would call them the same day.
 */

export const DEFAULT_ROLLOVER_HOUR = 4;
const DAY_MS = 86_400_000;

export interface DayTiming {
  /** Timestamp (ms) when the current Anki day began. */
  dayStart: number;
  /** Timestamp (ms) of the next rollover. Anki's `next_day_at`. */
  nextDayAt: number;
}

/** Local rollover time on the calendar date of `d`. */
function rolloverOn(d: Date, rolloverHour: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), rolloverHour, 0, 0, 0);
}

export function dayTiming(nowMs: number, rolloverHour = DEFAULT_ROLLOVER_HOUR): DayTiming {
  const now = new Date(nowMs);
  const today = rolloverOn(now, rolloverHour);
  if (today.getTime() <= nowMs) {
    const next = new Date(today);
    next.setDate(next.getDate() + 1);
    return { dayStart: today.getTime(), nextDayAt: next.getTime() };
  }
  const prev = new Date(today);
  prev.setDate(prev.getDate() - 1);
  return { dayStart: prev.getTime(), nextDayAt: today.getTime() };
}

/**
 * Start of the Anki day `days` after today. Uses calendar arithmetic rather
 * than adding 24h steps, so a daylight-saving change does not shift the
 * rollover by an hour.
 */
export function dayStartAfter(nowMs: number, days: number, rolloverHour = DEFAULT_ROLLOVER_HOUR): number {
  const start = new Date(dayTiming(nowMs, rolloverHour).dayStart);
  start.setDate(start.getDate() + days);
  return start.getTime();
}

/**
 * Days elapsed since `lastReviewMs`, as Anki feeds them to FSRS:
 * `next_day_at.elapsed_days_since(last_review_time)`, i.e. whole days from the
 * last review to the next rollover, floored.
 */
export function daysElapsedSince(lastReviewMs: number | null | undefined, nowMs: number, rolloverHour = DEFAULT_ROLLOVER_HOUR): number {
  if (lastReviewMs == null) return 0;
  const { nextDayAt } = dayTiming(nowMs, rolloverHour);
  return Math.floor(Math.max(0, nextDayAt - lastReviewMs) / DAY_MS);
}

/** Anki day index of a timestamp relative to now: 0 = today, 1 = tomorrow, -1 = yesterday. */
export function dayOffset(ms: number, nowMs: number, rolloverHour = DEFAULT_ROLLOVER_HOUR): number {
  const today = dayTiming(nowMs, rolloverHour).dayStart;
  const then = dayTiming(ms, rolloverHour).dayStart;
  // Round: DST makes some days 23 or 25 hours long.
  return Math.round((then - today) / DAY_MS);
}
