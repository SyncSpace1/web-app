// RRULE helpers. Recurrences are expanded in local wall-clock time so a 9:00
// weekly event stays at 9:00 across daylight-saving changes.
import { RRule, type Options } from "rrule";
import { addDays, MIN, startOfDay } from "./dates";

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
const WORKDAYS: WeekdayCode[] = ["MO", "TU", "WE", "TH", "FR"];
export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** What the "nth" of a monthly rule counts: a weekday, any day, or Mon–Fri. */
export type NthWhat = WeekdayCode | "day" | "weekday";

/** The custom repeat form. Fields a frequency doesn't use keep their defaults. */
export interface RecurrenceSpec {
  freq: Freq;
  interval: number;
  /** Daily: leave out Saturdays and Sundays. */
  skipWeekends: boolean;
  /** Weekly: the days it happens on. */
  byDay: WeekdayCode[];
  /** Monthly: on chosen days of the month, or on "the nth <something>". */
  monthMode: "days" | "nth";
  /** Days of the month; -1 is the last day. */
  monthDays: number[];
  /** 1–4, or -1 for last. */
  nth: number;
  nthWhat: NthWhat;
  /** Yearly: the months it happens in (1–12). */
  months: number[];
  ends: "never" | "until" | "count";
  until?: Date; // local date, inclusive
  count?: number;
}

const codeOf = (d: Date): WeekdayCode => WEEKDAYS[(d.getDay() + 6) % 7];
const nthOf = (d: Date) => Math.floor((d.getDate() - 1) / 7) + 1;

export function defaultSpec(start: Date = new Date()): RecurrenceSpec {
  return {
    freq: "none",
    interval: 1,
    skipWeekends: false,
    byDay: [codeOf(start)],
    monthMode: "days",
    monthDays: [start.getDate()],
    nth: Math.min(4, nthOf(start)),
    nthWhat: codeOf(start),
    months: [start.getMonth() + 1],
    ends: "never",
  };
}

function untilPart(until: Date): string {
  const u = addDays(startOfDay(until), 1); // inclusive end of that local day
  const utc = new Date(u.getTime() - 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `UNTIL=${utc.getUTCFullYear()}${p(utc.getUTCMonth() + 1)}${p(utc.getUTCDate())}T${p(utc.getUTCHours())}${p(utc.getUTCMinutes())}${p(utc.getUTCSeconds())}Z`;
}

/**
 * The form as an RRULE. Parts that only repeat what `start` already says
 * (weekly on the event's own weekday, monthly on its own day) are left out, so
 * the rule follows the event if its date changes.
 */
export function specToRRule(spec: RecurrenceSpec, start: Date): string | null {
  if (spec.freq === "none") return null;
  const parts = [`FREQ=${spec.freq}`];
  if (spec.interval > 1) parts.push(`INTERVAL=${spec.interval}`);
  if (spec.freq === "DAILY" && spec.skipWeekends) parts.push(`BYDAY=${WORKDAYS.join(",")}`);
  if (spec.freq === "WEEKLY") {
    const days = WEEKDAYS.filter((w) => spec.byDay.includes(w));
    if (days.length && !(days.length === 1 && days[0] === codeOf(start))) parts.push(`BYDAY=${days.join(",")}`);
  }
  if (spec.freq === "MONTHLY") {
    if (spec.monthMode === "nth") {
      if (spec.nthWhat === "day") parts.push(`BYMONTHDAY=${spec.nth}`);
      else if (spec.nthWhat === "weekday") parts.push(`BYDAY=${WORKDAYS.join(",")}`, `BYSETPOS=${spec.nth}`);
      else parts.push(`BYDAY=${spec.nth}${spec.nthWhat}`);
    } else {
      const days = [...new Set(spec.monthDays)].sort((a, b) => (a < 0 ? 100 : a) - (b < 0 ? 100 : b));
      if (days.length && !(days.length === 1 && days[0] === start.getDate())) parts.push(`BYMONTHDAY=${days.join(",")}`);
    }
  }
  if (spec.freq === "YEARLY") {
    const months = [...new Set(spec.months)].sort((a, b) => a - b);
    if (months.length && !(months.length === 1 && months[0] === start.getMonth() + 1)) parts.push(`BYMONTH=${months.join(",")}`);
  }
  if (spec.ends === "count" && spec.count) parts.push(`COUNT=${spec.count}`);
  if (spec.ends === "until" && spec.until) parts.push(untilPart(spec.until));
  return `RRULE:${parts.join(";")}`;
}

function partsOf(rrule: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const kv of stripPrefix(rrule).split(";")) {
    const i = kv.indexOf("=");
    if (i > 0) out.set(kv.slice(0, i).trim().toUpperCase(), kv.slice(i + 1).trim().toUpperCase());
  }
  return out;
}

