// An item's checkbox, and when it counts as done. Stored as `kind` and `noCheckbox`:
//   kind "task"                        "self": open until someone ticks it (items with no time are always this)
//   kind "event"                       "auto": ticks itself off when its end passes
//   kind "event" + noCheckbox: true    "none": no checkbox, never done
// The phone app (lib/calendar/completion.dart) follows the same rules.
import { addDays, startOfDay } from "./dates";
import { expandItems, type Instance } from "./expand";
import type { Checkbox, Item, ItemException, ItemKind, Occurrence } from "./types";

type Stored = Pick<Item, "kind" | "noCheckbox">;

export const CHECKBOXES: Checkbox[] = ["none", "self", "auto"];
export const CHECKBOX_LABELS: Record<Checkbox, string> = { none: "No checkbox", self: "Tick myself", auto: "Ticks itself" };
export const CHECKBOX_HINTS: Record<Checkbox, string> = {
  none: "A plain block, like a meeting or a commute.",
  self: "Stays open until you tick it, and shows as overdue after it ends.",
  auto: "Ticks itself off when it ends.",
};

export const checkboxOf = (item: Stored): Checkbox => (item.kind === "task" ? "self" : item.noCheckbox ? "none" : "auto");
export const checkboxFields = (c: Checkbox): { kind: ItemKind; noCheckbox: boolean } => ({ kind: c === "self" ? "task" : "event", noCheckbox: c === "none" });
export const asCheckbox = (v: unknown): Checkbox | undefined => (CHECKBOXES.includes(v as Checkbox) ? (v as Checkbox) : undefined);
/** An event type's stored choice. `autoComplete: false` is how it was first saved. */
export const typeCheckbox = (d: { checkbox?: unknown; autoComplete?: unknown }): Checkbox | undefined => asCheckbox(d.checkbox) ?? (d.autoComplete === false ? "self" : undefined);

export const autoCompletes = (item: Stored): boolean => checkboxOf(item) === "auto";
export const waitsForTick = (item: Stored): boolean => checkboxOf(item) === "self";

/** Ticked, or an auto-complete item whose end has passed. */
export function isDone(o: { item: Pick<Item, "kind" | "noCheckbox" | "completed" | "keptOpen" | "start">; end: Date }, now = new Date()): boolean {
  if (checkboxOf(o.item) === "none") return false;
  if (o.item.completed) return true;
  return autoCompletes(o.item) && !o.item.keptOpen && !!o.item.start && o.end <= now;
}

/** My own items and my assistant's can be ticked: a tick on a group or shared event would count for everyone in it. */
export const canTick = (o: Pick<Occurrence, "owner" | "readOnly" | "item">): boolean => (o.owner === "me" || o.owner === "agent") && !o.readOnly && checkboxOf(o.item) !== "none";

/** How long an item takes: its time on the calendar, else its estimate. */
export const lengthMin = (t: Item): number => (t.start && t.end && !t.allDay ? Math.max(5, Math.round((t.end.getTime() - t.start.getTime()) / 60_000)) : (t.durationMin ?? 30));

/** How far back missed days of a repeating item are listed, and how far ahead its next one is looked for. */
const BACK_DAYS = 14;
const AHEAD_DAYS = 60;

export interface Buckets {
  /** No time yet. */
  unscheduled: Item[];
  /** Past its end (or, without a time, its due day) and not ticked; longest overdue first. */
  overdue: Instance[];
  /** Still to come; a repeating item is listed once, as its next open day. */
  scheduled: Instance[];
  /** Ticked, newest first. */
  done: Instance[];
}

export const doneAt = (i: Instance): Date => (i.occurrenceKey ? i.end : (i.item.completedAt ?? i.item.updatedAt ?? i.end));

/** Sorts the items that wait for a tick ("self") into the lists of the Tasks panel. */
export function bucketTasks(tasks: Item[], exceptions: Map<string, Map<string, ItemException>>, now = new Date()): Buckets {
  const today = startOfDay(now);
  const out: Buckets = { unscheduled: [], overdue: [], scheduled: [], done: [] };
  const single = (item: Item): Instance => {
    const at = item.start ?? item.dueDate ?? now;
    return { item, series: item, start: at, end: item.end ?? at };
  };
  for (const t of tasks) {
    if (t.start && t.rrule) {
      let next = false;
      for (const i of expandItems([t], exceptions, addDays(today, -BACK_DAYS), addDays(today, AHEAD_DAYS)).sort((a, b) => a.start.getTime() - b.start.getTime())) {
        if (i.item.completed) out.done.push(i);
        else if (i.end <= now) out.overdue.push(i);
        else if (!next) {
          next = true;
          out.scheduled.push(i);
        }
      }
    } else if (t.completed) out.done.push(single(t));
    else if (t.start) ((t.end ?? t.start) <= now ? out.overdue : out.scheduled).push(single(t));
    else if (t.dueDate && t.dueDate < today) out.overdue.push(single(t));
    else out.unscheduled.push(t);
  }
  const byStart = (a: Instance, b: Instance) => a.start.getTime() - b.start.getTime();
  out.overdue.sort(byStart);
  out.scheduled.sort(byStart);
  out.done.sort((a, b) => doneAt(b).getTime() - doneAt(a).getTime());
  out.unscheduled.sort(
    (a, b) =>
      (b.priority ?? 0) - (a.priority ?? 0) ||
      (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );
  return out;
}
