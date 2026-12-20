"use client";
// Insights: where the time goes. Computed in the browser from the same events the calendar shows.
import { useEffect, useMemo, useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { fetchRange } from "@/lib/firestore/items";
import { fetchAgentRange } from "@/lib/firestore/agent";
import { expandItems } from "@/lib/expand";
import { isDone, waitsForTick } from "@/lib/completion";
import { addDays, fmtDate, fmtDuration, fmtHour, startOfDay } from "@/lib/dates";
import { Segmented } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";

type Range = "7" | "30" | "90";
interface Row {
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  /** Ticked, or ticked itself off when it ended. */
  done: boolean;
  /** Ended without the tick it was waiting for. */
  overdue: boolean;
  /** Ticked by the assistant (through the MCP server); otherwise done by me. */
  byAssistant: boolean;
  typeId: string | null;
  color?: string;
  free: boolean;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const NO_TYPE = "__none";

export function AnalyticsDashboard() {
  const { setAnalyticsOpen } = useCalendar();
  const { user, profile } = useMe();
  const agentEnabled = profile.agentCalendar?.enabled === true;
  const { typeMap, tasks } = useData();
  const [range, setRange] = useState<Range>("30");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);

  const { from, to } = useMemo(() => {
    const today = startOfDay(new Date());
    return { from: addDays(today, -(Number(range) - 1)), to: addDays(today, 1) };
  }, [range]);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset while the new range loads
    setRows(null);
    setError(false);
    Promise.all([fetchRange({ type: "user", uid: user.uid }, from, to), agentEnabled ? fetchAgentRange(user.uid, from, to) : Promise.resolve([])])
      .then(([data, agentItems]) => {
        if (!alive) return;
        const now = new Date();
        const inst = expandItems(data.items, data.exceptions, from, to);
        // The assistant's items count like any other event, under their type; an unfinished one
        // is never overdue against me.
        const agentRows: Row[] = expandItems(agentItems, new Map(), from, to).map((i) => ({
          title: i.item.title,
          start: i.start,
          end: i.end,
          allDay: i.item.allDay,
          done: i.item.completed,
          overdue: false,
          byAssistant: i.item.completed && i.item.completedBy === "assistant",
          typeId: i.item.typeId ?? null,
          color: i.item.color,
          free: false,
        }));
        setRows([
          ...agentRows,
          ...inst.map((i) => ({
            title: i.item.title,
            start: i.start,
            end: i.end,
            allDay: i.item.allDay,
            done: isDone(i, now),
            overdue: waitsForTick(i.item) && !i.item.completed && i.end <= now,
            byAssistant: i.item.completed && i.item.completedBy === "assistant",
            typeId: i.item.typeId ?? null,
            color: i.item.color,
            free: i.item.showAs === "free" || (i.item.showAs !== "busy" && !!i.item.typeId && typeMap.get(i.item.typeId)?.countsAsBusy === false),
          })),
        ]);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [user.uid, from, to, typeMap, agentEnabled]);

  const stats = useMemo(() => {
    if (!rows) return null;
    const timed = rows.filter((r) => !r.allDay && r.end > r.start);
    const hours = (r: Row) => (r.end.getTime() - r.start.getTime()) / 3600_000;
    const totalHours = timed.filter((r) => !r.free).reduce((a, r) => a + hours(r), 0);
    const byType = new Map<string, number>();
    for (const r of timed) byType.set(r.typeId ?? NO_TYPE, (byType.get(r.typeId ?? NO_TYPE) ?? 0) + hours(r));
    const byWeekday = Array(7).fill(0) as number[];
    const byHour = Array(24).fill(0) as number[];
    const byDay = new Map<string, number>();
    for (const r of timed) {
      // Split across days and hours so a long event is counted where it happens.
      for (let t = r.start.getTime(); t < r.end.getTime(); ) {
        const d = new Date(t);
        const nextHour = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
        const slice = (Math.min(nextHour, r.end.getTime()) - t) / 3600_000;
        byWeekday[(d.getDay() + 6) % 7] += slice;
        byHour[d.getHours()] += slice;
        if (!r.free) byDay.set(d.toDateString(), (byDay.get(d.toDateString()) ?? 0) + slice);
        t = nextHour;
      }
    }
    const busiest = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
    const longest = [...timed].sort((a, b) => hours(b) - hours(a))[0];
    const days = Number(range);
    // Items on the calendar count in the period they're in; ones without a time, when they were ticked or due.
    const noTime = tasks.filter((t) => !t.start);
    const inRange = (d?: Date | null) => !!d && d >= from && d < to;
    const doneNoTime = noTime.filter((t) => t.completed && inRange(t.completedAt));
    const doneInRange = rows.filter((r) => r.done).length + doneNoTime.length;
    const doneByAssistant = rows.filter((r) => r.done && r.byAssistant).length + doneNoTime.filter((t) => t.completedBy === "assistant").length;
    const overdue = rows.filter((r) => r.overdue).length + noTime.filter((t) => !t.completed && inRange(t.dueDate) && t.dueDate! < startOfDay(new Date())).length;
    return {
      itemCount: rows.length,
      allDayCount: rows.filter((e) => e.allDay).length,
      totalHours,
      perDay: totalHours / days,
      byType: [...byType.entries()].sort((a, b) => b[1] - a[1]),
      byWeekday,
      byHour,
      busiest,
      longest,
      doneInRange,
      doneByAssistant,
      doneByMe: doneInRange - doneByAssistant,
      overdue,
      completionRate: doneInRange + overdue ? Math.round((doneInRange / (doneInRange + overdue)) * 100) : null,
    };
  }, [rows, tasks, range, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setAnalyticsOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setAnalyticsOpen]);

  const maxType = Math.max(0.01, ...(stats?.byType.map((t) => t[1]) ?? [0]));
  const maxWd = Math.max(0.01, ...(stats?.byWeekday ?? [0]));
  const maxHr = Math.max(0.01, ...(stats?.byHour ?? [0]));

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setAnalyticsOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Insights" className="ss-slide-in flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-[16px] border border-line bg-rail shadow-2xl">
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          <Icon name="chart" className="text-accent" />
          <h2 className="flex-1 text-lg font-black">Insights</h2>
          <Segmented<Range>
            value={range}
            onChange={setRange}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
          <button aria-label="Close insights" className="rounded-[8px] p-1.5 text-muted hover:bg-container hover:text-text" onClick={() => setAnalyticsOpen(false)}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {error && <p className="rounded-[8px] bg-danger/15 p-3 text-sm font-bold text-danger">Couldn&apos;t load your events. Try again in a moment.</p>}
          {!stats && !error && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="ss-skeleton h-20" />
              ))}
            </div>
          )}
          {stats && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Kpi label="On the calendar" value={String(stats.itemCount)} hint={stats.allDayCount ? `${stats.allDayCount} all-day` : undefined} />
                <Kpi label="Time booked" value={fmtDuration(Math.round(stats.totalHours * 60))} hint={`${fmtDuration(Math.round(stats.perDay * 60))} per day`} />
                <Kpi label="Completed" value={String(stats.doneInRange)} hint={stats.overdue ? `${stats.overdue} overdue` : "nothing overdue"} />
                <Kpi label="Completion" value={stats.completionRate === null ? "–" : `${stats.completionRate}%`} hint="completed vs overdue" />
              </div>

              {(agentEnabled || stats.doneByAssistant > 0) && <DoneBy me={stats.doneByMe} assistant={stats.doneByAssistant} />}

              <Card title="Time by type">
                {stats.byType.length === 0 ? (
                  <p className="text-sm text-muted">No timed events in this period.</p>
                ) : (
                  <ul className="space-y-2">
                    {stats.byType.map(([id, h]) => {
                      const t = id === NO_TYPE ? null : typeMap.get(id);
                      const color = t?.color ?? "#90A4AE";
                      return (
                        <li key={id} className="flex items-center gap-3 text-sm">
                          <span className="w-28 shrink-0 truncate font-bold">{id === NO_TYPE ? "No type" : (t?.name ?? id)}</span>
                          <div className="h-3 min-w-0 flex-1 overflow-hidden rounded-full bg-bg">
                            <div className="h-full rounded-full transition-all" style={{ width: `${(h / maxType) * 100}%`, background: color }} />
                          </div>
                          <span className="w-16 shrink-0 text-right tabular-nums text-muted">{fmtDuration(Math.round(h * 60))}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              <div className="grid gap-5 md:grid-cols-2">
                <Card title="Busiest weekdays">
                  <div className="flex h-32 items-end gap-2">
                    {stats.byWeekday.map((h, i) => (
                      <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${WEEKDAYS[i]}: ${fmtDuration(Math.round(h * 60))}`}>
                        <div className="w-full rounded-t-[4px] bg-accent transition-all" style={{ height: `${(h / maxWd) * 100}%`, minHeight: h > 0 ? 3 : 0 }} />
                        <span className="text-[10px] font-bold text-muted">{WEEKDAYS[i]}</span>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Time of day">
                  <div className="flex h-32 items-end gap-px">
                    {stats.byHour.map((h, i) => (
                      <div key={i} className="flex h-full flex-1 flex-col justify-end" title={`${fmtHour(i)}: ${fmtDuration(Math.round(h * 60))}`}>
                        <div className="w-full rounded-t-[2px] bg-accent/80 transition-all" style={{ height: `${(h / maxHr) * 100}%`, minHeight: h > 0 ? 2 : 0 }} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between text-[10px] font-bold text-muted">
                    <span>{fmtHour(0)}</span>
                    <span>{fmtHour(6)}</span>
                    <span>{fmtHour(12)}</span>
                    <span>{fmtHour(18)}</span>
                    <span>{fmtHour(23)}</span>
                  </div>
                </Card>
              </div>

              <Card title="Highlights">
                <ul className="space-y-1.5 text-sm">
                  <li>
                    <span className="text-muted">Busiest day: </span>
                    {stats.busiest ? (
                      <b>
                        {fmtDate(new Date(stats.busiest[0]), { weekday: "long", month: "short", day: "numeric" })} · {fmtDuration(Math.round(stats.busiest[1] * 60))}
                      </b>
                    ) : (
                      "–"
                    )}
                  </li>
                  <li>
                    <span className="text-muted">Longest event: </span>
                    {stats.longest ? (
                      <b>
                        {stats.longest.title} · {fmtDuration(Math.round((stats.longest.end.getTime() - stats.longest.start.getTime()) / 60_000))}
                      </b>
                    ) : (
                      "–"
                    )}
                  </li>
                </ul>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, hint, danger }: { label: string; value: string; hint?: string; danger?: boolean }) {
  return (
    <div className="ss-card px-3.5 py-3">
      <div className="text-[11px] font-extrabold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-0.5 text-2xl font-black tabular-nums">{value}</div>
      {hint && <div className={`text-xs ${danger ? "font-bold text-danger" : "text-muted"}`}>{hint}</div>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="ss-card p-4">
      <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** How many of the tasks done in the period I did, and how many the assistant did. */
function DoneBy({ me, assistant }: { me: number; assistant: number }) {
  const total = me + assistant;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <Card title="Done by">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <span className="h-2.5 w-2.5 rounded-full bg-accent" /> You
          </div>
          <div className="text-3xl font-black tabular-nums">{me}</div>
          <div className="text-xs text-muted">{total ? `${pct(me)}% of tasks done` : "nothing done yet"}</div>
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <Icon name="bot" size={14} className="text-muted" /> Assistant
          </div>
          <div className="text-3xl font-black tabular-nums">{assistant}</div>
          <div className="text-xs text-muted">{total ? `${pct(assistant)}% of tasks done` : "nothing done yet"}</div>
        </div>
      </div>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-bg" role="img" aria-label={`You ${me}, assistant ${assistant}`}>
        <div className="h-full bg-accent transition-all" style={{ width: `${pct(me)}%` }} />
        <div className="h-full bg-muted/60 transition-all" style={{ width: `${total ? 100 - pct(me) : 0}%` }} />
      </div>
    </Card>
  );
}
