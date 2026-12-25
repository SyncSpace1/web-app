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
import { timeStats } from "@/lib/timeStats";
import { addDays, fmtDate, fmtDuration, fmtHour, startOfDay } from "@/lib/dates";
import { Segmented } from "@/components/ui/ui";
import { Icon, type IconName } from "@/components/ui/Icon";

type Range = "7" | "30" | "90";
type Who = "me" | "assistant";
interface Row {
  /** Whose time it takes. */
  who: Who;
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
  free: boolean;
  /** Called off by the assistant, so it took no time. */
  cancelled?: boolean;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const mins = (hours: number) => fmtDuration(Math.round(hours * 60));

export function AnalyticsDashboard() {
  const { setAnalyticsOpen } = useCalendar();
  const { user, profile } = useMe();
  const agentEnabled = profile.agentCalendar?.enabled === true;
  const { typeMap, tasks } = useData();
  const [range, setRange] = useState<Range>("30");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);
  /** Whose time the charts show. */
  const [picked, setPicked] = useState<Who>("me");
  const who = agentEnabled ? picked : "me";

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
        // The assistant's items take its time, not mine; an unfinished one is never overdue against me.
        const agentRows: Row[] = expandItems(agentItems, new Map(), from, to).map((i) => ({
          who: "assistant",
          title: i.item.title,
          start: i.start,
          end: i.end,
          allDay: i.item.allDay,
          done: i.item.completed,
          overdue: false,
          byAssistant: i.item.completed && i.item.completedBy === "assistant",
          typeId: i.item.typeId ?? null,
          free: false,
          cancelled: i.item.agent?.status === "cancelled",
        }));
        setRows([
          ...agentRows,
          ...inst.map((i): Row => ({
            who: "me",
            title: i.item.title,
            start: i.start,
            end: i.end,
            allDay: i.item.allDay,
            done: isDone(i, now),
            overdue: waitsForTick(i.item) && !i.item.completed && i.end <= now,
            byAssistant: i.item.completed && i.item.completedBy === "assistant",
            typeId: i.item.typeId ?? null,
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
    const timeOf = (w: Who) => timeStats(rows.filter((r) => r.who === w && !r.allDay && !r.cancelled).map((r) => ({ ...r, type: r.typeId ?? "" })));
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
      time: { me: timeOf("me"), assistant: timeOf("assistant") },
      doneInRange,
      doneByAssistant,
      doneByMe: doneInRange - doneByAssistant,
      overdue,
      completionRate: doneInRange + overdue ? Math.round((doneInRange / (doneInRange + overdue)) * 100) : null,
    };
  }, [rows, tasks, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setAnalyticsOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setAnalyticsOpen]);

  const time = stats?.time[who];
  const maxType = Math.max(0.01, ...(time?.byType.map((t) => t[1]) ?? [0]));
  const maxWd = Math.max(0.01, ...(time?.byWeekday ?? [0]));
  const maxHr = Math.max(0.01, ...(time?.byHour ?? [0]));
  const perDay = (hours: number) => `${mins(hours / Number(range))} per day`;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setAnalyticsOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Insights" className="ss-slide-in flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-lg bg-bg shadow-pop">
        <header className="flex items-center gap-3 px-5 pb-2 pt-4">
          <Icon name="chart" className="text-muted" />
          <h2 className="flex-1 text-xl font-bold">Insights</h2>
          <Segmented<Range>
            value={range}
            onChange={setRange}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
          <button aria-label="Close insights" className="rounded-sm p-1.5 text-muted hover:bg-container hover:text-text" onClick={() => setAnalyticsOpen(false)}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {error && <p className="rounded-sm bg-danger/15 p-3 text-sm font-semibold text-danger">Couldn&apos;t load your events. Try again in a moment.</p>}
          {!stats && !error && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="ss-skeleton h-20" />
              ))}
            </div>
          )}
          {stats && time && (
            <>
              {agentEnabled && (
                <div className="grid grid-cols-2 gap-3">
                  <Kpi label="Your time" value={mins(stats.time.me.totalHours)} hint={perDay(stats.time.me.totalHours)} />
                  <Kpi icon="bot" label="Assistant's time" value={mins(stats.time.assistant.totalHours)} hint={perDay(stats.time.assistant.totalHours)} />
                </div>
              )}
              <div className={`grid gap-3 ${agentEnabled ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}>
                <Kpi label="On the calendar" value={String(stats.itemCount)} hint={stats.allDayCount ? `${stats.allDayCount} all-day` : undefined} />
                {!agentEnabled && <Kpi label="Time booked" value={mins(time.totalHours)} hint={perDay(time.totalHours)} />}
                <Kpi label="Completed" value={String(stats.doneInRange)} hint={stats.overdue ? `${stats.overdue} overdue` : "nothing overdue"} />
                <Kpi label="Completion" value={stats.completionRate === null ? "–" : `${stats.completionRate}%`} hint="completed vs overdue" />
              </div>

              {(agentEnabled || stats.doneByAssistant > 0) && <DoneBy me={stats.doneByMe} assistant={stats.doneByAssistant} />}

              {agentEnabled && (
                <Segmented<Who>
                  value={who}
                  onChange={setPicked}
                  options={[
                    { value: "me", label: "Your time" },
                    { value: "assistant", label: "Assistant's time" },
                  ]}
                />
              )}

              <Card title="Time by type">
                {time.byType.length === 0 ? (
                  <p className="text-sm text-muted">No timed events in this period.</p>
                ) : (
                  <ul className="space-y-2">
                    {time.byType.map(([id, h]) => {
                      const t = typeMap.get(id);
                      const color = t?.color ?? "#90A4AE";
                      return (
                        <li key={id} className="flex items-center gap-3 text-sm">
                          <span className="w-28 shrink-0 truncate font-semibold">{id === "" ? "No type" : (t?.name ?? id)}</span>
                          <div className="h-3 min-w-0 flex-1 overflow-hidden rounded-tile bg-bg">
                            <div className="h-full rounded-tile transition-all" style={{ width: `${(h / maxType) * 100}%`, background: color }} />
                          </div>
                          <span className="w-16 shrink-0 text-right tabular-nums text-muted">{mins(h)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              <div className="grid gap-5 md:grid-cols-2">
                <Card title="Busiest weekdays">
                  <div className="flex h-32 items-end gap-2">
                    {time.byWeekday.map((h, i) => (
                      <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${WEEKDAYS[i]}: ${mins(h)}`}>
                        <div className="w-full rounded-t-[4px] bg-accent transition-all" style={{ height: `${(h / maxWd) * 100}%`, minHeight: h > 0 ? 3 : 0 }} />
                        <span className="text-2xs font-semibold text-muted">{WEEKDAYS[i]}</span>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Time of day">
                  <div className="flex h-32 items-end gap-px">
                    {time.byHour.map((h, i) => (
                      <div key={i} className="flex h-full flex-1 flex-col justify-end" title={`${fmtHour(i)}: ${mins(h)}`}>
                        <div className="w-full rounded-t-tick bg-accent/80 transition-all" style={{ height: `${(h / maxHr) * 100}%`, minHeight: h > 0 ? 2 : 0 }} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between text-2xs font-semibold text-muted">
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
                    {time.busiest ? (
                      <b>
                        {fmtDate(time.busiest.day, { weekday: "long", month: "short", day: "numeric" })}, {mins(time.busiest.hours)}
                      </b>
                    ) : (
                      "–"
                    )}
                  </li>
                  <li>
                    <span className="text-muted">Longest event: </span>
                    {time.longest ? (
                      <b>
                        {time.longest.title}, {mins(time.longest.hours)}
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

function Kpi({ icon, label, value, hint, danger }: { icon?: IconName; label: string; value: string; hint?: string; danger?: boolean }) {
  return (
    <div className="ss-card px-3.5 py-3">
      <div className="flex items-center gap-1 text-2xs font-semibold text-muted">
        {icon && <Icon name={icon} size={12} />}
        {label}
      </div>
      <div className="mt-0.5 text-display font-bold tabular-nums">{value}</div>
      {hint && <div className={`text-xs ${danger ? "font-semibold text-danger" : "text-muted"}`}>{hint}</div>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="ss-card p-4">
      <h3 className="mb-3 text-xs font-bold text-muted">{title}</h3>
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
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <span className="h-2.5 w-2.5 rounded-full bg-accent" /> You
          </div>
          <div className="text-display font-bold tabular-nums">{me}</div>
          <div className="text-xs text-muted">{total ? `${pct(me)}% of tasks done` : "nothing done yet"}</div>
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Icon name="bot" size={14} className="text-muted" /> Assistant
          </div>
          <div className="text-display font-bold tabular-nums">{assistant}</div>
          <div className="text-xs text-muted">{total ? `${pct(assistant)}% of tasks done` : "nothing done yet"}</div>
        </div>
      </div>
      <div className="mt-3 flex h-3 overflow-hidden rounded-tile bg-bg" role="img" aria-label={`You ${me}, assistant ${assistant}`}>
        <div className="h-full bg-accent transition-all" style={{ width: `${pct(me)}%` }} />
        <div className="h-full bg-muted/60 transition-all" style={{ width: `${total ? 100 - pct(me) : 0}%` }} />
      </div>
    </Card>
  );
}
