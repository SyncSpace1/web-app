// Events and tasks: users/{uid}/events and groups/{gid}/events, in the shape the
// phone app uses (eventType + color, recurrence, overrides map, reminderMin).
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  FieldPath,
  deleteField,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type CollectionReference,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import type { Item, ItemException, Occurrence } from "../types";
import { exceptionsFromDoc, itemFromDoc, itemToDoc } from "./convert";
import { typeColor } from "./typeColors";
import { agentCol, newAgentDoc, type NewAgentItem } from "./agent";
import { addDays, monthsBetween, addMonths } from "../dates";
import { occurrenceKeyFor, parseOptions, remainderFrom, truncateBefore } from "../recurrence";
import { itemDurationMs } from "../expand";
import { moveTicks, subtasksToDoc, tickKey } from "../subtasks";
import { scheduleSharedRebuild } from "./shared";
import { getPublicUser } from "./users";

/** "shared": events between friends (sharedEvents). `uid` is me, whose busy time is rebuilt after a change. */
export type Scope = { type: "user"; uid: string } | { type: "group"; gid: string } | { type: "shared"; uid: string };

export function scopeKey(s: Scope): string {
  return s.type === "user" ? `u:${s.uid}` : s.type === "group" ? `g:${s.gid}` : "s";
}

export function itemsCol(scope: Scope): CollectionReference {
  return scope.type === "user"
    ? collection(db(), "users", scope.uid, "events")
    : scope.type === "group"
      ? collection(db(), "groups", scope.gid, "events")
      : collection(db(), "sharedEvents");
}

/** Single (non-recurring) items can't be found by start alone if they started long ago; look back this far. */
const LOOKBACK_DAYS = 14;

/**
 * Same two queries the phone app runs:
 *  - events whose start falls in the window (minus a look-back for multi-day spans)
 *  - every repeating event (the phone doesn't store an end date to filter on)
 */
function rangeQueries(scope: Scope, start: Date, end: Date) {
  const col = itemsCol(scope);
  return [
    query(col, where("start", ">=", Timestamp.fromDate(addDays(start, -LOOKBACK_DAYS))), where("start", "<", Timestamp.fromDate(end))),
    query(col, where("recurrence", "!=", null)),
  ];
}

export interface RangeData {
  items: Item[];
  exceptions: Map<string, Map<string, ItemException>>;
}

function readDoc(scope: Scope, id: string, d: DocumentData, items: Map<string, Item>, exceptions: Map<string, Map<string, ItemException>>) {
  const item = itemFromDoc(id, d);
  if (scope.type === "group") item.groupId = scope.gid;
  items.set(id, item);
  if (item.rrule) {
    const ex = exceptionsFromDoc(d, occurrenceKeyFor);
    if (ex.size) exceptions.set(id, ex);
  }
}

export function subscribeRange(
  scope: Scope,
  start: Date,
  end: Date,
  cb: (data: RangeData) => void,
  onError?: (e: Error) => void,
): Unsubscribe {
  const parts: { items: Map<string, Item>; exceptions: Map<string, Map<string, ItemException>> }[] = [
    { items: new Map(), exceptions: new Map() },
    { items: new Map(), exceptions: new Map() },
  ];
  let ready = [false, false];

  const emit = () => {
    if (!ready.every(Boolean)) return;
    const items = new Map<string, Item>();
    const exceptions = new Map<string, Map<string, ItemException>>();
    for (const p of parts) {
      for (const [id, it] of p.items) items.set(id, it);
      for (const [id, ex] of p.exceptions) exceptions.set(id, ex);
    }
    cb({ items: [...items.values()], exceptions });
  };

  const unsubs = rangeQueries(scope, start, end).map((q, i) =>
    onSnapshot(
      q,
      (snap) => {
        const part = { items: new Map<string, Item>(), exceptions: new Map<string, Map<string, ItemException>>() };
        snap.forEach((d) => readDoc(scope, d.id, d.data(), part.items, part.exceptions));
        parts[i] = part;
        ready[i] = true;
        emit();
      },
      (e) => {
        ready[i] = true;
        onError?.(e);
        emit();
      },
    ),
  );

  return () => {
    unsubs.forEach((u) => u());
    ready = [false, false];
  };
}

