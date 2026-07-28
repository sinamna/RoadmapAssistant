/**
 * SM-2 spaced repetition.
 *
 * Grades are the classic 0-5 scale; the review UI emits four of them:
 *   Again = 2, Hard = 3, Good = 4, Easy = 5.
 * Anything below 3 is a lapse: the card resets to a 1-day interval and comes
 * back tomorrow. Ease never drops below 1.3, which is what stops a card the
 * learner keeps failing from being scheduled into oblivion.
 */

export interface Sched {
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string | null;
  last_reviewed_at: string | null;
}

export const MIN_EASE = 1.3;

export function nextSchedule(cur: Sched, grade: number, now = new Date()): Sched {
  const q = Math.max(0, Math.min(5, Math.round(grade)));

  let { ease, interval_days, reps, lapses } = cur;

  if (q < 3) {
    reps = 0;
    lapses += 1;
    interval_days = 1;
  } else {
    reps += 1;
    if (reps === 1) interval_days = 1;
    else if (reps === 2) interval_days = 6;
    else interval_days = Math.round(interval_days * ease);
  }

  // Standard SM-2 ease adjustment, applied on every grade.
  ease = Math.max(MIN_EASE, ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  interval_days = Math.max(1, Math.min(interval_days, 365 * 2));

  const due = new Date(now);
  due.setDate(due.getDate() + interval_days);

  return {
    ease: Number(ease.toFixed(4)),
    interval_days,
    reps,
    lapses,
    due_at: due.toISOString(),
    last_reviewed_at: now.toISOString(),
  };
}

/** Consecutive days ending today (or yesterday) that have at least one review. */
export function streakFrom(days: string[], today = new Date()): number {
  if (days.length === 0) return 0;
  const set = new Set(days);
  const cursor = new Date(today);
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  // A streak stays alive until the end of the following day.
  if (!set.has(iso(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!set.has(iso(cursor))) return 0;
  }

  let n = 0;
  while (set.has(iso(cursor))) {
    n += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}
