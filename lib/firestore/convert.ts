import { deleteField, Timestamp, type DocumentData } from "firebase/firestore";
import { AGENT_STATUSES, type AgentInfo, type AgentStatus, type Item, type ItemException, type Visibility } from "../types";
import { localTimeZone } from "../dates";
import { subtasksFromDoc, subtasksToDoc, ticksFromDoc } from "../subtasks";

/** Accepts Timestamp, Date, ISO string or epoch millis (legacy docs) and returns a Date. */
export function toDate(v: unknown): Date | null {
  if (v == null) return null;
  if (v instanceof Timestamp) return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === "object" && v && "seconds" in v) {
    return new Date((v as { seconds: number }).seconds * 1000);
  }
  return null;
}

export function ts(d: Date | null | undefined): Timestamp | null {
  return d ? Timestamp.fromDate(d) : null;
}

const LEVELS: Visibility[] = ["none", "busy", "titles", "full"];
export function asVisibility(v: unknown, fallback: Visibility = "busy"): Visibility {
  return LEVELS.includes(v as Visibility) ? (v as Visibility) : fallback;
}

export function itemFromDoc(id: string, d: DocumentData): Item {
  return {
    id,
    kind: d.kind === "task" ? "task" : "event",
    noCheckbox: d.noCheckbox === true || undefined,
    title: d.title ?? "(untitled)",
    description: d.description ?? undefined,
    location: d.location ?? undefined,
    start: toDate(d.start),
    end: toDate(d.end),
    allDay: !!d.allDay,
    timeZone: d.timeZone ?? localTimeZone(),
    durationMin: typeof d.durationMin === "number" ? d.durationMin : undefined,
    dueDate: toDate(d.dueDate),
    priority: typeof d.priority === "number" ? d.priority : 0,
    completed: !!d.completed,
    completedAt: toDate(d.completedAt),
    completedBy: d.completedBy === "assistant" ? "assistant" : d.completedBy === "me" ? "me" : undefined,
    agent: agentFromDoc(d),
    typeId: (d.eventType as string) || null,
    color: typeof d.color === "string" ? d.color : undefined,
    rrule: (d.recurrence as string) || null,
    exdates: Array.isArray(d.exdates) ? (d.exdates.map(toDate).filter(Boolean) as Date[]) : [],
    recurrenceEnd: toDate(d.recurrenceEnd),
    reminders: typeof d.reminderMin === "number" ? (d.reminderMin < 0 ? [] : [d.reminderMin]) : undefined,
    showAs: d.showAs === "busy" || d.showAs === "free" ? d.showAs : undefined,
    groupId: d.groupId ?? null,
    createdBy: d.createdBy ?? undefined,
    subtasks: subtasksFromDoc(d.subtasks),
    subtaskTicks: ticksFromDoc(d.subtaskTicks),
    sharedWith: Array.isArray(d.sharedWith) ? (d.sharedWith as string[]) : undefined,
    participants: Array.isArray(d.participants) ? (d.participants as string[]) : undefined,
    sharedOwner: typeof d.owner === "string" ? d.owner : undefined,
    sharedOwnerName: typeof d.ownerName === "string" ? d.ownerName : undefined,
    source: d.googleEventId
      ? { provider: "google", externalId: d.googleEventId, calendarId: d.googleCalendarId ?? undefined }
      : undefined,
    createdAt: toDate(d.createdAt) ?? undefined,
    updatedAt: toDate(d.updatedAt) ?? undefined,
  };
}

/**
 * Serializes an item into the phone app's document shape. `typeColor` is the
 * colour of the item's event type, copied onto the doc as the phone expects.
 */