const ints = (v: string | undefined) => (v ? v.split(",").map((x) => parseInt(x, 10)).filter((n) => !isNaN(n)) : []);

/** Reads an RRULE into the form, filling unused fields from `start`. */
export function rruleToSpec(rrule: string | null | undefined, start: Date = new Date()): RecurrenceSpec {
  const spec = defaultSpec(start);
  if (!rrule) return spec;
  try {
    const parts = partsOf(rrule);
    const freq = parts.get("FREQ");
    if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return spec;
    spec.freq = freq;
    spec.interval = Math.max(1, parseInt(parts.get("INTERVAL") ?? "1", 10) || 1);
    const byDay = (parts.get("BYDAY") ?? "")
      .split(",")
      .map((d) => /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(d.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ ordinal: m[1] ? parseInt(m[1], 10) : 0, code: m[2] as WeekdayCode }));
    const byMonthDay = ints(parts.get("BYMONTHDAY"));
    const setPos = ints(parts.get("BYSETPOS"));
    if (freq === "DAILY") spec.skipWeekends = byDay.length === 5 && byDay.every((d) => !d.ordinal && WORKDAYS.includes(d.code));
    if (freq === "WEEKLY" && byDay.length) spec.byDay = byDay.map((d) => d.code);
    if (freq === "MONTHLY") {
      if (byDay.length) {
        spec.monthMode = "nth";
        if (setPos.length) {
          spec.nth = setPos[0];
          spec.nthWhat = byDay.length === 1 ? byDay[0].code : byDay.length === 5 ? "weekday" : "day";
        } else {
          spec.nth = byDay[0].ordinal || 1;
          spec.nthWhat = byDay[0].code;
        }
        if (spec.nth > 4 || spec.nth < -1) spec.nth = -1;
      } else if (byMonthDay.length) {
        spec.monthDays = byMonthDay;
      }
    }
    if (freq === "YEARLY") {
      const months = ints(parts.get("BYMONTH")).filter((m) => m >= 1 && m <= 12);
      if (months.length) spec.months = months;
    }
    const o = parseOptions(rrule);
    if (o.until) {
      spec.ends = "until";
      spec.until = startOfDay(o.until);
    } else if (o.count) {
      spec.ends = "count";
      spec.count = o.count;
    }
    return spec;
  } catch {
    return defaultSpec(start);
  }
}

/** One-tap repeat choices for an event starting at `start`, in menu order. */
export function recurrencePresets(start: Date): { label: string; hint?: string; rrule: string | null }[] {
  const code = codeOf(start);
  const weekday = WEEKDAY_NAMES[WEEKDAYS.indexOf(code)];
  return [
    { label: "Does not repeat", rrule: null },
    { label: "Daily", rrule: "RRULE:FREQ=DAILY" },
    { label: "Weekly", hint: weekday, rrule: "RRULE:FREQ=WEEKLY" },
    { label: "Monthly", hint: `day ${start.getDate()}`, rrule: "RRULE:FREQ=MONTHLY" },
    { label: "Yearly", hint: `${MONTH_NAMES[start.getMonth()]} ${start.getDate()}`, rrule: "RRULE:FREQ=YEARLY" },
    { label: "Every weekday", hint: "Mon–Fri", rrule: `RRULE:FREQ=WEEKLY;BYDAY=${WORKDAYS.join(",")}` },
  ];
}

/** Same rule, ignoring the prefix, letter case, part order and no-op parts. */
export function sameRule(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (r: string | null | undefined) =>
    r
      ? [...partsOf(r)]
          .filter(([k, v]) => !(k === "INTERVAL" && v === "1") && !(k === "WKST" && v === "MO"))
          .map(([k, v]) => `${k}=${v}`)
          .sort()
          .join(";")
      : "";
  return norm(a) === norm(b);
}

/**
 * True when the custom form can show `rrule` without changing what it means.
 * Rules imported from other calendars can use parts the form has no field for.
 */
export function formCanShow(rrule: string, start: Date): boolean {
  const back = specToRRule(rruleToSpec(rrule, start), start);
  if (!back) return false;
  const horizon = new Date(start.getFullYear() + 6, 0, 1);
  const a = expandStarts(rrule, start, 1, start, horizon).slice(0, 24);
  const b = expandStarts(back, start, 1, start, horizon).slice(0, 24);
  return a.length === b.length && a.every((d, i) => d.getTime() === b[i].getTime());
}

