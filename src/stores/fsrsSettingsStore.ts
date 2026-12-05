import { create } from 'zustand';
import type { FSRSSettings } from '../db/schema';
import type { SchedConfig } from '../lib/anki/states';
import { ANKI_QUEUE_DEFAULTS, DEFAULT_LEARN_AHEAD_SECS, type QueueOptions } from '../lib/anki/queue';
import { DEFAULT_ROLLOVER_HOUR } from '../lib/anki/timing';

export type { FSRSSettings };

const STORAGE_KEY = 'mandao_fsrs_settings';

/**
 * Anki's defaults. There is no fuzz or short-term switch: Anki always fuzzes
 * review intervals, and decides sub-day scheduling from the learning steps
 * and FSRS parameters, so those old toggles are gone.
 */
export const DEFAULTS: FSRSSettings = {
  requestRetention: 0.9,
  maximumInterval: 36500,
  learningSteps: ['1m', '10m'],
  relearningSteps: ['10m'],
  newCardsIgnoreReviewLimit: false,
  newGatherOrder: ANKI_QUEUE_DEFAULTS.newGatherOrder,
  newSortOrder: ANKI_QUEUE_DEFAULTS.newSortOrder,
  reviewOrder: ANKI_QUEUE_DEFAULTS.reviewOrder,
  newMix: ANKI_QUEUE_DEFAULTS.newMix,
  interdayLearningMix: ANKI_QUEUE_DEFAULTS.interdayLearningMix,
  learnAheadMinutes: DEFAULT_LEARN_AHEAD_SECS / 60,
  nextDayStartsAt: DEFAULT_ROLLOVER_HOUR,
};

const SETTING_KEYS = Object.keys(DEFAULTS) as (keyof FSRSSettings)[];

function load(): FSRSSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

function save(s: FSRSSettings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

interface FSRSSettingsState extends FSRSSettings {
  update: (patch: Partial<FSRSSettings>) => void;
  reset: () => void;
}

export const useFSRSSettingsStore = create<FSRSSettingsState>((set, get) => ({
  ...load(),
  update: (patch) => {
    const next = { ...get(), ...patch };
    save(next);
    set(patch);
  },
  reset: () => {
    save(DEFAULTS);
    set({ ...DEFAULTS });
  },
}));

/** Pull only the FSRSSettings shape out of the store (drop action methods). */
export function getFSRSSettings(): FSRSSettings {
  const state = useFSRSSettingsStore.getState();
  const out = {} as FSRSSettings;
  for (const k of SETTING_KEYS) (out[k] as FSRSSettings[typeof k]) = state[k];
  return out;
}

/**
 * Hydrate the store from a remote deck row's `fsrs_settings` blob (after
 * a sync pull). Skips no-op assignments to avoid the subscribe-→push-→
 * pull loop. Unknown keys are ignored; missing keys fall back to defaults.
 */
let hydrating = false;
export function isHydratingFSRSSettings(): boolean {
  return hydrating;
}
export function hydrateFSRSSettingsFromBlob(blob: Record<string, unknown> | undefined): void {
  if (!blob || Object.keys(blob).length === 0) return;
  const merged: FSRSSettings = { ...DEFAULTS };
  const partial = blob as Partial<FSRSSettings>;
  for (const k of SETTING_KEYS) {
    if (k in partial) (merged[k] as FSRSSettings[typeof k]) = partial[k] as FSRSSettings[typeof k];
  }
  const cur = getFSRSSettings();
  let changed = false;
  for (const k of SETTING_KEYS) {
    if (JSON.stringify(cur[k]) !== JSON.stringify(merged[k])) { changed = true; break; }
  }
  if (!changed) return;
  hydrating = true;
  try {
    save(merged);
    useFSRSSettingsStore.setState(merged);
  } finally {
    hydrating = false;
  }
}

const UNIT_MINUTES: Record<string, number> = { s: 1 / 60, m: 1, h: 60, d: 1440 };

/** "1m", "10m", "1h", "1d" → minutes, as Anki stores steps. Invalid entries are dropped. */
export function stepsToMinutes(steps: readonly string[]): number[] {
  const out: number[] = [];
  for (const step of steps) {
    const m = /^\s*(\d+(?:\.\d+)?)\s*([smhd])\s*$/.exec(step);
    if (m) out.push(Number(m[1]) * UNIT_MINUTES[m[2]]);
  }
  return out;
}

/** Settings → the Anki scheduler's config. */
export function toSchedConfig(s: FSRSSettings): SchedConfig {
  return {
    desiredRetention: s.requestRetention,
    maximumInterval: s.maximumInterval,
    learnSteps: stepsToMinutes(s.learningSteps),
    relearnSteps: stepsToMinutes(s.relearningSteps),
    rolloverHour: s.nextDayStartsAt,
  };
}

/** Settings → the Anki queue builder's options. */
export function toQueueOptions(s: FSRSSettings): QueueOptions {
  return {
    reviewOrder: s.reviewOrder,
    newGatherOrder: s.newGatherOrder,
    newSortOrder: s.newSortOrder,
    newMix: s.newMix,
    interdayLearningMix: s.interdayLearningMix,
    rolloverHour: s.nextDayStartsAt,
    desiredRetention: s.requestRetention,
  };
}