export function itemToDoc(item: Partial<Item>, mode: "create" | "update" = "update", typeColor?: string): DocumentData {
  const out: DocumentData = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined) out[k] = v;
  };
  put("kind", item.kind);
  if ("noCheckbox" in item && (item.noCheckbox || mode === "update")) out.noCheckbox = item.noCheckbox || deleteField();
  put("title", item.title);
  if ("description" in item) out.description = item.description || (mode === "update" ? deleteField() : undefined);
  if ("location" in item) out.location = item.location || (mode === "update" ? deleteField() : undefined);
  for (const k of ["description", "location"]) if (out[k] === undefined) delete out[k];
  // start/end are always written (null for unscheduled tasks) so tasks can be queried.
  if ("start" in item) out.start = ts(item.start ?? null);
  if ("end" in item) out.end = ts(item.end ?? null);
  put("allDay", item.allDay);
  put("durationMin", item.durationMin);
  if ("dueDate" in item) out.dueDate = ts(item.dueDate ?? null);
  put("priority", item.priority);
  put("completed", item.completed);
  // Ticking in an app records it as mine: an update that sets `completed` clears "assistant".
  if ("completedBy" in item || ("completed" in item && mode === "update")) {
    if (item.completedBy === "assistant") out.completedBy = "assistant";
    else if (mode === "update") out.completedBy = deleteField();
  }
  if ("completedAt" in item) out.completedAt = ts(item.completedAt ?? null);
  if ("typeId" in item) {
    out.eventType = item.typeId ?? null;
    if (typeColor) out.color = typeColor;
    else if (!item.typeId && mode === "update") out.color = deleteField();
  }
  if ("rrule" in item) out.recurrence = item.rrule ? withPrefix(item.rrule) : mode === "update" ? deleteField() : undefined;
  if (out.recurrence === undefined) delete out.recurrence;
  if (item.exdates) out.exdates = item.exdates.map((d) => Timestamp.fromDate(d));
  if ("recurrenceEnd" in item) out.recurrenceEnd = ts(item.recurrenceEnd ?? null);
  if ("reminders" in item) {
    if (item.reminders) out.reminderMin = item.reminders.length ? item.reminders[0] : -1;
    else if (mode === "update") out.reminderMin = deleteField(); // back to the default
  }
  if ("showAs" in item) {
    if (item.showAs) out.showAs = item.showAs;
    else if (mode === "update") out.showAs = deleteField(); // back to "follow type"
  }
  if ("groupId" in item && item.groupId) out.groupId = item.groupId;
  if ("sharedWith" in item) {
    if (item.sharedWith?.length) out.sharedWith = item.sharedWith;
    else if (mode === "update") out.sharedWith = deleteField();
  }
  if ("subtasks" in item) {
    if (item.subtasks?.length) out.subtasks = subtasksToDoc(item.subtasks);
    else if (mode === "update") out.subtasks = deleteField();
  }
  if (item.subtaskTicks && (mode === "update" || Object.keys(item.subtaskTicks).length)) out.subtaskTicks = item.subtaskTicks;
  put("createdBy", item.createdBy);
  return out;
}

const withPrefix = (rrule: string) => (/^RRULE:/i.test(rrule) ? rrule : `RRULE:${rrule}`);

/** `overrides` map on a series doc → exceptions keyed by the web's occurrence key. */
export function exceptionsFromDoc(d: DocumentData, keyFor: (originalStart: Date) => string): Map<string, ItemException> {
  const out = new Map<string, ItemException>();
  const raw = d.overrides;
  if (!raw || typeof raw !== "object") return out;
  for (const [iso, v] of Object.entries(raw as Record<string, DocumentData>)) {
    const orig = toDate(iso);
    if (!orig || !v || typeof v !== "object") continue;
    const key = keyFor(orig);
    out.set(key, exceptionFromDoc(key, v));
  }
  return out;
}

export function exceptionFromDoc(key: string, d: DocumentData): ItemException {
  return {
    key,
    start: toDate(d.start) ?? undefined,
    end: toDate(d.end) ?? undefined,
    title: d.title ?? undefined,
    description: d.description ?? undefined,
    location: d.location ?? undefined,
    completed: typeof d.completed === "boolean" ? d.completed : undefined,
    completedBy: d.completedBy === "assistant" ? "assistant" : undefined,
    priority: typeof d.priority === "number" ? d.priority : undefined,
    subtasks: subtasksFromDoc(d.subtasks),
  };
}

const AGENT_STATUS_SET = new Set<string>(AGENT_STATUSES);

/** The assistant's fields of a users/{uid}/agentEvents doc; undefined on any other doc. */
export function agentFromDoc(d: DocumentData): AgentInfo | undefined {
  if (typeof d.status !== "string" || !AGENT_STATUS_SET.has(d.status)) return undefined;
  const notes = Array.isArray(d.notes)
    ? (d.notes as DocumentData[])
        .map((n) => ({ at: toDate(n?.at), text: typeof n?.text === "string" ? n.text : "" }))
        .filter((n): n is { at: Date; text: string } => !!n.at && !!n.text)
    : [];
  return {
    status: d.status as AgentStatus,
    brief: typeof d.brief === "string" ? d.brief : "",
    notes,
    summary: typeof d.summary === "string" && d.summary ? d.summary : undefined,
  };
}
