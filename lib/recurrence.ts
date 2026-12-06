// RRULE helpers. Recurrences are expanded in local wall-clock time so a 9:00
// weekly event stays at 9:00 across daylight-saving changes.
import { RRule, Weekday, type Options } from "rrule";
import { addDays, MIN } from "./dates";

/** Far-future sentinel stored as `recurrenceEnd` for open-ended series. */
export const FOREVER = new Date(Date.UTC(9999, 11, 31));

function toFake(d: Date): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
}
function fromFake(f: Date): Date {
  return new Date(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), f.getUTCHours(), f.getUTCMinutes(), f.getUTCSeconds());
}

export function stripPrefix(rrule: string): string {
  return rrule.replace(/^RRULE:/i, "").trim();
}

export function parseOptions(rrule: string): Partial<Options> {
  return RRule.parseString(stripPrefix(rrule));
}

function buildRule(rrule: string, dtstart: Date): RRule {
  const opts = parseOptions(rrule);
  if (opts.until) {
    // UNTIL is stored in UTC; interpret it in local wall time for the fake-UTC frame.
    opts.until = toFake(opts.until);
  }
  return new RRule({ ...opts, dtstart: toFake(dtstart) });
}

/** Stable per-occurrence key: the original local start, e.g. 20261205T0900. */
export function occurrenceKeyFor(originalStart: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const d = originalStart;
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Original starts of a series that intersect [rangeStart, rangeEnd). */
export function expandStarts(rrule: string, dtstart: Date, durationMs: number, rangeStart: Date, rangeEnd: Date): Date[] {
  try {
    const rule = buildRule(rrule, dtstart);
    const from = toFake(new Date(rangeStart.getTime() - durationMs));
    const to = toFake(rangeEnd);
    const out = rule.between(from, to, true).map(fromFake);
    return out.filter((s) => s.getTime() + durationMs > rangeStart.getTime() && s < rangeEnd).slice(0, 2000);
  } catch {
    return [];
  }
}

/** End of the last occurrence (used as `recurrenceEnd` for range queries). */
export function computeRecurrenceEnd(rrule: string, dtstart: Date, durationMs: number): Date {
  try {
    const opts = parseOptions(rrule);
    if (opts.until) return new Date(opts.until.getTime() + durationMs + DAY_MS);
    if (opts.count) {
      const rule = buildRule(rrule, dtstart);
      const all = rule.all((_, i) => i < (opts.count ?? 0) && i < 5000);
      const last = all.length ? fromFake(all[all.length - 1]) : dtstart;
      return new Date(last.getTime() + durationMs);
    }
  } catch {
    /* fall through */
  }
  return FOREVER;
}
const DAY_MS = 24 * 60 * MIN;

export type Freq = "none" | "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type WeekdayCode = (typeof WEEKDAYS)[number];

export interface RecurrenceSpec {
  freq: Freq;
  interval: number;
  byDay: WeekdayCode[];
  ends: "never" | "until" | "count";
  until?: Date; // local date, inclusive
  count?: number;
}

export function defaultSpec(): RecurrenceSpec {
  return { freq: "none", interval: 1, byDay: [], ends: "never" };
}

export function specToRRule(spec: RecurrenceSpec): string | null {
  if (spec.freq === "none") return null;
  const parts = [`FREQ=${spec.freq}`];
  if (spec.interval > 1) parts.push(`INTERVAL=${spec.interval}`);
  if (spec.freq === "WEEKLY" && spec.byDay.length) parts.push(`BYDAY=${spec.byDay.join(",")}`);
  if (spec.ends === "count" && spec.count) parts.push(`COUNT=${spec.count}`);
  if (spec.ends === "until" && spec.until) {
    const u = addDays(spec.until, 1); // inclusive end of that local day
    const utc = new Date(u.getTime() - 1000);
    const p = (n: number) => String(n).padStart(2, "0");
    parts.push(
      `UNTIL=${utc.getUTCFullYear()}${p(utc.getUTCMonth() + 1)}${p(utc.getUTCDate())}T${p(utc.getUTCHours())}${p(utc.getUTCMinutes())}${p(utc.getUTCSeconds())}Z`,
    );
  }
  return `RRULE:${parts.join(";")}`;
}

export function rruleToSpec(rrule: string | null | undefined): RecurrenceSpec {
  if (!rrule) return defaultSpec();
  try {
    const o = parseOptions(rrule);
    const freqMap: Record<number, Freq> = { [RRule.DAILY]: "DAILY", [RRule.WEEKLY]: "WEEKLY", [RRule.MONTHLY]: "MONTHLY", [RRule.YEARLY]: "YEARLY" };
    const byDayRaw = o.byweekday ? (Array.isArray(o.byweekday) ? o.byweekday : [o.byweekday]) : [];
    const byDay = byDayRaw
      .map((w) => (w instanceof Weekday ? w.weekday : typeof w === "number" ? w : null))
      .filter((n): n is number => n !== null)
      .map((n) => WEEKDAYS[n]);
    return {
      freq: o.freq !== undefined ? freqMap[o.freq] ?? "none" : "none",
      interval: o.interval ?? 1,
      byDay,
      ends: o.until ? "until" : o.count ? "count" : "never",
      until: o.until ? new Date(o.until.getTime()) : undefined,
      count: o.count ?? undefined,
    };
  } catch {
    return defaultSpec();
  }
}

/** Returns a copy of `rrule` that ends just before `beforeStart` (for "this and following" edits). */
export function truncateBefore(rrule: string, beforeStart: Date): string {
  const opts = parseOptions(rrule);
  delete opts.count;
  const until = new Date(beforeStart.getTime() - 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const str = `${until.getUTCFullYear()}${p(until.getUTCMonth() + 1)}${p(until.getUTCDate())}T${p(until.getUTCHours())}${p(until.getUTCMinutes())}${p(until.getUTCSeconds())}Z`;
  const kept = stripPrefix(rrule)
    .split(";")
    .filter((kv) => !/^(UNTIL|COUNT)=/i.test(kv));
  kept.push(`UNTIL=${str}`);
  return `RRULE:${kept.join(";")}`;
}

export function describeRRule(rrule: string | null | undefined): string {
  if (!rrule) return "Does not repeat";
  try {
    const t = RRule.fromString(stripPrefix(rrule)).toText();
    return t.charAt(0).toUpperCase() + t.slice(1);
  } catch {
    return "Repeats";
  }
}
