// Lane layout for overlapping timed events within one day column. Lanes are drawn as a
// cascade (later lanes indented and on top), not side by side: see EventBlock in TimeGrid.
import type { Occurrence } from "@/lib/types";

export interface Placed {
  occ: Occurrence;
  top: number; // minutes from day start
  height: number; // minutes
  col: number;
  cols: number;
  /** Stacking order within the overlap group: later starts above earlier ones (0 = bottom). */
  layer: number;
  /** Another event covers part of it. */
  behind: boolean;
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
    // In start order, the longer first on ties: each event covers only the lower part of the ones
    // before it, so every title stays visible and a small event is never buried under a big one.
    cluster.forEach((c, layer) => {
      const behind = cluster.some((d, i) => i > layer && d.s < c.e);
      out.push({ occ: c.occ, top: c.s, height: c.e - c.s, col: c.col, cols, layer, behind });
    });
    cluster = [];
  };
  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    // One step in from the deepest card still running when this one starts, so every card in a
    // chain of overlaps stacks on the one before it (5–6, 5:30–8, 6–9 step 0, 1, 2). Reusing the
    // lowest free column instead would drop 6–9 back to the edge, under 5:30–8.
    const running = cluster.filter((c) => c.e > it.s);
    const col = running.length ? Math.max(...running.map((c) => c.col)) + 1 : 0;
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