export async function fetchRange(scope: Scope, start: Date, end: Date): Promise<RangeData> {
  const snaps = await Promise.all(rangeQueries(scope, start, end).map((q) => getDocs(q)));
  const items = new Map<string, Item>();
  const exceptions = new Map<string, Map<string, ItemException>>();
  for (const s of snaps) s.forEach((d) => readDoc(scope, d.id, d.data(), items, exceptions));
  return { items: [...items.values()], exceptions };
}

/**
 * Every item that waits for a tick (`kind == 'task'`: auto-complete off), scheduled or not,
 * done or not. The phone doesn't write `completed` on new ones, so "open" is worked out
 * from the result (bucketTasks), not in the query.
 */
export function subscribeTasks(uid: string, cb: (tasks: RangeData) => void, onError?: (e: Error) => void): Unsubscribe {
  const scope: Scope = { type: "user", uid };
  const q = query(itemsCol(scope), where("kind", "==", "task"));
  return onSnapshot(
    q,
    (snap) => {
      const items = new Map<string, Item>();
      const exceptions: RangeData["exceptions"] = new Map();
      snap.forEach((d) => readDoc(scope, d.id, d.data(), items, exceptions));
      cb({ items: [...items.values()], exceptions });
    },
    (e) => onError?.(e),
  );
}

/** Every event and to-do of the user (for search). */
export async function fetchAllItems(uid: string): Promise<Item[]> {
  const snap = await getDocs(itemsCol({ type: "user", uid }));
  return snap.docs.map((d) => itemFromDoc(d.id, d.data()));
}

// ---------- writes ----------

/** Months whose shared copies may change when this item changes. */
function affectedMonths(item: Partial<Item> | null | undefined): string[] {
  if (!item?.start) return [];
  const end = item.end ?? addDays(item.start, 1);
  if (!item.rrule) return monthsBetween(item.start, end);
  const now = new Date();
  const horizon = addMonths(now, 6); // the phone publishes last month through six months ahead
  let until: Date | null = null;
  try {
    until = parseOptions(item.rrule).until ?? null;
  } catch {
    /* treat as open-ended */
  }
  const from = item.start > addMonths(now, -1) ? item.start : addMonths(now, -1);
  const to = until && until < horizon ? until : horizon;
  return from < to ? monthsBetween(from, to) : [];
}

/** Who made this change, on events other people are in: the push functions name them and don't notify them. */
function editedBy(scope: Scope): { updatedBy?: string } {
  const uid = auth().currentUser?.uid;
  return scope.type !== "user" && uid ? { updatedBy: uid } : {};
}

function touchBusy(scope: Scope, ...items: (Partial<Item> | null | undefined)[]) {
  if (scope.type === "group") return; // group events are folded in by each member's own rebuild
  const months = new Set(items.flatMap(affectedMonths));
  if (months.size) scheduleSharedRebuild(scope.uid, [...months]);
}

const colorFor = (scope: Scope, typeId: string | null | undefined) => (scope.type === "user" && typeId ? typeColor(typeId) : undefined);

/** The fields that make a doc a shared event: who owns it and who is in it. */
async function sharedFields(ownerUid: string, friends: string[]) {
  const owner = await getPublicUser(ownerUid);
  return { owner: ownerUid, ownerName: owner.displayName, participants: [ownerUid, ...friends.filter((u) => u !== ownerUid)] };
}

