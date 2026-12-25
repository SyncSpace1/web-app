// The calendar operations behind the MCP tools. Documents are read and written in exactly the
// shape the phone and web apps use (see lib/firestore/*), and after every change the user's
// shared free/busy copies are rebuilt the same way the apps do it, so friends see the change.
import "server-only";
import type { Checkbox, Item, ItemException, Subtask, Visibility } from "../types";
import { LEVEL_RANK } from "../types";
import { asVisibility, exceptionsFromDoc, itemFromDoc } from "../firestore/convert";
import { normalizeColor } from "../firestore/eventTypes";
import { asCheckbox, autoCompletes, bucketTasks, checkboxFields, checkboxOf, isDone, typeCheckbox, waitsForTick } from "../completion";
import { expandItems, type Instance } from "../expand";
import { describeRRule, occurrenceKeyFor, parseOptions } from "../recurrence";
import { addDays, addMonths, minutesOfDay, monthsBetween, startOfDay } from "../dates";
import { FirestoreError, UserFirestore, type Doc } from "./firestore";
import { sharedMark, withoutStaleShared } from "../sharedMark";
import { cleanSubtasks, clockAfter, clockMinutes, isTicked, moveTicks, newSubtaskId, ONCE, progressOf, rebaseSubtasks, sortSubtasks, subtasksToDoc, subtaskTimes, tickKey } from "../subtasks";

/** A message meant for the AI (and the user): bad input, not found, not allowed. */
export class ToolError extends Error {}

// ---------- time zones ----------

export function validTimeZone(tz: string | undefined): string {
  try {
    if (tz) {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    }
  } catch {
    /* fall through */
  }
  return "UTC";
}

/**
 * Runs `fn` with the process in the user's time zone. The shared date and recurrence helpers
 * (lib/dates, lib/recurrence) work in "local" time, as they do in the browser; this makes local
 * mean the user's zone. `fn` must be synchronous so no other request runs in between.
 */
