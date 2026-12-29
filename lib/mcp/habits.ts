// The user's habits for the MCP server: read only. The documents are described in lib/firestore/habits.ts.
import "server-only";
import { normalizeColor } from "../firestore/eventTypes";
import { habitCurrentStreak, habitDayKey, type HabitCounts } from "../habits";
import { inTz, type Calendar } from "./calendar";

const DEFAULT_COLOR = "#7BD389";

export interface HabitInfo {
  id: string;
  name: string;
  color: string;
  /** Times per day that count as done. */
  target: number;
  today: number;
  doneToday: boolean;
  /** Days in a row the target was reached. Today doesn't break it until it's over. */
  streak: number;
  /** Count per day, oldest first, ending today. */
  counts: number[];
}

/** Every habit in the user's order, with a count for each of the last `days` days. */
export async function listHabits(cal: Calendar, days: number, now = new Date()): Promise<{ today: string; habits: HabitInfo[] }> {
  const today = inTz(cal.tz, () => habitDayKey(now));
  const [year, month, date] = today.split("-").map(Number);
  const [habits, thisYear, lastYear] = await Promise.all([
    cal.fs.list(`users/${cal.uid}/habits`),
    cal.fs.query(`users/${cal.uid}/habitLogs`, [{ field: "year", op: "==", value: year }]),
    cal.fs.query(`users/${cal.uid}/habitLogs`, [{ field: "year", op: "==", value: year - 1 }]),
  ]);

  const counts: HabitCounts = {};
  for (const { data } of [...thisYear, ...lastYear]) {
    if (typeof data.habitId !== "string" || !data.days || typeof data.days !== "object") continue;
    const mine = (counts[data.habitId] ??= {});
    for (const [k, n] of Object.entries(data.days as Record<string, unknown>)) {
      if (k.length === 4 && typeof n === "number" && n > 0) mine[`${data.year}-${k.slice(0, 2)}-${k.slice(2)}`] = Math.round(n);
    }
  }

  const list = habits
    .map(({ id, data }) => ({
      id,
      name: String(data.name ?? ""),
      color: typeof data.color === "string" ? normalizeColor(data.color) : DEFAULT_COLOR,
      target: Math.min(99, Math.max(1, typeof data.target === "number" ? Math.round(data.target) : 1)),
      order: typeof data.order === "number" ? data.order : 0,
    }))
    .sort((a, b) => a.order - b.order || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  return {
    today,
    habits: list.map(({ id, name, color, target }) => {
      const mine = counts[id] ?? {};
      const done = mine[today] ?? 0;
      return {
        id,
        name,
        color,
        target,
        today: done,
        doneToday: done >= target,
        streak: habitCurrentStreak(mine, target, new Date(year, month - 1, date)),
        counts: Array.from({ length: days }, (_, i) => mine[habitDayKey(new Date(year, month - 1, date - days + 1 + i))] ?? 0),
      };
    }),
  };
}
