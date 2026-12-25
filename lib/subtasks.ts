// Subtasks: a light checklist inside an event. The phone app (lib/calendar/subtasks.dart) follows the
// same rules. Stored on the event's doc:
//   subtasks      [{ id, title, startMin?, endMin?, note? }], times as minutes after the event's own
//                 start, so they move along with it. An occurrence with its own list has it in `overrides`.
//   subtaskTicks  { [day]: [ids] }: what is ticked. The key is "once", or for a repeating event the
//                 occurrence's original start (UTC ISO), so a tick counts for that day only.
import type { Item, Occurrence, Subtask } from "./types";

export const ONCE = "once";
/** A subtask with a start and no end is drawn this long. */
const DEFAULT_MIN = 30;

type Ticks = Record<string, string[]>;
type Occ = Pick<Occurrence, "item" | "series" | "start" | "originalStart">;

export const newSubtaskId = () => Math.random().toString(36).slice(2, 10);

/** Undefined when the field isn't there: that differs from an empty list, which clears a day's subtasks. */
export function subtasksFromDoc(v: unknown): Subtask[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Subtask[] = [];
  for (const [i, d] of (v as Record<string, unknown>[]).entries()) {
    if (!d || typeof d !== "object" || typeof d.title !== "string") continue;
    const s: Subtask = { id: typeof d.id === "string" && d.id ? d.id : `s${i}`, title: d.title };
    if (typeof d.startMin === "number") {
      s.startMin = d.startMin;
      s.endMin = typeof d.endMin === "number" && d.endMin > d.startMin ? d.endMin : d.startMin + DEFAULT_MIN;
    }
    if (typeof d.note === "string" && d.note) s.note = d.note;
    out.push(s);
  }
  return out;
}

export const subtasksToDoc = (list: Subtask[]) =>
  list.map((s) => ({
    id: s.id,
    title: s.title,
    ...(s.startMin === undefined ? {} : { startMin: s.startMin, endMin: s.endMin ?? s.startMin + DEFAULT_MIN }),
    ...(s.note ? { note: s.note } : {}),
  }));

export function ticksFromDoc(v: unknown): Ticks | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string[]] => Array.isArray(e[1])));
}

/** By time, then the ones without a time, each in the order they were added. */
export const sortSubtasks = (list: Subtask[]): Subtask[] => [...list].sort((a, b) => (a.startMin ?? Infinity) - (b.startMin ?? Infinity) || 0);

/** What gets saved: no nameless rows, trimmed, in order. */
export const cleanSubtasks = (list: Subtask[]): Subtask[] =>
  sortSubtasks(list.map((s) => ({ ...s, title: s.title.trim(), note: s.note?.trim() || undefined })).filter((s) => s.title));

export const sameSubtasks = (a: Subtask[] | undefined, b: Subtask[] | undefined): boolean => JSON.stringify(subtasksToDoc(a ?? [])) === JSON.stringify(subtasksToDoc(b ?? []));

export const tickKey = (o: Pick<Occ, "series" | "originalStart">): string => (o.series.rrule && o.originalStart ? o.originalStart.toISOString() : ONCE);

export const isTicked = (o: Occ, id: string): boolean => !!o.series.subtaskTicks?.[tickKey(o)]?.includes(id);

export function progressOf(o: Occ): { done: number; total: number } {
  const list = o.item.subtasks ?? [];
  return { done: list.filter((s) => isTicked(o, s.id)).length, total: list.length };
}

/** Mine and the ones I share with a friend or group; there a tick counts for everyone, as on a shared list. */
export const canTickSubtasks = (o: Pick<Occurrence, "owner" | "readOnly">): boolean => !o.readOnly && o.owner !== "friend" && o.owner !== "agent";

/** `o` as it is once `id` is ticked or unticked. */
export function withTick(o: Occurrence, id: string, done: boolean): Occurrence {
  const key = tickKey(o);
  const now = (o.series.subtaskTicks?.[key] ?? []).filter((x) => x !== id);
  const subtaskTicks = { ...o.series.subtaskTicks, [key]: done ? [...now, id] : now };
  return { ...o, item: { ...o.item, subtaskTicks }, series: { ...o.series, subtaskTicks } };
}

/** `min` minutes later on the clock, so a change to summer time in between can't shift it. */
export const clockAfter = (d: Date, min: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes() + min);

/** Minutes from `a` to `b` on the clock. */
export function clockMinutes(a: Date, b: Date): number {
  const utc = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
  return Math.round((utc(b) - utc(a)) / 60_000);
}

/** When a subtask happens in this occurrence; null without a time (its own or the event's). */
export function subtaskTimes(o: Pick<Occ, "item" | "start">, s: Subtask): { start: Date; end: Date } | null {
  if (s.startMin === undefined || !o.item.start) return null;
  return { start: clockAfter(o.start, s.startMin), end: clockAfter(o.start, s.endMin ?? s.startMin + DEFAULT_MIN) };
}

/** Keeps the times of day when the event's start moves under the subtasks by `min` minutes (all day on or off). */
export const rebaseSubtasks = (list: Subtask[], min: number): Subtask[] =>
  min ? list.map((s) => (s.startMin === undefined ? s : { ...s, startMin: s.startMin - min, endMin: (s.endMin ?? s.startMin + DEFAULT_MIN) - min })) : list;