export function inTz<T>(tz: string, fn: () => T): T {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    const out = fn();
    if (out instanceof Promise) throw new Error("inTz() needs a synchronous function");
    return out;
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** Call inside inTz: "2026-12-15T09:00:00+11:00". */
function isoLocal(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}${sign}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}
/** Call inside inTz: "2026-12-15". */
function dateLocal(d: Date): string {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DT = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
/** A time of day on its own. */
const CLOCK = /^\d{1,2}:\d{2}$/;
const ZONED_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;

// ---------- ids ----------

/** Where an event lives: my calendar, an event shared between friends, or a group. */
export type Home = { kind: "user" } | { kind: "shared" } | { kind: "group"; gid: string };

/** Event ids given to the AI carry where the event lives: u:<id>, s:<id>, g:<groupId>:<id>. */
export function makeId(home: Home, docId: string): string {
  return home.kind === "user" ? `u:${docId}` : home.kind === "shared" ? `s:${docId}` : `g:${home.gid}:${docId}`;
}

export function parseId(id: string): { home: Home; docId: string } {
  const [a, b, c] = id.split(":");
  if (a === "u" && b && !c) return { home: { kind: "user" }, docId: b };
  if (a === "s" && b && !c) return { home: { kind: "shared" }, docId: b };
  if (a === "g" && b && c) return { home: { kind: "group", gid: b }, docId: c };
  throw new ToolError(`"${id}" isn't a SyncSpace event id. Ids look like "u:abc123"; get them from list_events or search_events.`);
}

// ---------- the calendar ----------

interface EventTypeInfo {
  name: string;
  color: string;
  countsAsBusy: boolean;
  /** The checkbox new items of this type start with; unset = the user's default. */
  checkbox?: Checkbox;
}
interface GroupInfo {
  id: string;
  name: string;
  color: string;
}
interface Loaded {
  home: Home;
  label: string;
  items: Item[];
  exceptions: Map<string, Map<string, ItemException>>;
}
export interface Occurrence {
  inst: Instance;
  home: Home;
  label: string;
  busy: boolean;
}

export interface EventInput {
  title?: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  description?: string;
  location?: string;
  eventType?: string | null;
  recurrence?: string | null;
  reminderMinutes?: number | null;
  showAs?: "busy" | "free" | "default";
  priority?: number;
  checkbox?: Checkbox;
  dueDate?: string | null;
  durationMinutes?: number;
}

/** A subtask as the AI gives it. */
export interface SubtaskInput {
  /** Of one that is already there: it keeps its tick. */
  id?: string;
  title: string;
  /** "HH:MM" on the event's day, or a full date-time. */
  start?: string;
  end?: string;
  note?: string;
}

const SUBTASK_MIN = 30; // as in lib/subtasks.ts

export type TaskStatus = "open" | "overdue" | "completed" | "all";

const PRIORITY_NAMES = ["none", "low", "medium", "high"];

const LOOKBACK_DAYS = 14; // as in lib/firestore/items.ts
const DESC_MAX = 2000; // as in lib/firestore/shared.ts

export class Calendar {
  private typesCache?: Promise<EventTypeInfo[]>;
  private groupsCache?: Promise<GroupInfo[]>;
  private names = new Map<string, Promise<string>>();

  constructor(
    readonly fs: UserFirestore,
    readonly uid: string,
    readonly tz: string,
  ) {}

  local<T>(fn: () => T): T {
    return inTz(this.tz, fn);
  }

  fmt(d: Date, allDay = false): string {
    return this.local(() => (allDay ? dateLocal(d) : isoLocal(d)));
  }

  /**
   * Reads a time from the AI. With an offset (or Z) it's an exact instant; without one it's
   * wall-clock time in the user's zone. A bare date is that day's local midnight.
   */
  parseTime(v: string, what: string): Date {
    const s = v.trim();
    const d = DATE_ONLY.exec(s);
    if (d) return this.local(() => new Date(+d[1], +d[2] - 1, +d[3]));
    const l = LOCAL_DT.exec(s);
    if (l) return this.local(() => new Date(+l[1], +l[2] - 1, +l[3], +l[4], +l[5], +(l[6] ?? 0)));
    if (ZONED_DT.test(s)) {
      const t = new Date(s);
      if (!isNaN(t.getTime())) return t;
    }
    throw new ToolError(`${what} "${v}" isn't a date-time. Use ISO 8601, e.g. 2026-12-18T13:00:00+11:00 or 2026-12-18T13:00 (taken as ${this.tz}).`);
  }

  // ---------- reads ----------

  async profile(): Promise<{ name: string; email: string; defaultVisibility: Visibility; defaultCheckbox?: Checkbox; friends: string[] }> {
    const d = (await this.fs.get(`users/${this.uid}`))?.data ?? {};
    return {
      name: (d.displayName as string) || (d.email as string)?.split("@")[0] || "Someone",
      email: (d.email as string) ?? "",
      defaultVisibility: asVisibility(d.defaultVisibility, "busy"),
      defaultCheckbox: asCheckbox(d.defaultCheckbox),
      friends: Array.isArray(d.friends) ? d.friends.filter((x): x is string => typeof x === "string") : [],
    };
  }

  eventTypes(): Promise<EventTypeInfo[]> {
    this.typesCache ??= this.fs.list(`users/${this.uid}/eventTypes`).then((docs) =>
      docs
        .map((d, i) => ({ name: d.id, color: normalizeColor(d.data.color), countsAsBusy: d.data.countsAsBusy !== false, checkbox: typeCheckbox(d.data), order: typeof d.data.order === "number" ? d.data.order : 1000 + i }))
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
        .map(({ name, color, countsAsBusy, checkbox }) => ({ name, color, countsAsBusy, checkbox })),
    );
    return this.typesCache;
  }

  groups(): Promise<GroupInfo[]> {
    this.groupsCache ??= this.fs
      .query("groups", [{ field: "members", op: "array-contains", value: this.uid }])
      .then((docs) => docs.map((d) => ({ id: d.id, name: (d.data.name as string) ?? "Group", color: normalizeColor(d.data.color ?? "#F72585") })))
      .catch(() => []);
    return this.groupsCache;
  }

  /** A person's display name (any signed-in user can read profiles). */
  nameOf(uid: string): Promise<string> {
    let p = this.names.get(uid);
    if (!p) {
      p = this.fs
        .tryGet(`users/${uid}`)
        .then((d) => (d ? (d.data.displayName as string) || (d.data.email as string)?.split("@")[0] || "Someone" : "Unknown user"))
        .catch(() => "Unknown user");
      this.names.set(uid, p);
    }
    return p;
  }

  /** The same two queries the apps run: starts in the window (minus a look-back), and every repeating event. */
  private async rangeDocs(collection: string, start: Date, end: Date): Promise<Doc[]> {
    const lookback = this.local(() => addDays(start, -LOOKBACK_DAYS));
    const [a, b] = await Promise.all([
      this.fs.query(collection, [
        { field: "start", op: ">=", value: lookback },
        { field: "start", op: "<", value: end },
      ]),
      this.fs.query(collection, [{ field: "recurrence", op: "is-not-null" }]),
    ]);
    const byId = new Map<string, Doc>();
    for (const d of [...a, ...b]) byId.set(d.id, d);
    return [...byId.values()];
  }

  private read(docs: Doc[], home: Home, label: string): Loaded {
    return this.local(() => {
      const items: Item[] = [];
      const exceptions = new Map<string, Map<string, ItemException>>();
      for (const d of docs) {
        const item = itemFromDoc(d.id, d.data);
        if (home.kind === "group") item.groupId = home.gid;
        items.push(item);
        if (item.rrule) {
          const ex = exceptionsFromDoc(d.data, occurrenceKeyFor);
          if (ex.size) exceptions.set(d.id, ex);
        }
      }
      return { home, label, items, exceptions };
    });
  }

  private sharedDocs(): Promise<Doc[]> {
    return this.fs.query("sharedEvents", [{ field: "participants", op: "array-contains", value: this.uid }]).catch(() => []);
  }

  /** Everything on the user's calendar in [start, end): their events, their groups' and shared ones. */
  async occurrences(start: Date, end: Date): Promise<Occurrence[]> {
    const [types, groups, mine, shared] = await Promise.all([this.eventTypes(), this.groups(), this.rangeDocs(`users/${this.uid}/events`, start, end), this.sharedDocs()]);
    const groupDocs = await Promise.all(groups.map((g) => this.rangeDocs(`groups/${g.id}/events`, start, end).catch(() => [] as Doc[])));
    const typeBusy = new Map(types.map((t) => [t.name, t.countsAsBusy]));
    const sources: Loaded[] = [
      this.read(mine, { kind: "user" }, "My calendar"),
      this.read(shared, { kind: "shared" }, "Shared event"),
      ...groups.map((g, i) => this.read(groupDocs[i], { kind: "group", gid: g.id }, `Group: ${g.name}`)),
    ];
    return this.local(() => {
      const out: Occurrence[] = [];
      for (const src of sources) {
        for (const inst of expandItems(src.items, src.exceptions, start, end)) {
          const busy = src.home.kind === "shared" ? inst.item.showAs !== "free" : countsAsBusy(inst.item, typeBusy);
          out.push({ inst, home: src.home, label: src.label, busy });
        }
      }
      return out.sort((a, b) => a.inst.start.getTime() - b.inst.start.getTime());
    });
  }

  /** Whether one of the user's own items is done, and whether it's late. */
  private completion(i: Pick<Instance, "item" | "start" | "end">): Record<string, unknown> {
    const now = new Date();
    const completed = isDone(i, now);
    const late = !completed && waitsForTick(i.item) && (i.item.start ? i.end <= now : !!i.item.dueDate && i.item.dueDate < this.local(() => startOfDay(now)));
    const checkbox = checkboxOf(i.item);
    if (checkbox === "none") return { checkbox };
    return { checkbox, completed, ...(late ? { overdue: true } : {}) };
  }

  /** What is on this day's checklist, and what is ticked. Nothing for an event without subtasks. */
  private subtasksOf(i: Instance): Record<string, unknown> {
    const list = i.item.subtasks ?? [];
    if (!list.length) return {};
    const { done, total } = progressOf(i);
    return {
      subtasksDone: `${done} of ${total}`,
      subtasks: sortSubtasks(list).map((s) => {
        const t = this.local(() => subtaskTimes(i, s));
        return { id: s.id, title: s.title, ...(t ? { start: this.fmt(t.start), end: this.fmt(t.end) } : {}), ...(s.note ? { note: truncate(s.note, 300) } : {}), done: isTicked(i, s.id) };
      }),
    };
  }

  /** The checklist of a whole series: times of day, and no ticks, as those are for one day each. */
  private seriesSubtasks(item: Item): Record<string, unknown> {
    const list = item.subtasks ?? [];
    if (!list.length || !item.start) return {};
    const at = (min: number) =>
      this.local(() => {
        const d = clockAfter(item.start!, min);
        return min >= 0 && min < 1440 ? `${p2(d.getHours())}:${p2(d.getMinutes())}` : isoLocal(d);
      });
    return {
      subtasks: sortSubtasks(list).map((s) => ({ id: s.id, title: s.title, ...(s.startMin === undefined ? {} : { start: at(s.startMin), end: at(s.endMin ?? s.startMin + SUBTASK_MIN) }), ...(s.note ? { note: s.note } : {}) })),
      subtasksNote: "Every occurrence has these unless it was given its own list. list_events says what is ticked on each day.",
    };
  }

  /** One occurrence as the AI sees it. */
  describeOccurrence(o: Occurrence, withDetails = true): Record<string, unknown> {
    const it = o.inst.item;
    const shared = o.home.kind === "shared";
    return {
      id: makeId(o.home, o.inst.series.id),
      title: it.title,
      start: this.fmt(o.inst.start, it.allDay),
      end: it.allDay ? this.fmt(addDaysTz(this, o.inst.end, -1), true) : this.fmt(o.inst.end),
      ...(it.allDay ? { allDay: true } : {}),
      ...(o.home.kind === "user" ? this.completion(o.inst) : {}),
      ...(it.priority ? { priority: PRIORITY_NAMES[it.priority] } : {}),
      calendar: shared ? (it.sharedOwner === this.uid ? "Shared event (you own it)" : `Shared event (from ${it.sharedOwnerName ?? "a friend"})`) : o.label,
      ...(it.typeId ? { eventType: it.typeId } : {}),
      ...(it.location ? { location: it.location } : {}),
      ...(withDetails && it.description ? { description: truncate(it.description, 400) } : {}),
      ...(withDetails ? this.subtasksOf(o.inst) : {}),
      ...(o.busy ? {} : { showsAs: "free" }),
      ...(o.inst.originalStart ? { recurring: true, occurrence: this.fmt(o.inst.originalStart) } : {}),
    };
  }

  /** The stored doc behind an event id, or a ToolError. */
  async load(id: string): Promise<{ home: Home; docId: string; path: string; doc: Doc; item: Item }> {
    const { home, docId } = parseId(id);
    const path = docPath(this.uid, home, docId);
    let doc: Doc | null;
    try {
      doc = await this.fs.get(path);
    } catch (e) {
      if (e instanceof FirestoreError && e.status === 403) throw new ToolError(`You don't have access to event ${id}.`);
      throw e;
    }
    if (!doc) throw new ToolError(`No event with id ${id}. It may have been deleted; call list_events or search_events for current ids.`);
    const item = this.local(() => itemFromDoc(doc.id, doc.data));
    return { home, docId, path, doc, item };
  }

  async eventDetails(id: string): Promise<Record<string, unknown>> {
    const { home, item } = await this.load(id);
    const now = new Date();
    const next = item.rrule
      ? this.local(() => expandItems([item], new Map(), now, addDays(now, 366)).slice(0, 5))
      : [];
    const participants = item.participants ? await Promise.all(item.participants.map(async (u) => ({ uid: u, name: await this.nameOf(u) }))) : undefined;
    const groupName = home.kind === "group" ? (await this.groups()).find((g) => g.id === home.gid)?.name : undefined;
    return {
      id,
      title: item.title,
      ...(item.start ? { start: this.fmt(item.start, item.allDay) } : {}),
      ...(item.end ? { end: item.allDay ? this.fmt(addDaysTz(this, item.end, -1), true) : this.fmt(item.end) } : {}),
      allDay: item.allDay,
      calendar: home.kind === "user" ? "My calendar" : home.kind === "group" ? `Group: ${groupName ?? home.gid}` : "Shared event",
      ...(item.description ? { description: item.description } : {}),
      ...(item.location ? { location: item.location } : {}),
      ...(item.typeId ? { eventType: item.typeId } : {}),
      ...(item.rrule
        ? {
            recurrence: item.rrule,
            repeats: this.local(() => describeRRule(item.rrule, item.start)),
            skippedOccurrences: item.exdates.length,
            nextOccurrences: next.map((n) => this.fmt(n.start, item.allDay)),
          }
        : {}),
      reminderMinutes: item.reminders === undefined ? "default" : item.reminders.length ? item.reminders[0] : "none",
      showAs: item.showAs ?? "default (follows event type)",
      priority: PRIORITY_NAMES[item.priority ?? 0] ?? "none",
      // For a repeating item, list_events says which of its days are done.
      ...(home.kind !== "user" ? {} : item.rrule ? { checkbox: checkboxOf(item) } : this.completion({ item, start: item.start ?? now, end: item.end ?? item.start ?? now })),
      ...(item.rrule ? this.seriesSubtasks(item) : this.subtasksOf({ item, series: item, start: item.start ?? now, end: item.end ?? item.start ?? now })),
      ...(item.dueDate ? { dueDate: this.fmt(item.dueDate, true) } : {}),
      ...(!item.start ? { durationMinutes: item.durationMin ?? 30 } : {}),
      ...(participants ? { participants, owner: item.sharedOwnerName } : {}),
    };
  }

  async search(text: string, limit: number): Promise<Record<string, unknown>[]> {
    const q = text.toLowerCase();
    const [mine, shared] = await Promise.all([this.fs.list(`users/${this.uid}/events`), this.sharedDocs()]);
    const sources = [this.read(mine, { kind: "user" }, "My calendar"), this.read(shared, { kind: "shared" }, "Shared event")];
    const now = new Date();
    const hits: { item: Item; home: Home; when: number }[] = [];
    for (const src of sources) {
      for (const item of src.items) {
        const hay = `${item.title}\n${item.description ?? ""}\n${item.location ?? ""}\n${(item.subtasks ?? []).map((s) => `${s.title}\n${s.note ?? ""}`).join("\n")}`.toLowerCase();
        if (!hay.includes(q)) continue;
        hits.push({ item, home: src.home, when: Math.abs((item.start?.getTime() ?? now.getTime()) - now.getTime()) });
      }
    }
    hits.sort((a, b) => a.when - b.when); // closest to today first
    return hits.slice(0, limit).map(({ item, home }) => {
      const next = item.rrule ? this.local(() => expandItems([item], new Map(), now, addDays(now, 366))[0]) : undefined;
      return {
        id: makeId(home, item.id),
        title: item.title,
        ...(home.kind !== "user" ? {} : item.rrule ? { checkbox: checkboxOf(item) } : this.completion({ item, start: item.start ?? now, end: item.end ?? item.start ?? now })),
        ...(item.priority ? { priority: PRIORITY_NAMES[item.priority] } : {}),
        ...(item.start ? { start: this.fmt(item.start, item.allDay) } : {}),
        ...(item.rrule ? { repeats: this.local(() => describeRRule(item.rrule, item.start)), ...(next ? { nextOccurrence: this.fmt(next.start, item.allDay) } : {}) } : {}),
        ...(item.location ? { location: item.location } : {}),
        ...(home.kind === "shared" ? { calendar: "Shared event" } : {}),
      };
    });
  }

  /** Items that wait for a tick (auto-complete off), overdue ones first. */
  async tasks(status: TaskStatus): Promise<Record<string, unknown>[]> {
    const docs = await this.fs.query(`users/${this.uid}/events`, [{ field: "kind", op: "==", value: "task" }]);
    const { items, exceptions } = this.read(docs, { kind: "user" }, "My calendar");
    const b = this.local(() => bucketTasks(items, exceptions));
    const open = [...b.unscheduled.map((t): Instance => ({ item: t, series: t, start: new Date(), end: new Date() })), ...b.scheduled];
    const pick = status === "overdue" ? b.overdue : status === "completed" ? b.done : status === "open" ? [...b.overdue, ...open] : [...b.overdue, ...open, ...b.done];
    return pick.map((i) => {
      const t = i.item;
      return {
        id: makeId({ kind: "user" }, i.series.id),
        title: t.title,
        completed: t.completed,
        ...(b.overdue.includes(i) ? { overdue: true } : {}),
        ...(t.priority ? { priority: PRIORITY_NAMES[t.priority] } : {}),
        ...(t.dueDate ? { dueDate: this.fmt(t.dueDate, true) } : {}),
        ...(t.start ? { start: this.fmt(i.start, t.allDay), end: t.allDay ? this.fmt(addDaysTz(this, i.end, -1), true) : this.fmt(i.end) } : { durationMinutes: t.durationMin ?? 30 }),
        ...(i.originalStart ? { recurring: true, occurrence: this.fmt(i.originalStart) } : {}),
        ...(t.typeId ? { eventType: t.typeId } : {}),
        ...(t.description ? { description: truncate(t.description, 300) } : {}),
        ...this.subtasksOf(i),
      };
    });
  }

  // ---------- friends ----------

  async friends(): Promise<{ uid: string; name: string; email: string; theyShareWithMe: Visibility; iShareWithThem: Visibility }[]> {
    const [me, sub] = await Promise.all([this.profile(), this.fs.list(`users/${this.uid}/friends`).catch(() => [] as Doc[])]);
    const own = new Map(sub.map((d) => [d.id, d.data]));
    const uids = [...new Set([...me.friends, ...own.keys()])];
    return Promise.all(
      uids.map(async (f) => {
        const [profile, theirs, mine] = await Promise.all([this.fs.tryGet(`users/${f}`), this.fs.tryGet(`users/${f}/access/${this.uid}`), this.fs.tryGet(`users/${this.uid}/access/${f}`)]);
        const fallback = own.get(f)?.visibility ? asVisibility(own.get(f)!.visibility, me.defaultVisibility) : me.defaultVisibility;
        return {
          uid: f,
          name: (profile?.data.displayName as string) || (profile?.data.email as string)?.split("@")[0] || "Unknown user",
          email: (profile?.data.email as string) ?? "",
          theyShareWithMe: theirs ? asVisibility(theirs.data.level, "none") : "none",
          iShareWithThem: mine ? asVisibility(mine.data.level, "none") : fallback,
        };
      }),
    );
  }

  private async requireFriend(f: string): Promise<void> {
    const friends = await this.friends();
    if (!friends.some((x) => x.uid === f)) throw new ToolError(`${f} isn't one of your friends. Call list_friends for their ids.`);
  }

  /** Month keys to read for another person's shared copies, with a day of slack for their time zone. */
  private monthsAround(start: Date, end: Date): string[] {
    return this.local(() => monthsBetween(addDays(start, -1), addDays(end, 1)));
  }

  /** A friend's calendar at the level they share with me. */
  async friendCalendar(f: string, start: Date, end: Date): Promise<{ level: Visibility; items: Record<string, unknown>[] }> {
    await this.requireFriend(f);
    const access = await this.fs.tryGet(`users/${f}/access/${this.uid}`);
    const level = access ? asVisibility(access.data.level, "none") : "none";
    if (level === "none") return { level, items: [] };
    const [docs, mineShared] = await Promise.all([
      Promise.all(this.monthsAround(start, end).map((m) => this.fs.tryGet(`users/${f}/shared/${m}_${level}`))),
      level === "busy" ? Promise.resolve([] as Doc[]) : this.sharedDocs(),
    ]);
    // Their copy can still list a shared event I was in that has since been deleted.
    const live = new Set(mineShared.map((d) => d.id));
    const items: { s: Date; e: Date; out: Record<string, unknown> }[] = [];
    for (const d of docs) {
      if (!d) continue;
      if (level === "busy") {
        for (const b of (d.data.blocks as { s: Date; e: Date }[]) ?? []) if (b.s < end && b.e > start) items.push({ s: b.s, e: b.e, out: { start: this.fmt(b.s), end: this.fmt(b.e), busy: true } });
      } else {
        const listed = ((d.data.events as Record<string, unknown>[]) ?? []).map(
          (ev) =>
            Object.assign({}, ev, {
              sharedId: typeof ev.sharedId === "string" ? ev.sharedId : undefined,
              with: Array.isArray(ev.with) ? (ev.with as string[]) : undefined,
            }) as Record<string, unknown> & { sharedId?: string; with?: string[] },
        );
        for (const ev of withoutStaleShared(listed, this.uid, live)) {
          const s = ev.s as Date;
          const e = ev.e as Date;
          if (!(s < end && e > start)) continue;
          const allDay = !!ev.allDay;
          items.push({
            s,
            e,
            out: {
              title: ev.title ?? "Busy",
              start: this.fmt(s, allDay),
              end: allDay ? this.fmt(addDaysTz(this, e, -1), true) : this.fmt(e),
              ...(allDay ? { allDay } : {}),
              ...(ev.free ? { showsAs: "free" } : {}),
              ...(ev.location ? { location: ev.location } : {}),
              ...(ev.description ? { description: truncate(ev.description as string, 300) } : {}),
            },
          });
        }
      }
    }
    items.sort((a, b) => a.s.getTime() - b.s.getTime());
    return { level, items: items.map((x) => x.out) };
  }

  /** A friend's busy blocks, or null if they don't share free/busy with me. */
  private async friendBusy(f: string, start: Date, end: Date): Promise<{ s: Date; e: Date }[] | null> {
    const access = await this.fs.tryGet(`users/${f}/access/${this.uid}`);
    if (!access || LEVEL_RANK[asVisibility(access.data.level, "none")] < LEVEL_RANK.busy) return null;
    const docs = await Promise.all(this.monthsAround(start, end).map((m) => this.fs.tryGet(`users/${f}/shared/${m}_busy`)));
    return docs.flatMap((d) => ((d?.data.blocks as { s: Date; e: Date }[]) ?? []).filter((b) => b.s < end && b.e > start));
  }

  async findFreeTime(opts: {
    from: Date;
    to: Date;
    durationMinutes: number;
    friendUids: string[];
    dayStart: string;
    dayEnd: string;
    includeWeekends: boolean;
    maxResults: number;
  }): Promise<Record<string, unknown>> {
    const { from, to } = opts;
    if (to <= from) throw new ToolError("`to` must be after `from`.");
    if (to.getTime() - from.getTime() > 62 * 86_400_000) throw new ToolError("Search at most 62 days at a time.");
    const [sh, sm] = hm(opts.dayStart, "dayStart");
    const [eh, em] = hm(opts.dayEnd, "dayEnd");
    if (eh * 60 + em <= sh * 60 + sm) throw new ToolError("dayEnd must be after dayStart.");

    const friends = opts.friendUids.length ? await this.friends() : [];
    const unknown = opts.friendUids.filter((u) => !friends.some((f) => f.uid === u));
    if (unknown.length) throw new ToolError(`Not your friend(s): ${unknown.join(", ")}. Call list_friends for ids.`);

    const [mine, ...theirs] = await Promise.all([this.occurrences(from, to), ...opts.friendUids.map((f) => this.friendBusy(f, from, to))]);
    const busy: [number, number][] = mine.filter((o) => o.busy).map((o) => [o.inst.start.getTime(), o.inst.end.getTime()]);
    const hidden: string[] = [];
    theirs.forEach((blocks, i) => {
      if (!blocks) hidden.push(friends.find((f) => f.uid === opts.friendUids[i])!.name);
      else for (const b of blocks) busy.push([b.s.getTime(), b.e.getTime()]);
    });
    busy.sort((a, b) => a[0] - b[0]);
    const need = opts.durationMinutes * 60_000;

    const slots = this.local(() => {
      const out: { start: string; end: string; minutesFree: number }[] = [];
      for (let day = startOfDay(from); day < to && out.length < opts.maxResults; day = addDays(day, 1)) {
        const dow = day.getDay();
        if (!opts.includeWeekends && (dow === 0 || dow === 6)) continue;
        const ws = Math.max(from.getTime(), new Date(day.getFullYear(), day.getMonth(), day.getDate(), sh, sm).getTime());
        const we = Math.min(to.getTime(), new Date(day.getFullYear(), day.getMonth(), day.getDate(), eh, em).getTime());
        let cursor = ws;
        for (const [s, e] of [...busy.filter(([s, e]) => s < we && e > ws), [we, we] as [number, number]]) {
          if (s - cursor >= need) out.push({ start: isoLocal(new Date(cursor)), end: isoLocal(new Date(s)), minutesFree: Math.round((s - cursor) / 60_000) });
          cursor = Math.max(cursor, e);
          if (out.length >= opts.maxResults) break;
        }
      }
      return out;
    });
    return {
      timeZone: this.tz,
      slots,
      ...(slots.length ? {} : { note: `No ${opts.durationMinutes}-minute slot between ${opts.dayStart} and ${opts.dayEnd}${opts.includeWeekends ? "" : " on weekdays"} in that range.` }),
      ...(hidden.length ? { warning: `Couldn't see free/busy for: ${hidden.join(", ")} (they don't share it with you). Slots only account for everyone else.` } : {}),
    };
  }

  // ---------- writes ----------

  /** Builds the doc fields for an event from the AI's input, the way lib/firestore/convert does. */
  private async fieldsFrom(input: EventInput, base: Item | null, home: Home): Promise<{ fields: Record<string, unknown>; merged: Pick<Item, "start" | "end" | "rrule" | "allDay"> }> {
    const f: Record<string, unknown> = {};
    if (input.title !== undefined) {
      if (!input.title.trim()) throw new ToolError("The title can't be empty.");
      f.title = input.title.trim();
    }
    if (input.description !== undefined) f.description = input.description || undefined;
    if (input.location !== undefined) f.location = input.location || undefined;

    const allDay = input.allDay ?? base?.allDay ?? false;
    let start = base?.start ?? null;
    let end = base?.end ?? null;
    if (input.start !== undefined || input.end !== undefined || input.allDay !== undefined) {
      if (input.start !== undefined) start = this.parseTime(input.start, "start");
      if (!start) throw new ToolError("Give a start time.");
      if (input.end !== undefined) end = this.parseTime(input.end, "end");
      else if (input.start !== undefined && base?.start && base.end) end = new Date(start.getTime() + (base.end.getTime() - base.start.getTime())); // moving keeps the length
      if (allDay) {
        // All-day: local midnights, end exclusive (the day after the last day), as the editor stores them.
        const s = this.local(() => startOfDay(start!));
        const lastDay = end ? this.local(() => startOfDay(input.end !== undefined ? end! : addDays(end!, -1))) : s;
        start = s;
        end = this.local(() => addDays(lastDay < s ? s : lastDay, 1));
      } else {
        end ??= new Date(start.getTime() + (input.durationMinutes ?? base?.durationMin ?? 60) * 60_000);
        if (end <= start) throw new ToolError("The end must be after the start.");
      }
      f.start = start;
      f.end = end;
      f.allDay = allDay;
    }

    if (input.eventType !== undefined) {
      if (home.kind === "shared") throw new ToolError("Events shared with friends don't have an event type.");
      if (input.eventType === null || input.eventType === "") {
        f.eventType = null;
        f.color = undefined;
      } else {
        const types = await this.eventTypes();
        const t = types.find((x) => x.name.toLowerCase() === input.eventType!.toLowerCase());
        if (!t) throw new ToolError(`No event type called "${input.eventType}". The user's types: ${types.map((x) => x.name).join(", ") || "(none)"}.`);
        f.eventType = t.name;
        f.color = t.color;
      }
    }

    let rrule = base?.rrule ?? null;
    if (input.recurrence !== undefined) {
      if (!input.recurrence || input.recurrence.toLowerCase() === "none") {
        rrule = null;
        f.recurrence = undefined;
      } else {
        rrule = /^RRULE:/i.test(input.recurrence) ? input.recurrence : `RRULE:${input.recurrence}`;
        try {
          if (parseOptions(rrule).freq === undefined) throw new Error("no FREQ");
        } catch {
          throw new ToolError(`"${input.recurrence}" isn't a valid RRULE. Example: FREQ=WEEKLY;BYDAY=MO,WE or FREQ=DAILY;COUNT=5.`);
        }
        f.recurrence = rrule;
      }
    }
    if (input.reminderMinutes !== undefined) f.reminderMin = input.reminderMinutes === null ? -1 : input.reminderMinutes;
    if (input.showAs !== undefined) f.showAs = input.showAs === "default" ? undefined : input.showAs;
    if (input.priority !== undefined) f.priority = input.priority;
    if (input.dueDate !== undefined) f.dueDate = input.dueDate ? this.local(() => startOfDay(this.parseTime(input.dueDate!, "dueDate"))) : null;
    if (input.durationMinutes !== undefined) f.durationMin = input.durationMinutes;
    if (input.checkbox !== undefined) {
      if (home.kind !== "user") throw new ToolError("Events with other people in them have no checkbox to set, because a tick would count for everyone.");
      if (input.checkbox !== "self" && !start) throw new ToolError('An item with no time always waits for a tick (checkbox "self"). Give it a start time, or leave checkbox out.');
      const box = checkboxFields(input.checkbox);
      f.kind = box.kind;
      f.noCheckbox = box.noCheckbox || undefined;
    }
    return { fields: f, merged: { start, end, rrule, allDay } };
  }

  /**
   * Turns the AI's subtasks into what is stored: minutes after `start`, the start of the event (or of the
   * one day they are for). One that names an `id` of `current`, or has the same title, keeps that id and so its tick.
   */
  private subtasksFrom(input: SubtaskInput[], current: Subtask[], start: Date | null, end: Date | null): Subtask[] {
    const used = new Set<string>();
    const list = input.map((s): Subtask => {
      const title = s.title.trim();
      if (!title) throw new ToolError("A subtask needs a title.");
      if (s.id && !current.some((c) => c.id === s.id)) throw new ToolError(`There is no subtask with id "${s.id}" on this event. Leave \`id\` out for a new one.`);
      const old = current.find((c) => !used.has(c.id) && (s.id ? c.id === s.id : c.title === title && !input.some((x) => x.id === c.id)));
      const id = old?.id ?? newSubtaskId();
      used.add(id);
      if (!s.start) {
        if (s.end) throw new ToolError(`Subtask "${title}" has an end but no start.`);
        return { id, title, note: s.note };
      }
      if (!start) throw new ToolError("The event has no time yet, so its subtasks can't have one either.");
      const startMin = this.minutesInto(s.start, start, end, `Subtask "${title}": start`);
      let endMin = s.end ? this.minutesInto(s.end, start, end, `Subtask "${title}": end`) : startMin + SUBTASK_MIN;
      // "23:30" to "00:15" runs past midnight.
      if (endMin <= startMin && s.end && CLOCK.test(s.end.trim())) endMin += 1440;
      if (endMin <= startMin) throw new ToolError(`Subtask "${title}" must end after it starts.`);
      return { id, title, startMin, endMin, note: s.note };
    });
    return cleanSubtasks(list);
  }

  /** Minutes from the event's start to `v`: a time of day, or a date-time within a day of the event. */
  private minutesInto(v: string, start: Date, end: Date | null, what: string): number {
    if (CLOCK.test(v.trim())) {
      const [h, m] = hm(v.trim(), what);
      return this.local(() => {
        const min = h * 60 + m - minutesOfDay(start);
        // An event over midnight: "01:00" is on its second day.
        return min < 0 && end && clockAfter(start, min + 1440) < end ? min + 1440 : min;
      });
    }
    const at = this.parseTime(v, what);
    if (at.getTime() < start.getTime() - 86_400_000 || at.getTime() > (end ?? start).getTime() + 86_400_000)
      throw new ToolError(`${what} ${v} isn't on the event's day. Use a time of day like "12:00"; on a repeating event that applies to every occurrence.`);
    return this.local(() => clockMinutes(start, at));
  }

  /** One day of a repeating item, by the `occurrence` value that the AI was given for it. */
  private occurrenceOf(item: Item, doc: Doc, home: Home, occurrence: string): Instance {
    const at = this.parseTime(occurrence, "occurrence");
    const { exceptions } = this.read([doc], home, "");
    const inst = this.local(() => expandItems([item], exceptions, addDays(at, -366), addDays(at, 366))).find((i) => i.originalStart?.getTime() === at.getTime());
    if (!inst) throw new ToolError(`"${item.title}" has no occurrence starting ${occurrence}. Use the \`occurrence\` value list_events gives.`);
    return inst;
  }

  /** `overrides` with one day changed, holding the same fields the apps store (updateOccurrence in lib/firestore/items.ts). */
  private overrideDay(doc: Doc, inst: Instance, change: Record<string, unknown>): Record<string, Record<string, unknown>> {
    const overrides = (doc.data.overrides as Record<string, Record<string, unknown>> | undefined) ?? {};
    const key = inst.originalStart!.toISOString();
    const it = inst.item;
    const base = { title: it.title, start: inst.start, end: inst.end, eventType: inst.series.typeId ?? null, color: inst.series.color, description: it.description, location: it.location, showAs: inst.series.showAs, priority: it.priority };
    return { ...overrides, [key]: { ...base, ...overrides[key], ...change } };
  }

  /** Replaces the checklist of an event; with `occurrence`, that of one day of a repeating event. */
  async setSubtasks(id: string, input: SubtaskInput[], occurrence?: string): Promise<Record<string, unknown>> {
    const { home, path, doc, item } = await this.load(id);
    if (home.kind === "group") throw new ToolError("Group events can only be changed in the SyncSpace app.");
    if (item.source?.provider === "google") throw new ToolError("This event comes from Google Calendar, so it can't have subtasks here.");
    const meta = { ...(home.kind === "shared" ? { updatedBy: this.uid } : {}), updatedAt: new Date() };
    if (occurrence) {
      if (!item.rrule) throw new ToolError(`"${item.title}" doesn't repeat; leave out \`occurrence\`.`);
      const inst = this.occurrenceOf(item, doc, home, occurrence);
      const subtasks = this.subtasksFrom(input, inst.item.subtasks ?? [], inst.start, inst.end);
      await this.fs.update(path, { overrides: this.overrideDay(doc, inst, { subtasks: subtasksToDoc(subtasks) }), ...meta });
      return { updated: { id, title: inst.item.title, occurrence: this.fmt(inst.originalStart!), ...(subtasks.length ? this.subtasksOf({ ...inst, item: { ...inst.item, subtasks } }) : { subtasks: [] }) } };
    }
    const subtasks = this.subtasksFrom(input, item.subtasks ?? [], item.start, item.end);
    // As in the apps, a new list for the whole series replaces the ones single days had of their own.
    const overrides = doc.data.overrides as Record<string, Record<string, unknown>> | undefined;
    const own = overrides && Object.values(overrides).some((o) => o?.subtasks !== undefined);
    await this.fs.update(path, {
      subtasks: subtasks.length ? subtasksToDoc(subtasks) : undefined,
      ...(own ? { overrides: Object.fromEntries(Object.entries(overrides).map(([k, o]) => [k, { ...o, subtasks: undefined }])) } : {}),
      ...meta,
    });
    return { updated: await this.eventDetails(id) };
  }

  /** Ticks or unticks one subtask; on a repeating event, for one day. */
  async tickSubtask(id: string, subtaskId: string, done: boolean, occurrence?: string): Promise<Record<string, unknown>> {
    const { home, path, doc, item } = await this.load(id);
    if (home.kind === "group") throw new ToolError("Subtasks of group events can only be ticked in the SyncSpace app.");
    if (item.rrule && !occurrence) throw new ToolError(`"${item.title}" repeats: pass the \`occurrence\` value that list_events gives for the day to tick.`);
    const inst: Instance = item.rrule ? this.occurrenceOf(item, doc, home, occurrence!) : { item, series: item, start: item.start ?? new Date(), end: item.end ?? item.start ?? new Date() };
    const subtask = inst.item.subtasks?.find((s) => s.id === subtaskId);
    if (!subtask) throw new ToolError(`"${item.title}" has no subtask with id "${subtaskId}"${item.rrule ? " on that day" : ""}. list_events and get_event give the ids.`);
    const key = tickKey(inst);
    await this.fs.updateArray(path, ["subtaskTicks", key], subtaskId, done, { ...(home.kind === "shared" ? { updatedBy: this.uid } : {}), updatedAt: new Date() });
    const now = (item.subtaskTicks?.[key] ?? []).filter((x) => x !== subtaskId);
    const series = { ...item, subtaskTicks: { ...item.subtaskTicks, [key]: done ? [...now, subtaskId] : now } };
    const { done: n, total } = progressOf({ ...inst, series });
    return { [done ? "ticked" : "unticked"]: { event: item.title, subtask: subtask.title, ...(inst.originalStart ? { occurrence: this.fmt(inst.originalStart) } : {}) }, subtasksDone: `${n} of ${total}`, ...(done && n === total && home.kind === "user" && checkboxOf(item) !== "none" && !isDone(inst, new Date()) ? { note: "That was the last one. Ask the user whether the event itself is done too (complete_task)." } : {}) };
  }

  /** Keeps subtasks and ticks right when the event under them changes, as the apps do. */
  private subtaskUpkeep(item: Item, next: Pick<Item, "start" | "rrule" | "allDay">): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!item.start || !next.start) return out;
    const [from, to] = [item.start, next.start];
    return this.local(() => {
      // Going to or from all day moves the start to or from midnight; the subtasks keep their time of day.
      if (item.subtasks?.length && next.allDay !== item.allDay) out.subtasks = subtasksToDoc(rebaseSubtasks(item.subtasks, minutesOfDay(to) - minutesOfDay(from)));
      const ticks = item.subtaskTicks;
      if (!ticks || !Object.keys(ticks).length) return out;
      if (item.rrule && next.rrule) {
        if (to.getTime() !== from.getTime()) out.subtaskTicks = moveTicks(ticks, from, to);
      } else if (next.rrule) out.subtaskTicks = { [to.toISOString()]: ticks[ONCE] ?? [] };
      else if (item.rrule) out.subtaskTicks = { [ONCE]: ticks[from.toISOString()] ?? [] };
      return out;
    });
  }

  async createEvent(input: EventInput & { title: string; subtasks?: SubtaskInput[] }, withFriends: string[]): Promise<Record<string, unknown>> {
    const home: Home = withFriends.length ? { kind: "shared" } : { kind: "user" };
    if (!input.start && (withFriends.length || (input.recurrence && input.recurrence.toLowerCase() !== "none"))) throw new ToolError("A shared or repeating item needs a start time.");
    const { fields, merged } = await this.fieldsFrom(input, null, home);
    const now = new Date();
    // Not said: the event type's own setting, else the user's default. Without a time it always waits for a tick.
    const type = fields.eventType ? (await this.eventTypes()).find((t) => t.name === fields.eventType) : undefined;
    const data: Record<string, unknown> = {
      ...checkboxFields(home.kind !== "user" ? "auto" : !merged.start ? "self" : (type?.checkbox ?? (await this.profile()).defaultCheckbox ?? "auto")),
      ...(merged.start ? {} : { start: null, end: null, allDay: false, durationMin: 30 }),
      completed: false,
      priority: 0,
      ...fields,
      ...(home.kind === "user" && !("eventType" in fields) ? { eventType: null } : {}),
      ...(input.subtasks?.length ? { subtasks: subtasksToDoc(this.subtasksFrom(input.subtasks, [], merged.start, merged.end)) } : {}),
      createdBy: this.uid,
      createdAt: now,
      updatedAt: now,
    };
    if (home.kind === "shared") {
      const friends = await this.friends();
      const bad = withFriends.filter((u) => !friends.some((f) => f.uid === u));
      if (bad.length) throw new ToolError(`Not your friend(s): ${bad.join(", ")}. Call list_friends for ids.`);
      const others = [...new Set(withFriends.filter((u) => u !== this.uid))];
      if (others.length > 1) throw new ToolError("An event can be shared with one friend only. For more people, use a group.");
      Object.assign(data, { eventType: null, owner: this.uid, ownerName: (await this.profile()).name, participants: [this.uid, ...others], sharedWith: others });
    }
    const docId = await this.fs.create(home.kind === "shared" ? "sharedEvents" : `users/${this.uid}/events`, data);
    const warning = await this.afterChange([merged]);
    return { created: await this.eventDetails(makeId(home, docId)), ...(warning ? { warning } : {}) };
  }

  /** Ticks or unticks an item; for a repeating one, one occurrence. */
  async setCompleted(id: string, completed: boolean, occurrence?: string): Promise<Record<string, unknown>> {
    const { home, path, doc, item } = await this.load(id);
    if (home.kind !== "user") throw new ToolError("Only the user's own items can be ticked; events with other people in them complete by themselves when they end.");
    if (checkboxOf(item) === "none") throw new ToolError(`"${item.title}" has no checkbox. Set its checkbox to "self" or "auto" first.`);
    const now = new Date();
    if (item.rrule) {
      if (!occurrence) throw new ToolError(`"${item.title}" repeats: pass the \`occurrence\` value that list_events or list_tasks gives for the one to mark.`);
      const inst = this.occurrenceOf(item, doc, home, occurrence);
      // Ticked through MCP = done by the assistant; unticking clears who did it.
      await this.fs.update(path, { overrides: this.overrideDay(doc, inst, { completed, completedBy: completed ? "assistant" : undefined }), updatedAt: now });
      return { [completed ? "completed" : "reopened"]: { id, title: inst.item.title, occurrence: this.fmt(inst.originalStart!, item.allDay) } };
    }
    // Reopening something that ticked itself off means it now waits for a tick.
    const reopen = !completed && !item.completed && autoCompletes(item) && !!item.end && item.end <= now;
    await this.fs.update(path, { ...(reopen ? { kind: "task" } : { completed, completedAt: completed ? now : null, completedBy: completed ? "assistant" : undefined }), updatedAt: now });
    return { updated: await this.eventDetails(id) };
  }

  async updateEvent(id: string, input: EventInput): Promise<Record<string, unknown>> {
    const { home, path, item } = await this.load(id);
    if (home.kind === "group") throw new ToolError("Group events can only be changed in the SyncSpace app.");
    const { fields, merged } = await this.fieldsFrom(input, item, home);
    if (!Object.keys(fields).length) throw new ToolError("Nothing to change: pass at least one field.");
    await this.fs.update(path, { ...fields, ...this.subtaskUpkeep(item, merged), ...(home.kind === "shared" ? { updatedBy: this.uid } : {}), updatedAt: new Date() });
    const warning = await this.afterChange([item, merged]);
    return { updated: await this.eventDetails(id), ...(warning ? { warning } : {}) };
  }

  async deleteEvent(id: string, occurrence?: string): Promise<Record<string, unknown>> {
    const { home, path, item } = await this.load(id);
    if (home.kind === "group") throw new ToolError("Group events can only be deleted in the SyncSpace app.");
    if (occurrence) {
      if (!item.rrule) throw new ToolError(`"${item.title}" doesn't repeat; delete it without \`occurrence\`.`);
      const at = this.parseTime(occurrence, "occurrence");
      const valid = this.local(() => expandItems([item], new Map(), addDays(at, -1), addDays(at, 1))).some((i) => i.originalStart?.getTime() === at.getTime());
      if (!valid) throw new ToolError(`"${item.title}" has no occurrence starting ${occurrence}. Use the \`occurrence\` value list_events gives.`);
      await this.fs.update(path, { exdates: [...item.exdates, at], ...(home.kind === "shared" ? { updatedBy: this.uid } : {}), updatedAt: new Date() });
      const warning = await this.afterChange([{ start: at, end: new Date(at.getTime() + 86_400_000), rrule: null }]);
      return { skipped: { id, title: item.title, occurrence: this.fmt(at, item.allDay) }, ...(warning ? { warning } : {}) };
    }
    await this.fs.delete(path);
    const warning = await this.afterChange([item]);
    return { deleted: { id, title: item.title, ...(item.rrule ? { note: "The whole repeating series was deleted." } : {}) }, ...(warning ? { warning } : {}) };
  }

  // ---------- shared free/busy copies ----------

  /** Months whose shared copies may change when this item changes (as in lib/firestore/items.ts). */
  private affectedMonths(item: Pick<Item, "start" | "end" | "rrule">): string[] {
    if (!item.start) return [];
    return this.local(() => {
      const start = item.start!;
      const end = item.end ?? addDays(start, 1);
      if (!item.rrule) return monthsBetween(start, end);
      const now = new Date();
      const horizon = addMonths(now, 6);
      let until: Date | null = null;
      try {
        until = parseOptions(item.rrule).until ?? null;
      } catch {
        /* open-ended */
      }
      const from = start > addMonths(now, -1) ? start : addMonths(now, -1);
      const to = until && until < horizon ? until : horizon;
      return from < to ? monthsBetween(from, to) : [];
    });
  }

  /** Rebuilds the shared copies after a change. Returns a warning instead of failing the tool. */
  private async afterChange(items: Pick<Item, "start" | "end" | "rrule">[]): Promise<string | null> {
    const months = [...new Set(items.flatMap((i) => this.affectedMonths(i)))];
    try {
      for (const m of months) await this.rebuildSharedMonth(m);
      return null;
    } catch (e) {
      console.warn("[SyncSpace MCP] shared copy rebuild failed", e);
      return "Saved, but friends may see the old free/busy until the SyncSpace app next syncs.";
    }
  }

  /** Same output as rebuildSharedMonth in lib/firestore/shared.ts (and the phone's buildSharedMonthDocs). */
  private async rebuildSharedMonth(key: string): Promise<void> {
    const [y, mo] = key.split("-").map(Number);
    const [start, end] = this.local(() => [new Date(y, mo - 1, 1), new Date(y, mo, 1)]);
    const [types, groups, mine, shared] = await Promise.all([this.eventTypes(), this.groups(), this.rangeDocs(`users/${this.uid}/events`, start, end), this.sharedDocs()]);
    const groupDocs = await Promise.all(groups.map((g) => this.rangeDocs(`groups/${g.id}/events`, start, end).catch(() => [] as Doc[])));
    const typeBusy = new Map(types.map((t) => [t.name, t.countsAsBusy]));
    const typeColors = new Map(types.map((t) => [t.name, t.color]));
    const lists = {
      mine: this.read(mine, { kind: "user" }, ""),
      shared: this.read(shared, { kind: "shared" }, ""),
      groups: groups.map((g, i) => this.read(groupDocs[i], { kind: "group", gid: g.id }, "")),
    };
    const { blocks, events } = this.local(() => {
      const blocks: { s: Date; e: Date }[] = [];
      const events: { s: Date; e: Date; title: string; allDay: boolean; free: boolean; color?: string; description?: string; location?: string; link?: { sharedId: string; with: string[] } }[] = [];
      const add = (inst: Instance, busy: boolean, color?: string, friendShared = false) => {
        if (busy) blocks.push({ s: inst.start, e: inst.end });
        const id = inst.series.id;
        const link = friendShared ? { sharedId: id, with: (inst.series.participants ?? []).map((p) => sharedMark(id, p)) } : undefined;
        events.push({ s: inst.start, e: inst.end, title: inst.item.title, allDay: inst.item.allDay, free: !busy, color, description: inst.item.description?.slice(0, DESC_MAX), location: inst.item.location, link });
      };
      for (const inst of expandItems(lists.mine.items, lists.mine.exceptions, start, end)) {
        const { typeId, color } = inst.item;
        add(inst, countsAsBusy(inst.item, typeBusy), (typeId && typeColors.get(typeId)) || (color ? normalizeColor(color) : undefined));
      }
      lists.groups.forEach((l, i) => {
        for (const inst of expandItems(l.items, l.exceptions, start, end)) add(inst, countsAsBusy(inst.item, typeBusy), groups[i].color);
      });
      for (const inst of expandItems(lists.shared.items, lists.shared.exceptions, start, end)) add(inst, inst.item.showAs !== "free", undefined, true);
      return { blocks, events };
    });
    const now = new Date();
    const col = `users/${this.uid}/shared`;
    await this.fs.setAll([
      { path: `${col}/${key}_busy`, data: { month: key, updatedAt: now, level: "busy", blocks: mergeBlocks(blocks) } },
      { path: `${col}/${key}_titles`, data: { month: key, updatedAt: now, level: "titles", events: events.map((e) => ({ s: e.s, e: e.e, title: e.title, allDay: e.allDay, free: e.free, ...(e.color ? { color: e.color } : {}), ...(e.link ?? {}) })) } },
      {
        path: `${col}/${key}_full`,
        data: { month: key, updatedAt: now, level: "full", events: events.map((e) => ({ s: e.s, e: e.e, title: e.title, allDay: e.allDay, free: e.free, ...(e.color ? { color: e.color } : {}), ...(e.description ? { description: e.description } : {}), ...(e.location ? { location: e.location } : {}), ...(e.link ?? {}) })) },
      },
    ]);
  }
}

