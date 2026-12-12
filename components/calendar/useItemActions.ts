"use client";
import { useCallback } from "react";
import {
  createItem,
  deleteItem,
  deleteOccurrence,
  endSeriesBefore,
  splitSeries,
  updateItem,
  updateOccurrence,
  type EditScope,
  type Scope,
  scopeKey,
} from "@/lib/firestore/items";
import { useMe } from "@/components/providers/AuthProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { addDays, startOfDay } from "@/lib/dates";
import { sameRule } from "@/lib/recurrence";
import type { Item, Occurrence } from "@/lib/types";

export function scopeOf(occ: Pick<Occurrence, "owner" | "ownerId">, me: string): Scope {
  if (occ.owner === "shared") return { type: "shared", uid: me };
  return occ.owner === "group" ? { type: "group", gid: occ.ownerId } : { type: "user", uid: occ.ownerId };
}

/** What this occurrence shows now; a single-occurrence change is saved on top of it. */
const current = (occ: Occurrence) => ({
  key: occ.occurrenceKey ?? "",
  start: occ.start,
  end: occ.end,
  title: occ.item.title,
  description: occ.item.description,
  location: occ.item.location,
  completed: occ.item.completed || undefined,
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
      const scope = scopeOf(occ, user.uid);
      const series = occ.series;
      if (!occ.occurrenceKey || !series.rrule) {
        const prev = { start: series.start, end: series.end, allDay: series.allDay };
        const ok = await guard(() => updateItem(scope, series, { start, end, allDay }));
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
          await guard(() => splitSeries(scope, series, occ.originalStart!, { start: ns, end: new Date(ns.getTime() + dur), allDay }));
        } else {
          const ns = new Date(series.start!.getTime() + delta);
          await guard(() => updateItem(scope, series, { start: ns, end: new Date(ns.getTime() + dur), allDay }));
        }
      }
    },
    [askScope, guard, toast, user.uid],
  );

  const scheduleTask = useCallback(
    async (task: Item, start: Date, allDay: boolean) => {
      const end = allDay ? addDays(startOfDay(start), 1) : new Date(start.getTime() + (task.durationMin ?? 30) * 60_000);
      const s = allDay ? startOfDay(start) : start;
      const ok = await guard(() => updateItem({ type: "user", uid: user.uid }, task, { start: s, end, allDay }));
      if (ok)
        toast("Scheduled", {
          body: task.title,
          action: { label: "Undo", run: () => guard(() => updateItem({ type: "user", uid: user.uid }, { ...task, start: s, end }, { start: null, end: null, allDay: false })) },
        });
    },
    [guard, toast, user.uid],
  );

  const unschedule = useCallback(
    async (occ: Occurrence) => {
      // Any event of mine can go to the to-do list (it becomes a to-do), the same as on the phone.
      if (occ.owner !== "me" || occ.readOnly) {
        toast("Only your own events and tasks can go to the task list.");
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
        toast("Back on your task list", {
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
        const scope = scopeOf(occ, user.uid);
        if (occ.occurrenceKey && occ.series.rrule) {
          return guard(() => updateOccurrence(scope, occ.series, occ.occurrenceKey!, occ.originalStart!, { completed }, current(occ)));
        }
        return guard(() => updateItem(scope, occ.series, { completed, completedAt: completed ? new Date() : null }));
      }
      const task = occOrTask;
      const ok = await guard(() => updateItem({ type: "user", uid: user.uid }, task, { completed, completedAt: completed ? new Date() : null }));
      if (ok && completed)
        toast("Nice! Task done 🎉", {
          body: task.title,
          action: { label: "Undo", run: () => guard(() => updateItem({ type: "user", uid: user.uid }, { ...task, completed: true }, { completed: false, completedAt: null })) },
        });
      return ok;
    },
    [guard, toast, user.uid],
  );

  const remove = useCallback(
    async (occ: Occurrence): Promise<boolean> => {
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
      if (!(await confirm(`Delete task “${task.title}”?`, { confirmLabel: "Delete", danger: true }))) return false;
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
      if (!occ.occurrenceKey || !series.rrule) return guard(() => updateItem(scope, series, data));
      const rruleChanged = !sameRule(data.rrule, series.rrule);
      const which = rruleChanged ? (await choose<EditScope>("Change the repeat for…", [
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
          }, current(occ)),
        );
      }
      if (which === "following") return guard(() => splitSeries(scope, series, occ.originalStart!, data));
      // All: apply the time-of-day change as a delta to the series start.
      const patch = { ...data };
      if (data.start && data.end) {
        const delta = data.start.getTime() - occ.start.getTime();
        const ns = new Date(series.start!.getTime() + delta);
        patch.start = ns;
        patch.end = new Date(ns.getTime() + (data.end.getTime() - data.start.getTime()));
      }
      return guard(() => updateItem(scope, series, patch));
    },
    [askScope, choose, guard, user.uid],
  );

  /** Copies an event or task into the same calendar right away, without opening the editor. */
  const duplicate = useCallback(
    async (occ: Occurrence): Promise<boolean> => {
      if (occ.owner === "friend") return false;
      const scope = scopeOf(occ, user.uid);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, createdAt, updatedAt, exdates, overrides, completed, completedAt, source, sharedWith, participants, owner, ownerName, rrule, recurrenceEnd, ...copy } = occ.item as Item & Record<string, unknown>;
      const data: Partial<Item> = {
        ...(copy as Partial<Item>),
        start: occ.item.kind === "task" && !occ.item.start ? null : occ.start,
        end: occ.item.kind === "task" && !occ.item.start ? null : occ.end,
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

  return { moveOccurrence, scheduleTask, unschedule, toggleComplete, remove, removeTask, save, duplicate, guard };
}

const scopeKeyOf = scopeKey;
