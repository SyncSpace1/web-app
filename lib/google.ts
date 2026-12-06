// One-way Google Calendar import. Writes the same documents as the phone's
// google_sync_service.dart (same doc ids too), so importing from either client
// updates the same events instead of duplicating them.
import { GoogleAuthProvider, linkWithPopup, reauthenticateWithPopup, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDocs,
  query,
  setDoc,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  type WriteBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { addMonths, monthsBetween } from "./dates";
import { scheduleSharedRebuild } from "./firestore/shared";
import { cleanTypeName, normalizeColor } from "./firestore/eventTypes";

const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

export async function getGoogleCalendarToken(user: User): Promise<string> {
  const provider = new GoogleAuthProvider();
  provider.addScope(SCOPE);
  const hasGoogle = user.providerData.some((p) => p.providerId === "google.com");
  const result = hasGoogle ? await reauthenticateWithPopup(user, provider) : await linkWithPopup(user, provider);
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!token) throw new Error("Google didn't return calendar access. Please try again.");
  return token;
}

export interface GoogleCalendar {
  id: string;
  summary: string;
  primary: boolean;
  backgroundColor?: string;
  timeZone?: string;
  accessRole?: string;
  selected: boolean;
}

async function gfetch<T>(token: string, url: string): Promise<T> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google Calendar error ${r.status}`);
  return r.json() as Promise<T>;
}

export async function listGoogleCalendars(token: string): Promise<GoogleCalendar[]> {
  const out: GoogleCalendar[] = [];
  let pageToken: string | undefined;
  do {
    const data = await gfetch<{ items?: Record<string, unknown>[]; nextPageToken?: string }>(
      token,
      `https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250${pageToken ? `&pageToken=${pageToken}` : ""}`,
    );
    for (const c of data.items ?? []) {
      out.push({
        id: c.id as string,
        summary: (c.summaryOverride as string) || (c.summary as string) || "Calendar",
        primary: !!c.primary,
        backgroundColor: c.backgroundColor as string | undefined,
        timeZone: c.timeZone as string | undefined,
        accessRole: c.accessRole as string | undefined,
        selected: c.selected === true,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out.sort((a, b) => Number(b.primary) - Number(a.primary));
}

/** Suggested event-type name: never an email address (SPEC §4.2b). */
export function suggestedTypeName(c: GoogleCalendar): string {
  if (c.primary || c.summary.includes("@")) return "Personal";
  return c.summary;
}

// ---- time zone helpers ----
function tzOffsetMs(instant: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - instant;
}
function zonedToDate(y: number, mo: number, d: number, h: number, mi: number, s: number, tz?: string): Date {
  if (!tz) return new Date(y, mo, d, h, mi, s);
  try {
    const guess = Date.UTC(y, mo, d, h, mi, s);
    return new Date(guess - tzOffsetMs(guess - tzOffsetMs(guess, tz), tz));
  } catch {
    return new Date(y, mo, d, h, mi, s);
  }
}
/** Parses ICS date values such as 20250101, 20250101T090000 or 20250101T090000Z. */
function parseIcsDate(v: string, tz?: string): Date | null {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", z] = m;
  if (z) return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  if (!m[4]) return new Date(+y, +mo - 1, +d);
  return zonedToDate(+y, +mo - 1, +d, +h, +mi, +s, tz);
}

interface GEventTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}
interface GEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GEventTime;
  end?: GEventTime;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GEventTime;
}

function parseTime(t?: GEventTime): { date: Date; allDay: boolean } | null {
  if (!t) return null;
  if (t.dateTime) return { date: new Date(t.dateTime), allDay: false };
  if (t.date) {
    const [y, m, d] = t.date.split("-").map(Number);
    return { date: new Date(y, m - 1, d), allDay: true };
  }
  return null;
}

function docIdFor(calendarId: string, eventId: string): string {
  return `${calendarId}_${eventId}`.replace(/\//g, "_").slice(0, 1400);
}

export interface ImportSelection {
  calendar: GoogleCalendar;
  typeName: string;
}

export interface ImportResult {
  calendars: number;
  events: number;
  removed: number;
}

class BatchWriter {
  private b: WriteBatch = writeBatch(db());
  private n = 0;
  async add(fn: (b: WriteBatch) => void) {
    fn(this.b);
    if (++this.n >= 400) await this.flush();
  }
  async flush() {
    if (this.n === 0) return;
    await this.b.commit();
    this.b = writeBatch(db());
    this.n = 0;
  }
}

export async function importGoogleCalendars(
  uid: string,
  token: string,
  selections: ImportSelection[],
  onProgress?: (msg: string) => void,
): Promise<ImportResult> {
  const now = new Date();
  const timeMin = addMonths(now, -12);
  const timeMax = addMonths(now, 12);
  const itemsCol = collection(db(), "users", uid, "events");
  const calCol = collection(db(), "users", uid, "googleCalendars");
  const typesCol = collection(db(), "users", uid, "eventTypes");
  const typesSnap = await getDocs(typesCol);
  const typeColors = new Map(typesSnap.docs.map((d) => [d.id, normalizeColor(d.data().color)]));
  const writer = new BatchWriter();
  let events = 0;
  let removed = 0;

  for (const { calendar, typeName } of selections) {
    onProgress?.(`Importing ${typeName}…`);
    // Event type = doc named after the calendar; keep its colour if it already exists.
    const eventType = cleanTypeName(typeName) || "Personal";
    let color = typeColors.get(eventType);
    if (!color) {
      color = normalizeColor(calendar.backgroundColor);
      await setDoc(doc(typesCol, eventType), { name: eventType, color }, { merge: true });
      typeColors.set(eventType, color);
    }

    // Fetch master events and instance exceptions.
    const all: GEvent[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: "false",
        showDeleted: "false",
        maxResults: "2500",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const data = await gfetch<{ items?: GEvent[]; nextPageToken?: string }>(
        token,
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.id)}/events?${params}`,
      );
      all.push(...(data.items ?? []));
      pageToken = data.nextPageToken;
    } while (pageToken);

    const existing = await getDocs(query(itemsCol, where("googleCalendarId", "==", calendar.id)));
    const existingIds = new Set(existing.docs.map((d) => d.id));
    const seen = new Set<string>();
    const masters = new Map<string, { id: string; exdates: Date[]; overrides: Record<string, unknown> }>();

    for (const e of all) {
      if (e.recurringEventId || e.status === "cancelled") continue;
      const s = parseTime(e.start);
      if (!s) continue;
      const en = parseTime(e.end);
      const end = en?.date ?? new Date(s.date.getTime() + 3600_000);
      const id = docIdFor(calendar.id, e.id);
      let rrule: string | null = null;
      const exdates: Date[] = [];
      for (const line of e.recurrence ?? []) {
        if (/^RRULE:/i.test(line)) rrule = line;
        else if (/^EXDATE/i.test(line)) {
          const [head, values] = line.split(":");
          const tz = head.match(/TZID=([^;:]+)/)?.[1];
          values?.split(",").forEach((v) => {
            const d = parseIcsDate(v.trim(), tz);
            if (d) exdates.push(d);
          });
        }
      }
      masters.set(e.id, { id, exdates, overrides: {} });
      seen.add(id);
      const data: Record<string, unknown> = {
        kind: "event",
        title: e.summary || "(no title)",
        start: Timestamp.fromDate(s.date),
        end: Timestamp.fromDate(end),
        allDay: s.allDay,
        eventType,
        color,
        googleEventId: e.id,
        googleCalendarId: calendar.id,
        // Re-imports merge into the same doc, so createdAt is only set once.
        importedAt: serverTimestamp(),
      };
      if (rrule) data.recurrence = rrule;
      if (exdates.length) data.exdates = exdates.map((d) => Timestamp.fromDate(d));
      if (e.description) data.description = e.description;
      if (e.location) data.location = e.location;
      if (!existingIds.has(id)) data.createdAt = serverTimestamp();
      await writer.add((b) => b.set(doc(itemsCol, id), data, { merge: true }));
      events++;
    }

    // Per-instance changes become exceptions (moved/renamed) or exdates (cancelled).
    for (const e of all) {
      if (!e.recurringEventId) continue;
      const master = masters.get(e.recurringEventId);
      const orig = parseTime(e.originalStartTime);
      if (!master || !orig) continue;
      if (e.status === "cancelled") {
        master.exdates.push(orig.date);
        continue;
      }
      const s = parseTime(e.start);
      const en = parseTime(e.end);
      if (!s) continue;
      // The phone replaces the whole occurrence with its override, so store every shown field.
      const ex: Record<string, unknown> = {
        title: e.summary || "(no title)",
        start: Timestamp.fromDate(s.date),
        end: Timestamp.fromDate(en?.date ?? new Date(s.date.getTime() + 3600_000)),
        eventType,
        color,
      };
      if (e.description) ex.description = e.description;
      if (e.location) ex.location = e.location;
      master.overrides[orig.date.toISOString()] = ex;
    }
    for (const m of masters.values()) {
      const patch: Record<string, unknown> = {};
      if (m.exdates.length) patch.exdates = m.exdates.map((d) => Timestamp.fromDate(d));
      if (Object.keys(m.overrides).length) patch.overrides = m.overrides;
      if (Object.keys(patch).length) await writer.add((b) => b.set(doc(itemsCol, m.id), patch, { merge: true }));
    }

    // Remove events that were deleted in Google (only within the imported window).
    for (const d of existing.docs) {
      if (seen.has(d.id)) continue;
      const start = (d.data().start as Timestamp | null)?.toDate();
      if (d.data().recurrence || (start && start >= timeMin && start <= timeMax)) {
        await writer.add((b) => b.delete(d.ref));
        removed++;
      }
    }

    const calDocId = calendar.id.replace(/[/\s]/g, "_");
    await writer.add((b) =>
      b.set(
        doc(calCol, calDocId),
        {
          id: calendar.id,
          summary: calendar.summary,
          timeZone: calendar.timeZone ?? null,
          accessRole: calendar.accessRole ?? null,
          selected: true,
          eventType,
          importedAt: serverTimestamp(),
        },
        { merge: true },
      ),
    );
  }
  await writer.flush();
  scheduleSharedRebuild(uid, monthsBetween(addMonths(now, -1), addMonths(now, 12)));
  return { calendars: selections.length, events, removed };
}
