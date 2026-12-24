"use client";
import { useCallback } from "react";
import {
  createItem,
  deleteItem,
  deleteOccurrence,
  endSeriesBefore,
  splitSeries,
  tickSubtask,
  updateItem,
  updateOccurrence,
  updateSeries,
  type EditScope,
  type Scope,
  scopeKey,
} from "@/lib/firestore/items";
import { createAgentItem, deleteAgentItem, setAgentDone, updateAgentItem } from "@/lib/firestore/agent";
import { useMe } from "@/components/providers/AuthProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { addDays, fmtDate, minutesOfDay, startOfDay } from "@/lib/dates";
import { autoCompletes, checkboxOf, isDone, lengthMin } from "@/lib/completion";
import { sameRule } from "@/lib/recurrence";
import { cleanSubtasks, ONCE, rebaseSubtasks, sameSubtasks } from "@/lib/subtasks";
import type { Item, Occurrence, Subtask } from "@/lib/types";

export function scopeOf(occ: Pick<Occurrence, "owner" | "ownerId">, me: string): Scope {
  if (occ.owner === "shared") return { type: "shared", uid: me };
  return occ.owner === "group" ? { type: "group", gid: occ.ownerId } : { type: "user", uid: occ.ownerId };
}

/** The assistant's log, kept as text when its item becomes one of mine. */
function agentLog(item: Item): string {
  const a = item.agent!;
  return [a.summary && `Summary: ${a.summary}`, ...a.notes.map((n) => `${fmtDate(n.at, { month: "short", day: "numeric" })}: ${n.text}`)].filter(Boolean).join("\n\n");
}

/** What this occurrence shows now; a single-occurrence change is saved on top of it. */
const current = (occ: Occurrence) => ({
  key: occ.occurrenceKey ?? "",
  start: occ.start,
  end: occ.end,
  title: occ.item.title,
  description: occ.item.description,
  location: occ.item.location,
  completed: occ.item.completed || (occ.item.keptOpen ? false : undefined),
  priority: occ.item.priority,
  // Only a day with a list of its own keeps one; the others follow the series.
  subtasks: occ.item.ownSubtasks ? occ.item.subtasks : undefined,
});

