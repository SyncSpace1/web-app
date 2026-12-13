// Lane layout for overlapping timed events within one day column. Lanes are drawn as a
// cascade (later lanes indented and on top), not side by side: see EventBlock in TimeGrid.
import type { Occurrence } from "@/lib/types";

export interface Placed {
  occ: Occurrence;
  top: number; // minutes from day start
  height: number; // minutes
  col: number;
  cols: number;
  /** Stacking order within the overlap group: shorter events above longer ones (0 = bottom). */
  layer: number;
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
    // Longest at the bottom, shortest on top, so a small event is never buried under a big one
    // (the big one still shows around it). Ties: later lane on top, as before.
    const byLayer = [...cluster].sort((a, b) => b.e - b.s - (a.e - a.s) || a.col - b.col);
    for (const c of cluster) out.push({ occ: c.occ, top: c.s, height: c.e - c.s, col: c.col, cols, layer: byLayer.indexOf(c) });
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
