// Side-by-side layout for overlapping timed events within one day column.
import type { Occurrence } from "@/lib/types";

export interface Placed {
  occ: Occurrence;
  top: number; // minutes from day start
  height: number; // minutes
  col: number;
  cols: number;
}

export function layoutDay(occs: Occurrence[], dayStart: Date): Placed[] {
  const dayMs = dayStart.getTime();
  const items = occs
    .map((occ) => {
      const s = Math.max(0, (occ.start.getTime() - dayMs) / 60_000);
      const e = Math.min(1440, (occ.end.getTime() - dayMs) / 60_000);
      return { occ, s, e: Math.max(e, s + 20) };
    })
    .sort((a, b) => a.s - b.s || b.e - a.e);

  const out: Placed[] = [];
  let cluster: { occ: Occurrence; s: number; e: number; col: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    for (const c of cluster) out.push({ occ: c.occ, top: c.s, height: c.e - c.s, col: c.col, cols });
    cluster = [];
  };
  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    const used = new Set(cluster.filter((c) => c.e > it.s).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col++;
    cluster.push({ ...it, col });
    clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (cluster.length) flush();
  return out;
}

/** Timed = shown in the hour grid; others go in the all-day row. */
export function isAllDayLike(o: Occurrence): boolean {
  return o.item.allDay;
}
