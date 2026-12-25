// Where one person's time went, for Insights. My time and the assistant's are added up apart, each with
// a call of its own. The phone app (lib/calendar/time_stats.dart) follows the same rules.

export interface TimeBlock {
  title: string;
  start: Date;
  end: Date;
  /** "" = no type. */
  type: string;
  /** Shown as free: left out of the total and the busiest day. */
  free: boolean;
}

export interface TimeStats {
  totalHours: number;
  /** Hours by type, most first. */
  byType: [string, number][];
  /** Monday first. */
  byWeekday: number[];
  byHour: number[];
  busiest: { day: Date; hours: number } | null;
  longest: { title: string; hours: number } | null;
}

export function timeStats(blocks: TimeBlock[]): TimeStats {
  const byType = new Map<string, number>();
  const byDay = new Map<number, number>();
  const out: TimeStats = { totalHours: 0, byType: [], byWeekday: Array(7).fill(0), byHour: Array(24).fill(0), busiest: null, longest: null };
  for (const b of blocks) {
    const hours = (b.end.getTime() - b.start.getTime()) / 3600_000;
    if (hours <= 0) continue;
    if (!b.free) out.totalHours += hours;
    byType.set(b.type, (byType.get(b.type) ?? 0) + hours);
    if (hours > (out.longest?.hours ?? 0)) out.longest = { title: b.title, hours };
    // Split across days and hours so a long event is counted where it happens.
    for (let t = b.start.getTime(); t < b.end.getTime(); ) {
      const d = new Date(t);
      const nextHour = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      const slice = (Math.min(nextHour, b.end.getTime()) - t) / 3600_000;
      out.byWeekday[(d.getDay() + 6) % 7] += slice;
      out.byHour[d.getHours()] += slice;
      if (!b.free) {
        const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
        byDay.set(day, (byDay.get(day) ?? 0) + slice);
      }
      t = nextHour;
    }
  }
  out.byType = [...byType].sort((a, b) => b[1] - a[1]);
  for (const [day, hours] of byDay) if (hours > (out.busiest?.hours ?? 0)) out.busiest = { day: new Date(day), hours };
  return out;
}
