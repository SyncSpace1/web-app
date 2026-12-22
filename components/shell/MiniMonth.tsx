"use client";
// A small month to get around with: the days on the calendar are banded, a click starts from
// that day. Paging it only looks ahead; the calendar stays where it is.
import { useMemo, useState } from "react";
import { addDays, addMonths, dayKey, fmtDate, sameDay, startOfMonth, startOfWeek } from "@/lib/dates";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { Icon } from "@/components/ui/Icon";

export function MiniMonth() {
  const { anchor, range, view, openDay } = useCalendar();
  /** Months paged away from the one the calendar shows; back to it once the calendar moves on. */
  const [away, setAway] = useState({ from: anchor.getTime(), months: 0 });
  const months = away.from === anchor.getTime() ? away.months : 0;
  const month = startOfMonth(addMonths(startOfMonth(anchor), months));
  const page = (by: number) => setAway({ from: anchor.getTime(), months: months + by });
  const weeks = useMemo(() => {
    const first = startOfWeek(new Date(month.getTime()));
    return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d))).filter((w) => w.some((d) => d.getMonth() === month.getMonth()));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the instant, not the Date object
  }, [month.getTime()]);
  const today = new Date();
  const shown = (d: Date) => view === "days" && d >= range.start && d < range.end;

  return (
    <section aria-label="Month" className="px-1">
      <div className="mb-1 flex items-center">
        <h2 className="flex-1 pl-2 text-sm font-bold">{fmtDate(month, { month: "long", year: "numeric" })}</h2>
        {([-1, 1] as const).map((by) => (
          <button key={by} onClick={() => page(by)} aria-label={by < 0 ? "Previous month" : "Next month"} className="ss-row flex h-7 w-7 items-center justify-center text-muted hover:text-text">
            <Icon name={by < 0 ? "left" : "right"} size={15} />
          </button>
        ))}
      </div>
      <div className="grid grid-cols-7 text-center text-2xs text-muted" aria-hidden>
        {weeks[0].map((d) => (
          <span key={d.getDay()} className="py-1">
            {fmtDate(d, { weekday: "narrow" })}
          </span>
        ))}
      </div>
      {weeks.map((w) => (
        <div key={dayKey(w[0])} className="grid grid-cols-7">
          {w.map((d, i) => {
            const on = shown(d);
            const isToday = sameDay(d, today);
            return (
              <button
                key={dayKey(d)}
                onClick={() => openDay(d)}
                aria-label={fmtDate(d, { weekday: "long", month: "long", day: "numeric" })}
                aria-current={isToday ? "date" : undefined}
                className={`my-px flex h-6 items-center justify-center text-xs tabular-nums ${on ? "bg-text/10" : ""} ${on && (i === 0 || !shown(w[i - 1])) ? "rounded-l-full" : ""} ${
                  on && (i === 6 || !shown(w[i + 1])) ? "rounded-r-full" : ""
                }`}
              >
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition ${
                    isToday ? "bg-accent font-bold text-on-accent" : d.getMonth() !== month.getMonth() ? "text-muted/60 hover:bg-text/10" : "hover:bg-text/10"
                  }`}
                >
                  {d.getDate()}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </section>
  );
}
