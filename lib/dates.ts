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

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const hourFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric" });

export function fmtTime(d: Date): string {
  return timeFmt.format(d);
}

/** 24-hour "HH:mm", used on event tiles like the phone. */
export function fmtHm(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function fmtHour(h: number): string {
  return hourFmt.format(new Date(2000, 0, 1, h));
}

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