// ---------- helpers ----------

function docPath(uid: string, home: Home, docId: string): string {
  return home.kind === "user" ? `users/${uid}/events/${docId}` : home.kind === "shared" ? `sharedEvents/${docId}` : `groups/${home.gid}/events/${docId}`;
}

/** Same rule as countsAsBusy in lib/firestore/shared.ts. */
function countsAsBusy(item: Item, typeBusy: Map<string, boolean>): boolean {
  if (item.showAs) return item.showAs === "busy";
  if (item.typeId && typeBusy.has(item.typeId)) return typeBusy.get(item.typeId)!;
  return true;
}

function mergeBlocks(blocks: { s: Date; e: Date }[]): { s: Date; e: Date }[] {
  const out: { s: Date; e: Date }[] = [];
  for (const b of [...blocks].sort((a, c) => a.s.getTime() - c.s.getTime())) {
    const last = out[out.length - 1];
    if (last && b.s <= last.e) {
      if (b.e > last.e) last.e = b.e;
    } else out.push({ s: new Date(b.s), e: new Date(b.e) });
  }
  return out;
}

function addDaysTz(cal: Calendar, d: Date, n: number): Date {
  return cal.local(() => addDays(d, n));
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function hm(v: string, what: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  if (!m || +m[1] > 24 || +m[2] > 59) throw new ToolError(`${what} must look like 09:00.`);
  return [+m[1], +m[2]];
}

/** "Monday 2026-12-14 15:04 (+11:00)" style context for the AI. */
export function nowContext(tz: string): { now: string; today: string; weekday: string } {
  return inTz(tz, () => {
    const d = new Date();
    return { now: isoLocal(d), today: dateLocal(d), weekday: WEEKDAY[d.getDay()] };
  });
}
