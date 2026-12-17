// Small date helpers. All calendar math is done in the browser's local time.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

export function addMinutes(d: Date, n: number): Date {
  return new Date(d.getTime() + n * MIN);
}

export function addMonths(d: Date, n: number): Date {
  const r = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
  r.setDate(Math.min(d.getDate(), last));
  return r;
}

export function startOfWeek(d: Date, weekStartsOn = 1): Date {
  const s = startOfDay(d);
  const diff = (s.getDay() - weekStartsOn + 7) % 7;
  return addDays(s, -diff);
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseDayKey(k: string): Date {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Month keys (yyyy-mm) touched by [start, end). */
export function monthsBetween(start: Date, end: Date): string[] {
  const out: string[] = [];
  let m = startOfMonth(start);
  const last = startOfMonth(new Date(Math.max(start.getTime(), end.getTime() - 1)));
  while (m <= last) {
    out.push(monthKey(m));
    m = new Date(m.getFullYear(), m.getMonth() + 1, 1);
  }
  return out;
}

export function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

export function atMinutes(day: Date, minutes: number): Date {
  const s = startOfDay(day);
  return new Date(s.getFullYear(), s.getMonth(), s.getDate(), 0, minutes);
}

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

const locale12 = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? false;
let hour12 = locale12;
const timeFmts = [false, true].map((h12) => new Intl.DateTimeFormat(undefined, h12 ? { hour: "numeric", minute: "2-digit", hour12: true } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
const hourFmt12 = new Intl.DateTimeFormat(undefined, { hour: "numeric", hour12: true });

/** The time format picked in Settings; unset follows the browser. Set by AuthProvider before anything renders. */
export function setTimeFormat(f: "12" | "24" | undefined): void {
  hour12 = f ? f === "12" : locale12;
}

/** "3:05 PM" or "15:05". */
export function fmtTime(d: Date): string {
  return timeFmts[hour12 ? 1 : 0].format(d);
}

/** An hour on the calendar's side: "3 PM" or "15:00". */
export function fmtHour(h: number): string {
  return hour12 ? hourFmt12.format(new Date(2000, 0, 1, h)) : `${String(h).padStart(2, "0")}:00`;
}

/**
 * A typed time as minutes since midnight, or null if it isn't one: "9", "9:05", "905", "9.30 pm",
 * "21:30". With no am/pm on the 12-hour clock, it stays in the half of the day `near` is in.
 */
export function parseTimeText(text: string, near: number): number | null {
  const m = /^\s*(\d{1,2})(?:\s*[:.h]?\s*(\d{2}))?\s*([ap])?\.?\s*(?:m\.?)?\s*$/i.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase();
  if (h > 23 || min > 59 || (half && (h < 1 || h > 12))) return null;
  if (half) h = (h % 12) + (half === "p" ? 12 : 0);
  else if (hour12 && h >= 1 && h <= 12) h = (h % 12) + (near >= 720 ? 12 : 0);
  return h * 60 + min;
}

/** Minutes since midnight as a time, for pickers. */
export const fmtMinutes = (min: number): string => fmtTime(new Date(2000, 0, 1, 0, min));

export function fmtRange(s: Date, e: Date, allDay = false): string {
  if (allDay) {
    const last = addDays(e, -1);
    if (sameDay(s, last) || last < s) return fmtDate(s, { weekday: "short", month: "short", day: "numeric" });
    return `${fmtDate(s, { month: "short", day: "numeric" })} – ${fmtDate(last, { month: "short", day: "numeric" })}`;
  }
  if (sameDay(s, e)) return `${fmtDate(s, { weekday: "short", month: "short", day: "numeric" })} · ${fmtTime(s)} – ${fmtTime(e)}`;
  return `${fmtDate(s, { month: "short", day: "numeric" })} ${fmtTime(s)} – ${fmtDate(e, { month: "short", day: "numeric" })} ${fmtTime(e)}`;
}

export function fmtDate(d: Date, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, opts).format(d);
}

export function fmtDuration(min: number): string {
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Value for <input type="datetime-local">. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function toDateInput(d: Date): string {
  return dayKey(d);
}

export function fromLocalInput(v: string): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

export function fromDateInput(v: string): Date | null {
  if (!v) return null;
  return parseDayKey(v);
}

export function snapMinutes(min: number, step = 15): number {
  return Math.round(min / step) * step;
}

// ---- time zones ----
/** Offset (ms) of `tz` from UTC at `instant`. */
export function tzOffsetMs(instant: number, tz: string): number {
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

/** The instant at which the wall clock in `tz` reads y-mo-d h:mi:s (`mo` is 0-based). */
export function zonedToDate(y: number, mo: number, d: number, h: number, mi: number, s: number, tz?: string): Date {
  if (!tz) return new Date(y, mo, d, h, mi, s);
  try {
    const guess = Date.UTC(y, mo, d, h, mi, s);
    return new Date(guess - tzOffsetMs(guess - tzOffsetMs(guess, tz), tz));
  } catch {
    return new Date(y, mo, d, h, mi, s);
  }
}

/** A Date whose *local* fields show what the clock in `tz` reads at `instant` (for editing in that zone). */
export function wallInZone(instant: Date, tz: string): Date {
  if (!tz || tz === localTimeZone()) return instant;
  try {
    const t = new Date(instant.getTime() + tzOffsetMs(instant.getTime(), tz));
    return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds());
  } catch {
    return instant;
  }
}

/** Inverse of wallInZone: local fields of `wall` are a clock reading in `tz`. */
export function instantFromWall(wall: Date, tz: string): Date {
  if (!tz || tz === localTimeZone()) return wall;
  return zonedToDate(wall.getFullYear(), wall.getMonth(), wall.getDate(), wall.getHours(), wall.getMinutes(), wall.getSeconds(), tz);
}

/** All IANA zones the browser knows, with the user's own zone first. */
export function timeZoneList(extra?: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    /* older browser */
  }
  const first = [localTimeZone(), extra].filter((z): z is string => !!z);
  if (!all.includes("UTC")) all = [...all, "UTC"];
  return [...new Set([...first, ...all])];
}

/** "GMT+1" style short name of `tz` at `instant`. */
export function tzShortName(tz: string, instant: Date): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? tz;
  } catch {
    return tz;
  }
}
