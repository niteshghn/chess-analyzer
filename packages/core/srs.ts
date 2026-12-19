import type { MistakeDrill } from './types';

const DAY = 86_400_000;
const LADDER = [1, 4, 12]; // days after 1st, 2nd, 3rd clean solve; the 4th clean solve masters the card

export type DrillResult = 'solved' | 'hinted' | 'failed';
export type DrillStatus = 'new' | 'due' | 'learning' | 'struggling' | 'mastered';

/** SM-2 with the design's fixed early ladder. Returns the updated scheduling fields. */
export function schedule(
  d: Pick<MistakeDrill, 'easeFactor' | 'intervalDays' | 'repetitions' | 'attempts'>,
  result: DrillResult,
  now = Date.now(),
) {
  const q = result === 'solved' ? 5 : result === 'hinted' ? 3 : 1;
  const easeFactor = Math.max(1.3, d.easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  if (result !== 'solved') {
    // resurfaces tomorrow until solved cleanly
    return {
      easeFactor,
      intervalDays: 1,
      repetitions: 0,
      nextReviewAt: now + DAY,
      attempts: d.attempts + 1,
      lastResult: result,
    };
  }
  const repetitions = d.repetitions + 1;
  const intervalDays = LADDER[repetitions - 1] ?? Math.round(Math.max(12, d.intervalDays) * easeFactor);
  return {
    easeFactor,
    intervalDays,
    repetitions,
    nextReviewAt: now + intervalDays * DAY,
    attempts: d.attempts + 1,
    lastResult: result,
  };
}

export function drillStatus(
  d: Pick<MistakeDrill, 'repetitions' | 'attempts' | 'nextReviewAt' | 'lastResult'>,
  now = Date.now(),
): DrillStatus {
  if (d.repetitions > LADDER.length) return 'mastered';
  if (d.attempts === 0) return 'new';
  if (d.lastResult !== 'solved') return 'struggling';
  return d.nextReviewAt <= now ? 'due' : 'learning';
}

export const isDue = (d: Pick<MistakeDrill, 'repetitions' | 'nextReviewAt'>, now = Date.now()) =>
  d.repetitions <= LADDER.length && d.nextReviewAt <= now;
