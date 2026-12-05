/**
 * FSRS-6 memory model, ported line for line from the `fsrs` crate (v5.1.0,
 * src/model.rs and src/inference.rs) that Anki 25.09 schedules with.
 *
 * Why not ts-fsrs: checked against Anki's own backend, ts-fsrs differs in one
 * formula. For a same-day review, Anki floors the short-term stability
 * increase at 1 only for Good and Easy (`rating >= 3`); ts-fsrs also floors it
 * for Hard, so Hard on a same-day review never lowers stability there (Anki:
 * S 15 -> 7.67; ts-fsrs: stays 15). Porting the ~80 lines keeps one source of
 * truth that can be read side by side with the crate.
 *
 * Anki computes in f32; this computes in f64. Differences are below 1e-5
 * relative, which tests allow for.
 */

export const FSRS6_DEFAULT_DECAY = 0.1542;

/** fsrs-rs DEFAULT_PARAMETERS, which Anki uses when a deck has none. */
export const DEFAULT_PARAMETERS: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835,
  0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, FSRS6_DEFAULT_DECAY,
];

export const S_MIN = 0.001;
export const S_MAX = 36500;
export const D_MIN = 1;
export const D_MAX = 10;

export interface MemoryState {
  stability: number;
  difficulty: number;
}

export interface ItemState {
  memory: MemoryState;
  /** Days, unrounded. Anki rounds and fuzzes it later. */
  interval: number;
}

export interface NextStates {
  again: ItemState;
  hard: ItemState;
  good: ItemState;
  easy: ItemState;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export class FsrsModel {
  private readonly w: readonly number[];

  constructor(w: readonly number[] = DEFAULT_PARAMETERS) {
    this.w = w;
    if (w.length !== 21) throw new Error(`FSRS-6 needs 21 parameters, got ${w.length}`);
  }

  private factor(): number {
    const decay = -this.w[20];
    return Math.exp(Math.log(0.9) / decay) - 1;
  }

  powerForgettingCurve(t: number, s: number): number {
    const decay = -this.w[20];
    return Math.pow((t / s) * this.factor() + 1, decay);
  }

  nextInterval(stability: number, desiredRetention: number): number {
    const decay = -this.w[20];
    return (stability / this.factor()) * (Math.pow(desiredRetention, 1 / decay) - 1);
  }

  private initStability(rating: number): number {
    return this.w[rating - 1];
  }

  private initDifficulty(rating: number): number {
    return this.w[4] - Math.exp(this.w[5] * (rating - 1)) + 1;
  }

  private nextDifficulty(d: number, rating: number): number {
    const deltaD = -this.w[6] * (rating - 3);
    // linear damping
    return d + ((10 - d) * deltaD) / 9;
  }

  private meanReversion(newD: number): number {
    return this.w[7] * (this.initDifficulty(4) - newD) + newD;
  }

  private stabilityAfterSuccess(s: number, d: number, r: number, rating: number): number {
    const hardPenalty = rating === 2 ? this.w[15] : 1;
    const easyBonus = rating === 4 ? this.w[16] : 1;
    return (
      s *
      (Math.exp(this.w[8]) *
        (11 - d) *
        Math.pow(s, -this.w[9]) *
        (Math.exp((1 - r) * this.w[10]) - 1) *
        hardPenalty *
        easyBonus +
        1)
    );
  }

  private stabilityAfterFailure(s: number, d: number, r: number): number {
    const newS =
      this.w[11] *
      Math.pow(d, -this.w[12]) *
      (Math.pow(s + 1, this.w[13]) - 1) *
      Math.exp((1 - r) * this.w[14]);
    const newSMin = s / Math.exp(this.w[17] * this.w[18]);
    return newSMin < newS ? newSMin : newS;
  }

  /** The difference from ts-fsrs: the floor applies from Good, not from Hard. */
  private stabilityShortTerm(s: number, rating: number): number {
    const sinc = Math.exp(this.w[17] * (rating - 3 + this.w[18])) * Math.pow(s, -this.w[19]);
    return s * (rating >= 3 ? Math.max(sinc, 1) : sinc);
  }

  /** model.rs `step`: the memory state after one answer. */
  step(deltaT: number, rating: number, state: MemoryState | null): MemoryState {
    let newS: number;
    let newD: number;
    if (state) {
      if (deltaT === 0) {
        newS = this.stabilityShortTerm(state.stability, rating);
      } else {
        const r = this.powerForgettingCurve(deltaT, state.stability);
        newS =
          rating === 1
            ? this.stabilityAfterFailure(state.stability, state.difficulty, r)
            : this.stabilityAfterSuccess(state.stability, state.difficulty, r, rating);
      }
      newD = clamp(this.meanReversion(this.nextDifficulty(state.difficulty, rating)), D_MIN, D_MAX);
    } else {
      newS = this.initStability(rating);
      newD = clamp(this.initDifficulty(rating), D_MIN, D_MAX);
    }
    return { stability: clamp(newS, S_MIN, S_MAX), difficulty: newD };
  }

  /** inference.rs `next_states`. */
  nextStates(current: MemoryState | null, desiredRetention: number, daysElapsed: number): NextStates {
    const item = (rating: number): ItemState => {
      const memory = this.step(daysElapsed, rating, current);
      return { memory, interval: this.nextInterval(memory.stability, desiredRetention) };
    };
    return { again: item(1), hard: item(2), good: item(3), easy: item(4) };
  }
}
