// Date and streak maths for the habit tracker. Mirrors flutter_app/lib/habits/habit_math.dart.

export interface Habit {
  id: string;
  name: string;
  /** #RRGGBB */
  color: string;
  /** Times per day that count as done (1 = a simple check-off). */
  target: number;
  order: number;
}

/** habitId → { "yyyy-MM-dd": count } */
export type HabitCounts = Record<string, Record<string, number>>;

const p2 = (n: number) => String(n).padStart(2, "0");

/** "yyyy-MM-dd", the key used for counts in memory. */
export const habitDayKey = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
/** "MMdd", the key of a day inside one year's log document. */
export const habitLogField = (d: Date) => `${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
export const habitLogId = (habitId: string, year: number) => `${habitId}_${year}`;

const dayOnly = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Shade of a square, 0 (nothing) to 4 (target reached). */
export function habitLevel(count: number, target: number): number {
  if (count <= 0) return 0;
  const t = Math.max(1, target);
  if (count >= t) return 4;
  return Math.min(3, Math.max(1, Math.ceil((count * 4) / t)));
}

/** One click on a day: add one until the target is reached, then a further click clears it. */
export const habitNextCount = (count: number, target: number) => (count >= Math.max(1, target) ? 0 : count + 1);

const done = (counts: Record<string, number>, d: Date, target: number) => (counts[habitDayKey(d)] ?? 0) >= Math.max(1, target);

/** Days in a row the target was reached, ending today. An unfinished today doesn't break it yet. */
export function habitCurrentStreak(counts: Record<string, number>, target: number, today: Date): number {
  let d = dayOnly(today);
  if (!done(counts, d, target)) d = addDays(d, -1);
  let n = 0;
  while (done(counts, d, target)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

export function habitBestStreak(counts: Record<string, number>, target: number): number {
  const days = Object.entries(counts)
    .filter(([, v]) => v >= Math.max(1, target))
    .map(([k]) => k)
    .sort();
  let best = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const k of days) {
    const [y, m, dd] = k.split("-").map(Number);
    const d = new Date(y, m - 1, dd);
    run = prev && addDays(prev, 1).getTime() === d.getTime() ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

/** Monday of the week containing `d`. */
export function habitWeekStart(d: Date): Date {
  const day = dayOnly(d);
  return addDays(day, -((day.getDay() + 6) % 7));
}

/** First Monday of a graph of `weeks` columns whose last column is the week containing `end`. */
export const habitGraphStart = (end: Date, weeks: number) => addDays(habitWeekStart(end), -7 * (weeks - 1));