export function useItemActions() {
  const { user } = useMe();
  const { choose, confirm } = useDialog();
  const toast = useToast();

  const askScope = useCallback(
    (verb: string) =>
      choose<EditScope>(`${verb} recurring event`, [
        { value: "this", label: "This event" },
        { value: "following", label: "This and following events" },
        { value: "all", label: "All events" },
      ]),
    [choose],
  );

  const guard = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return true;
      } catch (e) {
        toast("Couldn't save that", { body: errorMessage(e), tone: "error" });
        return false;
      }
    },
    [toast],
  );

  /** Move/resize an occurrence to a new time range. */
  const moveOccurrence = useCallback(
    async (occ: Occurrence, start: Date, end: Date, allDay = occ.item.allDay) => {
      if (occ.readOnly) return;
      if (occ.owner === "agent") {
        const move = (s: Date, e: Date) => updateAgentItem(user.uid, occ.item, { start: s, end: e });
        if (await guard(() => move(start, end))) toast("Moved", { body: occ.item.title, action: { label: "Undo", run: () => guard(() => move(occ.start, occ.end)) } });
        return;
      }
      const scope = scopeOf(occ, user.uid);
      const series = occ.series;
      // Subtasks move along with the event, but dropping it on or off the all-day row keeps their time of day.
      const list = occ.series.subtasks;
      const kept: Partial<Item> = list?.length && allDay !== occ.item.allDay ? { subtasks: rebaseSubtasks(list, minutesOfDay(start) - minutesOfDay(occ.start)) } : {};
      if (!occ.occurrenceKey || !series.rrule) {
        const prev = { start: series.start, end: series.end, allDay: series.allDay, ...(kept.subtasks ? { subtasks: list } : {}) };
        const ok = await guard(() => updateItem(scope, series, { start, end, allDay, ...kept }));
        if (ok)
          toast("Moved", {
            body: occ.item.title,
            action: { label: "Undo", run: () => guard(() => updateItem(scope, { ...series, start, end, allDay }, prev)) },
          });
        return;
      }
      const which = await askScope("Move");
      if (!which) return;
      if (which === "this") {
        await guard(() => updateOccurrence(scope, series, occ.occurrenceKey!, occ.originalStart!, { start, end }, current(occ)));
      } else {
        // Shift the series by the same delta (applied to its own start) and keep the new duration.
        const delta = start.getTime() - occ.start.getTime();
        const dur = end.getTime() - start.getTime();
        if (which === "following") {
          const ns = new Date(occ.originalStart!.getTime() + delta);
          await guard(() => splitSeries(scope, series, occ.originalStart!, { start: ns, end: new Date(ns.getTime() + dur), allDay, ...kept }));
        } else {
          const ns = new Date(series.start!.getTime() + delta);
          await guard(() => updateSeries(scope, series, { start: ns, end: new Date(ns.getTime() + dur), allDay, ...kept }));
        }
      }
    },
    [askScope, guard, toast, user.uid],
  );

  const scheduleTask = useCallback(
    async (task: Item, start: Date, allDay: boolean) => {
      const end = allDay ? addDays(startOfDay(start), 1) : new Date(start.getTime() + lengthMin(task) * 60_000);
      const s = allDay ? startOfDay(start) : start;
      const ok = await guard(() => updateItem({ type: "user", uid: user.uid }, task, { start: s, end, allDay }));
      if (ok)
        toast("Scheduled", {
          body: task.title,
          action: { label: "Undo", run: () => guard(() => updateItem({ type: "user", uid: user.uid }, { ...task, start: s, end }, { start: task.start, end: task.end, allDay: task.allDay })) },
        });
    },
    [guard, toast, user.uid],
  );

  const unschedule = useCallback(
    async (occ: Occurrence) => {
      // Any event of mine can go to the to-do list (it becomes a to-do), the same as on the phone.
      if (occ.owner !== "me" || occ.readOnly) {
        toast("Only your own items can go to the to-do list.");
        return;
      }
      if (occ.series.rrule) {
        toast("Repeating events can't be unscheduled. Edit the repeat instead.");
        return;
      }
      const series = occ.series;
      const durationMin = Math.max(15, Math.round((occ.end.getTime() - occ.start.getTime()) / 60_000));
      const ok = await guard(() => updateItem({ type: "user", uid: user.uid }, series, { kind: "task", start: null, end: null, allDay: false, durationMin: occ.item.allDay ? series.durationMin ?? 30 : durationMin }));
      if (ok)
        toast("Back on your to-do list", {
          body: occ.item.title,
          action: { label: "Undo", run: () => guard(() => updateItem({ type: "user", uid: user.uid }, { ...series, kind: "task", start: null, end: null }, { kind: series.kind, start: series.start, end: series.end, allDay: series.allDay })) },
        });
    },
    [guard, toast, user.uid],
  );

  const toggleComplete = useCallback(
    async (occOrTask: Occurrence | Item, completed: boolean) => {
      if ("series" in occOrTask) {
        const occ = occOrTask;
        if (occ.owner === "agent") return guard(() => setAgentDone(user.uid, occ.item, completed));
        const scope = scopeOf(occ, user.uid);
        if (occ.occurrenceKey && occ.series.rrule) {
          return guard(() => updateOccurrence(scope, occ.series, occ.occurrenceKey!, occ.originalStart!, { completed }, current(occ)));
        }
        // It ticked itself off: leaving it open means it now waits for a tick.
        if (!completed && !occ.item.completed && autoCompletes(occ.item) && isDone(occ)) {
          const ok = await guard(() => updateItem(scope, occ.series, { kind: "task" }));
          if (ok)
            toast("Marked as not done", {
              body: "It stays open until you tick it now.",
              action: { label: "Undo", run: () => guard(() => updateItem(scope, { ...occ.series, kind: "task" }, { kind: "event" })) },
            });
          return ok;
        }
        return guard(() => updateItem(scope, occ.series, { completed, completedAt: completed ? new Date() : null }));
      }
      const task = occOrTask;
      const ok = await guard(() => updateItem({ type: "user", uid: user.uid }, task, { completed, completedAt: completed ? new Date() : null }));
      if (ok && completed)
        toast("Nice! Done 🎉", {
          body: task.title,
          action: { label: "Undo", run: () => guard(() => updateItem({ type: "user", uid: user.uid }, { ...task, completed: true }, { completed: false, completedAt: null })) },
        });
      return ok;
    },
    [guard, toast, user.uid],
  );

  /** Ticks one subtask of this event, on this day. */
  const toggleSubtask = useCallback((occ: Occurrence, id: string, done: boolean) => guard(() => tickSubtask(scopeOf(occ, user.uid), occ, id, done)), [guard, user.uid]);

  /**
   * Saves a changed list of subtasks from the calendar. Asks which days it is for on a repeating event;
   * `onChosen` runs once that is settled. Resolves to the scope it was saved for, or null.
   */
  const saveSubtasks = useCallback(
    async (occ: Occurrence, list: Subtask[], onChosen: () => void): Promise<EditScope | null> => {
      const scope = scopeOf(occ, user.uid);
      const series = occ.series;
      const subtasks = cleanSubtasks(list);
      const which = occ.occurrenceKey && series.rrule ? await askScope("Edit") : "all";
      onChosen();
      if (!which) return null;
      const ok = await guard(() => {
        if (!series.rrule) return updateItem(scope, series, { subtasks });
        if (which === "this") return updateOccurrence(scope, series, occ.occurrenceKey!, occ.originalStart!, { subtasks }, current(occ));
        if (which === "following") return splitSeries(scope, series, occ.originalStart!, { subtasks });
        return updateSeries(scope, series, { subtasks });
      });
      return ok ? which : null;
    },
    [askScope, guard, user.uid],
  );

  /** Moves an overdue item to a new time, or a new due day if it has no time. Keeps its length. */
  const reschedule = useCallback(
    async (occ: Occurrence, start: Date) => {
      const scope = scopeOf(occ, user.uid);
      const series = occ.series;
      const done = (undo: () => Promise<unknown>) => toast("Rescheduled", { body: occ.item.title, action: { label: "Undo", run: () => guard(undo) } });
      if (!series.start) {
        const dueDate = startOfDay(start);
        if (await guard(() => updateItem(scope, series, { dueDate }))) done(() => updateItem(scope, { ...series, dueDate }, { dueDate: series.dueDate }));
        return;
      }
      const end = occ.item.allDay ? addDays(start, Math.max(1, Math.round((occ.end.getTime() - occ.start.getTime()) / 86_400_000))) : new Date(start.getTime() + occ.end.getTime() - occ.start.getTime());
      if (occ.occurrenceKey && series.rrule) {
        const move = (s: Date, e: Date) => updateOccurrence(scope, series, occ.occurrenceKey!, occ.originalStart!, { start: s, end: e }, current(occ));
        if (await guard(() => move(start, end))) done(() => move(occ.start, occ.end));
        return;
      }
      if (await guard(() => updateItem(scope, series, { start, end }))) done(() => updateItem(scope, { ...series, start, end }, { start: series.start, end: series.end }));
    },
    [guard, toast, user.uid],
  );

  const remove = useCallback(
    async (occ: Occurrence): Promise<boolean> => {
      if (occ.readOnly) return false;
      if (occ.owner === "agent") {
        if (!(await confirm(`Delete “${occ.item.title}”?`, { body: "It goes from your assistant's calendar, with its notes and summary.", confirmLabel: "Delete", danger: true }))) return false;
        return guard(() => deleteAgentItem(user.uid, occ.item));
      }
      const scope = scopeOf(occ, user.uid);
      if (occ.occurrenceKey && occ.series.rrule) {
        const which = await askScope("Delete");
        if (!which) return false;
        if (which === "this") return guard(() => deleteOccurrence(scope, occ.series, occ.originalStart!));
        if (which === "following") return guard(() => endSeriesBefore(scope, occ.series, occ.originalStart!));
        return guard(() => deleteItem(scope, occ.series));
      }
      if (!(await confirm(`Delete “${occ.item.title}”?`, { confirmLabel: "Delete", danger: true }))) return false;
      return guard(() => deleteItem(scope, occ.series));
    },
    [askScope, confirm, guard, user.uid],
  );

  const removeTask = useCallback(
    async (task: Item) => {
      if (!(await confirm(`Delete “${task.title}”?`, { confirmLabel: "Delete", danger: true }))) return false;
      return guard(() => deleteItem({ type: "user", uid: user.uid }, task));
    },
    [confirm, guard, user.uid],
  );

  /** Saves the editor form. `occ` is null when creating. Returns true on success. */
  const save = useCallback(
    async (occ: Occurrence | null, data: Partial<Item>, target: Scope): Promise<boolean> => {
      if (!occ) {
        return guard(() => createItem(target, { ...data, createdBy: user.uid }));
      }
      if (occ.readOnly) return false;
      if (occ.owner === "agent") {
        // Taken back from the assistant: what it wrote down comes along as text.
        const description = [data.description, agentLog(occ.item)].filter(Boolean).join("\n\n") || undefined;
        return guard(async () => {
          await createItem(target, { ...data, description, createdBy: user.uid });
          await deleteAgentItem(user.uid, occ.item);
        });
      }
      const scope = scopeOf(occ, user.uid);
      const series = occ.series;
      const moved = scopeKeyOf(scope) !== scopeKeyOf(target);
      if (moved) {
        // Moving between personal and a group calendar = create in the new place, delete the old.
        return guard(async () => {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { id, createdAt, updatedAt, ...rest } = series;
          await createItem(target, { ...rest, ...data, createdBy: user.uid });
          await deleteItem(scope, series);
        });
      }
      if (!occ.occurrenceKey || !series.rrule) {
        // It starts repeating: what is ticked belongs to its first day.
        const ticked = data.rrule && data.start ? series.subtaskTicks?.[ONCE] : undefined;
        return guard(() => updateItem(scope, series, ticked ? { ...data, subtaskTicks: { [data.start!.toISOString()]: ticked } } : data));
      }
      const newSubtasks = !sameSubtasks(data.subtasks, occ.item.subtasks);
      const rruleChanged = !sameRule(data.rrule, series.rrule);
      // The repeat and the checkbox belong to the series, so they can't change for one day only.
      const which = rruleChanged || (data.kind && checkboxOf({ kind: data.kind, noCheckbox: data.noCheckbox }) !== checkboxOf(series)) ? (await choose<EditScope>(rruleChanged ? "Change the repeat for…" : "Change the checkbox for…", [
        { value: "following", label: "This and following events" },
        { value: "all", label: "All events" },
      ])) : await askScope("Edit");
      if (!which) return false;
      if (which === "this") {
        return guard(() =>
          updateOccurrence(scope, series, occ.occurrenceKey!, occ.originalStart!, {
            title: data.title,
            description: data.description ?? "",
            location: data.location ?? "",
            start: data.start ?? undefined,
            end: data.end ?? undefined,
            priority: data.priority,
            subtasks: newSubtasks ? (data.subtasks ?? []) : undefined,
          }, current(occ)),
        );
      }
      const patch = { ...data };
      // Unchanged subtasks are left alone, so days with a list of their own keep it. A split drops those
      // days' own values, so there this day's list carries on.
      if (!newSubtasks && !(which === "following" && occ.item.ownSubtasks)) delete patch.subtasks;
      if (which === "following") return guard(() => splitSeries(scope, series, occ.originalStart!, patch));
      // All: apply the time-of-day change as a delta to the series start.
      if (data.start && data.end) {
        const delta = data.start.getTime() - occ.start.getTime();
        const ns = new Date(series.start!.getTime() + delta);
        patch.start = ns;
        patch.end = new Date(ns.getTime() + (data.end.getTime() - data.start.getTime()));
      }
      return guard(() => updateSeries(scope, series, patch));
    },
    [askScope, choose, guard, user.uid],
  );

  /** Copies an event or task into the same calendar right away, without opening the editor. */
  const duplicate = useCallback(
    async (occ: Occurrence): Promise<boolean> => {
      if (occ.owner === "friend") return false;
      if (occ.owner === "agent") {
        const it = occ.item;
        const copied = await guard(() => createAgentItem(user.uid, { title: it.title, start: occ.start, end: occ.end, typeId: it.typeId ?? null, brief: it.agent?.brief ?? "" }));
        if (copied) toast("Duplicated", { body: it.title });
        return copied;
      }
      const scope = scopeOf(occ, user.uid);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, createdAt, updatedAt, exdates, overrides, completed, completedAt, keptOpen, subtaskTicks, source, sharedWith, participants, owner, ownerName, rrule, recurrenceEnd, ...copy } = occ.item as Item & Record<string, unknown>;
      const data: Partial<Item> = {
        ...(copy as Partial<Item>),
        start: occ.item.start ? occ.start : null,
        end: occ.item.start ? occ.end : null,
        rrule: occ.occurrenceKey ? null : occ.series.rrule,
        createdBy: user.uid,
      };
      if (scope.type === "shared") data.sharedWith = (occ.series.participants ?? []).filter((u) => u !== user.uid);
      const ok = await guard(() => createItem(scope, data));
      if (ok) toast("Duplicated", { body: occ.item.title });
      return ok;
    },
    [guard, toast, user.uid],
  );

  return { moveOccurrence, scheduleTask, unschedule, toggleComplete, toggleSubtask, saveSubtasks, reschedule, remove, removeTask, save, duplicate, guard };
}

const scopeKeyOf = scopeKey;