/** The ticks of a series whose start moves from `from` to `to`; with `since`, only the days from then on. */
export function moveTicks(ticks: Ticks | undefined, from: Date, to: Date, since?: Date): Ticks | undefined {
  if (!ticks) return undefined;
  const by = clockMinutes(from, to);
  const out: Ticks = {};
  for (const [key, ids] of Object.entries(ticks)) {
    const at = new Date(key);
    if (isNaN(at.getTime())) {
      if (!since) out[key] = ids;
    } else if (!since || at >= since) out[(by ? clockAfter(at, by) : at).toISOString()] = ids;
  }
  return out;
}

/** A note of one line goes in brackets; a longer one keeps its lines (it can hold lists), under the subtask. */
const noteText = (note = "") => (!note ? "" : note.includes("\n") ? `\n${note.replace(/^(?=.)/gm, "  ")}` : ` (${note})`);

/** As a Markdown list, for the assistant's brief: its items have no subtasks. */
export function subtasksAsText(item: Pick<Item, "start">, list: Subtask[], start: Date, fmt: (d: Date) => string): string {
  if (!list.length) return "";
  const line = (s: Subtask) => {
    const t = subtaskTimes({ item: item as Item, start }, s);
    return `- ${t ? `${fmt(t.start)} – ${fmt(t.end)}: ` : ""}${s.title}${noteText(s.note)}`;
  };
  return ["Subtasks:", ...list.map(line)].join("\n");
}

/**
 * Times for a subtask dragged with Shift, on the quarter hours of the clock. `lo` to `hi` is the part of the
 * event it has to stay in; all in minutes after the event's start, which is `startOfDayMin` into its day.
 */
export function dragTimes(startOfDayMin: number, lo: number, hi: number) {
  const step = hi - lo < 60 ? 5 : 15;
  const snap = (m: number) => Math.max(lo, Math.min(hi, Math.round((startOfDayMin + m) / step) * step - startOfDayMin));
  return {
    /** A new one, drawn from `a` to `b`. */
    draw(a: number, b: number) {
      const at = snap(a);
      const to = snap(b);
      if (at !== to) return { startMin: Math.min(at, to), endMin: Math.max(at, to) };
      const startMin = Math.max(lo, Math.min(b < a ? at - step : at, hi - step));
      return { startMin, endMin: Math.min(hi, startMin + step) };
    },
    /** One of `length` minutes, moved to `start`. One that is longer than the event starts with it. */
    move(start: number, length: number) {
      const startMin = Math.max(lo, Math.min(snap(start), hi - length));
      return { startMin, endMin: startMin + length };
    },
  };
}

export interface PlacedSubtask {
  subtask: Subtask;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/** Room for the event's own name above the subtasks, and for a subtask without a time. */
const HEAD = 22;
const ROW = 18;
/** Shorter than this, a name can't be read. */
export const SUBTASK_MIN_PX = 15;

/**
 * Where the subtasks go inside an event's block of `height` px, whose top is `fromMin` minutes after the
 * event's start. Those with a time sit at it, side by side when they overlap; the others fill the gaps.
 */
export function placeSubtasks(list: Subtask[], fromMin: number, height: number, pxPerMin: number) {
  const timed: PlacedSubtask[] = [];
  let group: PlacedSubtask[] = [];
  let groupEnd = -Infinity;
  const close = () => {
    const lanes = Math.max(1, ...group.map((g) => g.lane + 1));
    group.forEach((g) => (g.lanes = lanes));
    group = [];
  };
  let cramped = false;
  for (const s of sortSubtasks(list)) {
    if (s.startMin === undefined) continue;
    const a = (s.startMin - fromMin) * pxPerMin;
    const b = ((s.endMin ?? s.startMin + DEFAULT_MIN) - fromMin) * pxPerMin;
    // On another day of a longer event, or outside the event's time.
    if (b <= 0 || a >= height) continue;
    const top = Math.min(Math.max(a, 0), Math.max(0, height - SUBTASK_MIN_PX));
    const h = Math.max(Math.min(b, height) - top, SUBTASK_MIN_PX);
    if (top >= groupEnd) close();
    const taken = new Set(group.filter((g) => g.top + g.height > top).map((g) => g.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    const placed = { subtask: s, top, height: h, lane, lanes: 1 };
    group.push(placed);
    timed.push(placed);
    groupEnd = Math.max(top + h, group.length > 1 ? groupEnd : -Infinity);
  }
  close();
  if (timed.some((t) => t.lanes > 2)) cramped = true;

  const showTitle = !timed.some((t) => t.top < HEAD - 2);
  const rows: number[] = [];
  let y = showTitle ? HEAD : 2;
  for (const t of [...timed, { top: height, height: 0 }]) {
    for (; y + ROW <= t.top; y += ROW) rows.push(y);
    y = Math.max(y, t.top + t.height + 1);
  }
  const loose = list.filter((s) => s.startMin === undefined);
  const fits = loose.length <= rows.length;
  if (!fits) cramped = true;
  const shown = fits ? loose : loose.slice(0, Math.max(0, rows.length - 1));
  return {
    timed,
    untimed: shown.map((subtask, i) => ({ subtask, top: rows[i] })),
    /** "+2 more", in the last free row. */
    more: !fits && rows.length ? { count: loose.length - shown.length, top: rows[rows.length - 1] } : null,
    showTitle,
    /** Not everything can be read in the block. */
    cramped,
  };
}
