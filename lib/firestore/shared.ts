// Pre-built shared copies per month and level (SPEC §3.3):
//   users/{uid}/shared/{yyyy-mm}_busy   { blocks: [{s, e}] }                 only events that count as busy
//   users/{uid}/shared/{yyyy-mm}_titles { events: [{s, e, title, allDay, free, color}] }
//   users/{uid}/shared/{yyyy-mm}_full   { events: [{..., description, location}] }
// Recurring events are already expanded. Viewers read only the copy their access level allows.
// Both clients write these (the phone on every change, for last month through six months
// ahead), so this builds exactly what the phone's buildSharedMonthDocs does.
import { fetchShared } from "./sharedEvents";
import { normalizeColor } from "./eventTypes";
import { collection, doc, getDocs, onSnapshot, query, serverTimestamp, Timestamp, where, writeBatch, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase";
import type { BusyBlock, Item, SharedEvent, SharedLevel } from "../types";
import { expandItems, type Instance } from "../expand";
import { fetchRange } from "./items";
import { toDate } from "./convert";

const DESC_MAX = 2000; // keeps a month's _full copy well under Firestore's 1 MiB doc limit

export const sharedDocId = (month: string, level: SharedLevel) => `${month}_${level}`;

export { sharedMark, withoutStaleShared } from "../sharedMark";
import { sharedMark } from "../sharedMark";

function monthRange(key: string): [Date, Date] {
  const [y, m] = key.split("-").map(Number);
  return [new Date(y, m - 1, 1), new Date(y, m, 1)];
}

/** Whether an item blocks time: its own "Show as", else its event type's "Counts as busy" (default on). */
export function countsAsBusy(item: Item, typeBusy: Map<string, boolean>): boolean {
  if (item.showAs) return item.showAs === "busy";
  if (item.typeId && typeBusy.has(item.typeId)) return typeBusy.get(item.typeId)!;
  return true;
}

function merge(blocks: BusyBlock[]): BusyBlock[] {
  const sorted = [...blocks].sort((a, b) => a.s.getTime() - b.s.getTime());
  const out: BusyBlock[] = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    if (last && b.s <= last.e) {
      if (b.e > last.e) last.e = b.e;
    } else out.push({ s: new Date(b.s), e: new Date(b.e) });
  }
  return out;
}

export async function rebuildSharedMonth(uid: string, key: string): Promise<void> {
  const [start, end] = monthRange(key);
  const [typesSnap, groupSnap] = await Promise.all([
    getDocs(collection(db(), "users", uid, "eventTypes")),
    getDocs(query(collection(db(), "groups"), where("members", "array-contains", uid))),
  ]);
  const typeBusy = new Map(typesSnap.docs.map((d) => [d.id, d.data().countsAsBusy !== false]));
  const typeColors = new Map(typesSnap.docs.map((d) => [d.id, normalizeColor(d.data().color)]));
  const mine = await fetchRange({ type: "user", uid }, start, end);
  const sharedAll = await fetchShared(uid).catch(() => ({ items: [], exceptions: new Map() }));
  const groups = await Promise.all(
    groupSnap.docs.map((g) => fetchRange({ type: "group", gid: g.id }, start, end).catch(() => ({ items: [], exceptions: new Map() }))),
  );

  const blocks: BusyBlock[] = [];
  const events: SharedEvent[] = [];
  const add = (inst: Instance, busy: boolean, color?: string, friendShared = false) => {
    if (busy) blocks.push({ s: inst.start, e: inst.end });
    const id = inst.series.id;
    events.push({
      s: inst.start,
      e: inst.end,
      title: inst.item.title,
      allDay: inst.item.allDay,
      free: !busy,
      color,
      description: inst.item.description?.slice(0, DESC_MAX),
      location: inst.item.location,
      ...(friendShared ? { sharedId: id, with: (inst.series.participants ?? []).map((p) => sharedMark(id, p)) } : {}),
    });
  };
  for (const inst of expandItems(mine.items, mine.exceptions, start, end)) {
    const { typeId, color } = inst.item;
    add(inst, countsAsBusy(inst.item, typeBusy), (typeId && typeColors.get(typeId)) || (color ? normalizeColor(color) : undefined));
  }
  // Events of the groups I'm in are part of my calendar, as on the phone.
  groups.forEach((g, i) => {
    const color = normalizeColor(groupSnap.docs[i].data().color ?? "#F72585");
    for (const inst of expandItems(g.items, g.exceptions, start, end)) add(inst, countsAsBusy(inst.item, typeBusy), color);
  });

  // Events shared between friends count for everyone in them.
  for (const inst of expandItems(sharedAll.items, sharedAll.exceptions, start, end)) add(inst, inst.item.showAs !== "free", undefined, true);

  const ts = (d: Date) => Timestamp.fromDate(d);
  const link = (e: SharedEvent) => (e.sharedId ? { sharedId: e.sharedId, with: e.with ?? [] } : {});
  const titles = events.map((e) => ({ s: ts(e.s), e: ts(e.e), title: e.title, allDay: e.allDay, free: e.free, ...(e.color ? { color: e.color } : {}), ...link(e) }));
  const full = events.map((e) => ({
    s: ts(e.s),
    e: ts(e.e),
    title: e.title,
    allDay: e.allDay,
    free: e.free,
    ...(e.color ? { color: e.color } : {}),
    ...link(e),
    ...(e.description ? { description: e.description } : {}),
    ...(e.location ? { location: e.location } : {}),
  }));
  const col = collection(db(), "users", uid, "shared");
  const common = { month: key, updatedAt: serverTimestamp() };
  const b = writeBatch(db());
  b.set(doc(col, sharedDocId(key, "busy")), { ...common, level: "busy", blocks: merge(blocks).map((x) => ({ s: ts(x.s), e: ts(x.e) })) });
  b.set(doc(col, sharedDocId(key, "titles")), { ...common, level: "titles", events: titles });
  b.set(doc(col, sharedDocId(key, "full")), { ...common, level: "full", events: full });
  await b.commit();
}