export async function createItem(scope: Scope, item: Partial<Item>, extra: DocumentData = {}): Promise<string> {
  const data: Partial<Item> = { completed: false, allDay: false, ...item };
  // Tasks always carry explicit nulls so `where('start', '==', null)` finds them (as on the phone).
  if (!("start" in data)) data.start = null;
  if (!("end" in data)) data.end = null;
  if (!data.kind) data.kind = data.start ? "event" : "task";
  const shared = scope.type === "shared" ? await sharedFields(scope.uid, data.sharedWith ?? []) : {};
  if (scope.type === "shared") data.typeId = null; // a shared event has no type
  const ref = await addDoc(itemsCol(scope), {
    ...itemToDoc(data, "create", colorFor(scope, data.typeId)),
    ...shared,
    ...extra,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  touchBusy(scope, data);
  return ref.id;
}

export async function updateItem(scope: Scope, prev: Item, patch: Partial<Item>): Promise<void> {
  const merged = { ...prev, ...patch };
  await updateDoc(doc(itemsCol(scope), prev.id), {
    ...itemToDoc(patch, "update", "typeId" in patch ? colorFor(scope, patch.typeId) : undefined),
    // Only the owner changes who is in a shared event (the rules enforce it).
    ...(scope.type === "shared" && patch.sharedWith && prev.sharedOwner === scope.uid ? { participants: [scope.uid, ...patch.sharedWith.filter((u) => u !== scope.uid)] } : {}),
    ...editedBy(scope),
    updatedAt: serverTimestamp(),
  });
  touchBusy(scope, prev, merged);
}

/**
 * Changes every event of a series. New subtasks replace the lists single days had of their own, and
 * ticks move along with the start.
 */
export async function updateSeries(scope: Scope, series: Item, patch: Partial<Item>): Promise<void> {
  const full = { ...patch };
  if (series.start && patch.start && series.subtaskTicks && patch.start.getTime() !== series.start.getTime()) full.subtaskTicks = moveTicks(series.subtaskTicks, series.start, patch.start);
  if ("subtasks" in patch) {
    const ref = doc(itemsCol(scope), series.id);
    const overrides = ((await getDoc(ref)).data()?.overrides ?? {}) as Record<string, DocumentData>;
    const own = Object.keys(overrides).filter((iso) => overrides[iso]?.subtasks !== undefined);
    if (own.length) {
      const [first, ...rest] = own.map((iso) => new FieldPath("overrides", iso, "subtasks"));
      await updateDoc(ref, first, deleteField(), ...rest.flatMap((p) => [p, deleteField()]));
    }
  }
  await updateItem(scope, series, full);
}

/** Ticks a subtask, for this occurrence only. One id at a time, so two people ticking don't undo each other. */
export async function tickSubtask(scope: Scope, occ: Pick<Occurrence, "series" | "originalStart">, id: string, done: boolean): Promise<void> {
  await updateDoc(
    doc(itemsCol(scope), occ.series.id),
    new FieldPath("subtaskTicks", tickKey(occ)),
    done ? arrayUnion(id) : arrayRemove(id),
    "updatedAt",
    serverTimestamp(),
    ...Object.entries(editedBy(scope)).flat(),
  );
}

export async function deleteItem(scope: Scope, item: Item): Promise<void> {
  await deleteDoc(doc(itemsCol(scope), item.id));
  touchBusy(scope, item);
}

/** Hands one of my items to the assistant: it leaves my calendar for the assistant's, both or neither. */
export async function moveToAgent(uid: string, item: Item, input: NewAgentItem): Promise<void> {
  const scope: Scope = { type: "user", uid };
  const batch = writeBatch(db());
  batch.set(doc(agentCol(uid)), newAgentDoc(uid, input));
  batch.delete(doc(itemsCol(scope), item.id));
  await batch.commit();
  touchBusy(scope, item);
}

// ---------- recurring-occurrence edits ----------

export type EditScope = "this" | "following" | "all";

/**
 * Changes one occurrence of a series. Stored in the series doc's `overrides` map
 * under the occurrence's original start (UTC ISO). The phone replaces the whole
 * occurrence with the override, so it holds every displayed field, not just the change.
 */
export async function updateOccurrence(
  scope: Scope,
  series: Item,
  occurrenceKey: string,
  originalStart: Date,
  patch: Partial<ItemException>,
  current?: ItemException,
): Promise<void> {
  void occurrenceKey;
  const dur = itemDurationMs(series);
  const start = patch.start ?? current?.start ?? originalStart;
  const end = patch.end ?? current?.end ?? new Date(start.getTime() + dur);
  const title = patch.title ?? current?.title ?? series.title;
  const description = patch.description ?? current?.description ?? series.description;
  const location = patch.location ?? current?.location ?? series.location;
  const completed = patch.completed ?? current?.completed;
  const data: DocumentData = {
    title,
    start: Timestamp.fromDate(start),
    end: Timestamp.fromDate(end),
    eventType: series.typeId ?? null,
  };
  const color = colorFor(scope, series.typeId) ?? series.color;
  if (color) data.color = color;
  if (description) data.description = description;
  if (location) data.location = location;
  if (series.showAs) data.showAs = series.showAs;
  const priority = patch.priority ?? current?.priority ?? series.priority;
  if (typeof priority === "number") data.priority = priority;
  if (typeof completed === "boolean") data.completed = completed;
  const subtasks = patch.subtasks ?? current?.subtasks;
  if (subtasks) data.subtasks = subtasksToDoc(subtasks);
  await updateDoc(doc(itemsCol(scope), series.id), new FieldPath("overrides", originalStart.toISOString()), data, "updatedAt", serverTimestamp(), ...Object.entries(editedBy(scope)).flat());
  touchBusy(scope, { start: originalStart, end: addDays(originalStart, 1) }, { start, end });
}

/** Drops one occurrence's override (back to the series' own values). */
export async function clearOccurrence(scope: Scope, series: Item, originalStart: Date): Promise<void> {
  await updateDoc(doc(itemsCol(scope), series.id), new FieldPath("overrides", originalStart.toISOString()), deleteField());
}

export async function deleteOccurrence(scope: Scope, series: Item, originalStart: Date): Promise<void> {
  await updateItem(scope, series, { exdates: [...series.exdates, originalStart] });
}

/** Ends the series before `originalStart` and starts a new series there with `patch` applied. */
export async function splitSeries(scope: Scope, series: Item, originalStart: Date, patch: Partial<Item>): Promise<string | null> {
  if (!series.rrule || !series.start) return null;
  const isFirst = originalStart.getTime() <= series.start.getTime();
  if (isFirst) {
    await updateSeries(scope, series, patch);
    return series.id;
  }
  await updateItem(scope, series, { rrule: truncateBefore(series.rrule, originalStart) });
  const dur = itemDurationMs(series);
  const start = patch.start ?? originalStart;
  const end = patch.end ?? new Date(start.getTime() + dur);
  // Strip id + timestamps; new doc gets fresh ones.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, createdAt, updatedAt, ...rest } = series;
  return createItem(scope, {
    ...rest,
    ...patch,
    start,
    end,
    // Unchanged rule: carry on with what is left of a fixed number of occurrences.
    rrule: patch.rrule === undefined ? remainderFrom(series.rrule, series.start, originalStart) : patch.rrule,
    exdates: series.exdates.filter((d) => d >= originalStart),
    subtaskTicks: moveTicks(series.subtaskTicks, originalStart, start, originalStart),
    // `updatedBy` on a new doc marks the rest of a split series, so nobody is told about a "new" event.
  }, editedBy(scope));
}

/** Ends the series before `originalStart` (delete "this and following"). */
export async function endSeriesBefore(scope: Scope, series: Item, originalStart: Date): Promise<void> {
  if (!series.rrule || !series.start) return;
  if (originalStart.getTime() <= series.start.getTime()) return deleteItem(scope, series);
  await updateItem(scope, series, { rrule: truncateBefore(series.rrule, originalStart) });
}