/**
 * The first occurrence at or after `start` for a series beginning there. An
 * event set to repeat on Mondays but dated a Sunday really starts on the Monday.
 */
export function firstOnOrAfter(rrule: string, start: Date): Date {
  const hits = expandStarts(rrule, start, 1, start, new Date(start.getFullYear() + 6, 0, 1));
  return hits[0] ?? start;
}

/** How many occurrences of the series start before `instant`. */
export function countBefore(rrule: string, dtstart: Date, instant: Date): number {
  try {
    return buildRule(rrule, dtstart).between(toFake(dtstart), new Date(toFake(instant).getTime() - 1000), true).length;
  } catch {
    return 0;
  }
}

/** The rule for the part of a series from `fromStart` on: what is left of a COUNT, same otherwise. */
export function remainderFrom(rrule: string, dtstart: Date, fromStart: Date): string {
  const count = parseInt(partsOf(rrule).get("COUNT") ?? "", 10);
  if (!count) return rrule;
  const left = Math.max(1, count - countBefore(rrule, dtstart, fromStart));
  return `RRULE:${stripPrefix(rrule)
    .split(";")
    .map((kv) => (/^COUNT=/i.test(kv) ? `COUNT=${left}` : kv))
    .join(";")}`;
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

export function ordinalName(n: number): string {
  return ({ 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", [-1]: "last", [-2]: "second-to-last" } as Record<number, string>)[n] ?? `${n}th`;
}

/** Plain-English summary, worded the same as the phone app's. */
export function describeRRule(rrule: string | null | undefined, start?: Date | null): string {
  if (!rrule) return "Does not repeat";
  try {
    const parts = partsOf(rrule);
    const freq = parts.get("FREQ");
    const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[freq ?? ""];
    const known = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);
    if (!unit || [...parts.keys()].some((k) => !known.has(k))) return "Custom repeat";
    const s = start ?? new Date();
    const interval = Math.max(1, parseInt(parts.get("INTERVAL") ?? "1", 10) || 1);
    let text = interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`;
    const byDay = (parts.get("BYDAY") ?? "")
      .split(",")
      .map((d) => /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(d.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ ordinal: m[1] ? parseInt(m[1], 10) : 0, day: WEEKDAYS.indexOf(m[2] as WeekdayCode) }))
      .sort((a, b) => a.day - b.day);
    const byMonthDay = ints(parts.get("BYMONTHDAY"));
    const byMonth = ints(parts.get("BYMONTH"));
    const setPos = ints(parts.get("BYSETPOS"));
    const days = () => byDay.map((b) => (b.ordinal ? `${ordinalName(b.ordinal)} ` : "") + WEEKDAY_NAMES[b.day]).join(", ");
    const workdays = byDay.length === 5 && byDay.every((b) => !b.ordinal && b.day <= 4);
    const nth = () => {
      if (setPos.length === 1 && byDay.length) return `the ${ordinalName(setPos[0])} ${byDay.length === 1 ? WEEKDAY_NAMES[byDay[0].day] : workdays ? "weekday" : "day"}`;
      if (byDay.length) return `the ${days()}`;
      if (byMonthDay.length) return byMonthDay.map((d) => (d === -1 ? "the last day" : `day ${d}`)).join(", ");
      return `day ${s.getDate()}`;
    };
    if (freq === "DAILY") {
      if (workdays) text += ", skipping weekends";
      else if (byDay.length) text += ` on ${days()}`;
    } else if (freq === "WEEKLY") {
      if (workdays) text = interval === 1 ? "Every weekday (Mon–Fri)" : `${text} on weekdays`;
      else text += ` on ${byDay.length ? days() : WEEKDAY_NAMES[(s.getDay() + 6) % 7]}`;
    } else if (freq === "MONTHLY") {
      text += ` on ${nth()}`;
    } else {
      const months = (byMonth.length ? byMonth : [s.getMonth() + 1]).map((m) => MONTH_NAMES[m - 1]).join(", ");
      text += !byDay.length && !byMonthDay.length && byMonth.length <= 1 ? ` on ${months} ${s.getDate()}` : ` on ${nth()} of ${months}`;
    }
    const o = parseOptions(rrule);
    if (o.count) text += o.count === 1 ? ", once" : `, ${o.count} times`;
    else if (o.until) text += `, until ${MONTH_NAMES[o.until.getMonth()].slice(0, 3)} ${o.until.getDate()}, ${o.until.getFullYear()}`;
    return text;
  } catch {
    return "Repeats";
  }
}
