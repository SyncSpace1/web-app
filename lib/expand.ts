// Turns stored items (+ per-occurrence exceptions) into concrete time ranges.
import type { Item, ItemException } from "./types";
import { DAY, addDays, startOfDay } from "./dates";
import { expandStarts, occurrenceKeyFor } from "./recurrence";

export interface Instance {
  item: Item;
  start: Date;
  end: Date;
  occurrenceKey?: string;
  originalStart?: Date;
  exception?: ItemException;
  series: Item;
}

export function itemDurationMs(item: Item): number {
  if (item.start && item.end) return Math.max(item.end.getTime() - item.start.getTime(), 0);
  if (item.allDay) return DAY;
  return (item.durationMin ?? 30) * 60_000;
}

/**
 * Expands items into instances intersecting [rangeStart, rangeEnd).
 * Items are de-duplicated by id, which fixes the double-count of a recurring
 * event whose first occurrence falls in range (SPEC §4.2b).
 */
export function expandItems(
  items: Item[],
  exceptions: Map<string, Map<string, ItemException>>,
  rangeStart: Date,
  rangeEnd: Date,
): Instance[] {
  const seen = new Set<string>();
  const out: Instance[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (!item.start) continue;
    const dur = itemDurationMs(item);
    if (!item.rrule) {
      const end = item.end ?? new Date(item.start.getTime() + dur);
      if (item.start < rangeEnd && end > rangeStart) out.push({ item, series: item, start: item.start, end });
      continue;
    }
    const ex = exceptions.get(item.id);
    const exdates = new Set(item.exdates.map((d) => d.getTime()));
    // Look a little wider so moved exceptions that land in range are kept.
    const starts = expandStarts(item.rrule, item.start, dur, addDays(rangeStart, -7), addDays(rangeEnd, 7));
    for (const s of starts) {
      if (exdates.has(s.getTime())) continue;
      const key = occurrenceKeyFor(s);
      const e = ex?.get(key);
      const start = e?.start ?? s;
      const end = e?.end ?? new Date(start.getTime() + dur);
      if (start < rangeEnd && end > rangeStart) {
        out.push({
          item: e ? applyException(item, e) : item,
          series: item,
          originalStart: s,
          start,
          end,
          occurrenceKey: key,
          exception: e,
        });
      }
    }
  }
  return out;
}

function applyException(item: Item, e: ItemException): Item {
  return {
    ...item,
    title: e.title ?? item.title,
    description: e.description ?? item.description,
    location: e.location ?? item.location,
    completed: e.completed ?? item.completed,
    completedBy: e.completed === undefined ? item.completedBy : e.completedBy,
    keptOpen: e.completed === false,
    priority: e.priority ?? item.priority,
    subtasks: e.subtasks ?? item.subtasks,
    ownSubtasks: !!e.subtasks,
  };
}

/** Splits an all-day / multi-day range into the local days it covers. */
export function daysCovered(start: Date, end: Date): Date[] {
  const out: Date[] = [];
  let d = startOfDay(start);
  while (d < end) {
    out.push(d);
    d = addDays(d, 1);
    if (out.length > 400) break;
  }
  return out;
}