const pending = new Map<string, Set<string>>();
let timer: ReturnType<typeof setTimeout> | null = null;
let afterRebuild: ((uid: string) => void) | null = null;
/** Lets other modules (the public booking page) refresh when my calendar changes. */
export function setRebuildHook(fn: (uid: string) => void): void {
  afterRebuild = fn;
}

/** Debounced so a drag or a Google import triggers one rebuild per month. */
export function scheduleSharedRebuild(uid: string, months: string[]): void {
  const set = pending.get(uid) ?? new Set<string>();
  months.forEach((m) => set.add(m));
  pending.set(uid, set);
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    timer = null;
    const work = [...pending.entries()];
    pending.clear();
    for (const [u, ms] of work) {
      for (const m of ms) {
        try {
          await rebuildSharedMonth(u, m);
        } catch (e) {
          console.warn("[SyncSpace] shared copy rebuild failed", m, e);
        }
      }
      afterRebuild?.(u);
    }
  }, 1500);
}

export interface BusyState {
  blocks: BusyBlock[];
  /** A month couldn't be read: this person doesn't share free/busy with us. */
  denied: boolean;
}

export function subscribeBusy(uid: string, months: string[], cb: (s: BusyState) => void): Unsubscribe {
  const perMonth = new Map<string, BusyBlock[]>();
  let denied = false;
  const emit = () => cb({ blocks: [...perMonth.values()].flat(), denied });
  const unsubs = months.map((m) =>
    onSnapshot(
      doc(db(), "users", uid, "shared", sharedDocId(m, "busy")),
      (snap) => {
        const raw = (snap.data()?.blocks ?? []) as { s: unknown; e: unknown }[];
        perMonth.set(m, raw.map((b) => ({ s: toDate(b.s)!, e: toDate(b.e)! })).filter((b) => b.s && b.e));
        emit();
      },
      () => {
        denied = true;
        perMonth.set(m, []);
        emit();
      },
    ),
  );
  return () => unsubs.forEach((u) => u());
}

export function subscribeSharedEvents(uid: string, level: "titles" | "full", months: string[], cb: (events: SharedEvent[], denied: boolean) => void): Unsubscribe {
  const perMonth = new Map<string, SharedEvent[]>();
  let denied = false;
  const emit = () => cb([...perMonth.values()].flat(), denied);
  const unsubs = months.map((m) =>
    onSnapshot(
      doc(db(), "users", uid, "shared", sharedDocId(m, level)),
      (snap) => {
        const raw = (snap.data()?.events ?? []) as Record<string, unknown>[];
        perMonth.set(
          m,
          raw
            .map((e) => ({
              s: toDate(e.s)!,
              e: toDate(e.e)!,
              title: (e.title as string) ?? "Busy",
              allDay: !!e.allDay,
              free: !!e.free,
              color: e.color ? normalizeColor(e.color) : undefined,
              description: (e.description as string) ?? undefined,
              location: (e.location as string) ?? undefined,
              sharedId: typeof e.sharedId === "string" ? e.sharedId : undefined,
              with: Array.isArray(e.with) ? (e.with as unknown[]).filter((x): x is string => typeof x === "string") : undefined,
            }))
            .filter((e) => e.s && e.e),
        );
        emit();
      },
      () => {
        denied = true;
        perMonth.set(m, []);
        emit();
      },
    ),
  );
  return () => unsubs.forEach((u) => u());
}

/**
 * Rebuilds my copies when an event shared between friends that I'm in is added, changed or
 * deleted, whoever did it: my copy lists those events too, and only my own apps can write it.
 * Months covered by the old and the new times are both rebuilt; a repeating event rebuilds the
 * months the copies keep (last month through a year ahead).
 */
export function watchSharedForRebuild(uid: string): Unsubscribe {
  const known = new Map<string, string[]>();
  let first = true;
  const monthsOf = (data: Record<string, unknown>): string[] => {
    const now = new Date();
    const s = toDate(data.start);
    if (data.recurrence || data.rrule || !s) {
      return Array.from({ length: 14 }, (_, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() + i - 1, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      });
    }
    const e = toDate(data.end) ?? s;
    const out: string[] = [];
    for (let d = new Date(s.getFullYear(), s.getMonth(), 1); d <= e; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    return out;
  };
  return onSnapshot(
    query(collection(db(), "sharedEvents"), where("participants", "array-contains", uid)),
    (snap) => {
      const months = new Set<string>();
      for (const ch of snap.docChanges()) {
        const before = known.get(ch.doc.id) ?? [];
        if (ch.type === "removed") {
          known.delete(ch.doc.id);
          before.forEach((m) => months.add(m));
          monthsOf(ch.doc.data()).forEach((m) => months.add(m));
          continue;
        }
        const now = monthsOf(ch.doc.data());
        known.set(ch.doc.id, now);
        if (first) continue;
        before.forEach((m) => months.add(m));
        now.forEach((m) => months.add(m));
      }
      first = false;
      if (months.size) scheduleSharedRebuild(uid, [...months]);
    },
    (e) => console.warn("[SyncSpace] shared events watch failed", e),
  );
}
