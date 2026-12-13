"use client";
import { useMemo, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { createItem } from "@/lib/firestore/items";
import { useItemActions } from "@/components/calendar/useItemActions";
import { fmtDate, fmtDuration, localTimeZone, startOfDay } from "@/lib/dates";
import { focusQuick } from "@/lib/quick";
import { Button, Empty, PanelHeader, Segmented } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { DEFAULT_EVENT_COLOR } from "@/components/calendar/useOccurrences";
import type { Item } from "@/lib/types";

type DoneRange = "all" | "today" | "week" | "month";

const RANGE_LABELS: { value: DoneRange; label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
];

/** A collapsible group of tasks. */
function Fold({ title, count, open, onToggle, children }: { title: string; count: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section className="px-3 py-1.5">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-[10px] bg-raised px-3 py-2.5 text-left hover:brightness-110"
      >
        <span className="text-xs font-extrabold uppercase tracking-wider text-muted">
          {title} · {count}
        </span>
        <Icon name="down" size={16} className={`text-muted transition ${open ? "" : "-rotate-90"}`} />
      </button>
      {open && <div className="pt-2">{children}</div>}
    </section>
  );
}

const PRIORITY_COLORS = ["transparent", "#4CC9F0", "#FFB703", "#FF6B6B"];
const PRIORITY_LABELS = ["None", "Low", "Medium", "High"];

/** Parses quick-add text like "Write essay 2h" or "Call mom 15m". */
function parseQuick(text: string): { title: string; durationMin?: number } {
  const m = text.match(/\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)$/i);
  if (!m) return { title: text.trim() };
  const n = parseFloat(m[1]);
  const min = /^h/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
  return { title: text.slice(0, m.index).trim(), durationMin: Math.max(5, Math.min(min, 24 * 60)) };
}

export function TaskPanel() {
  const { user } = useMe();
  const { tasks, loaded, typeMap } = useData();
  const { arm, drag } = useDrag();
  const { setPanel, setPanelOpen } = useCalendar();
  const actions = useItemActions();
  const [text, setText] = useState("");
  const [openFolds, setOpenFolds] = useState<Record<string, boolean>>({ todo: true, overdue: true });
  const fold = (k: string) => ({ open: !!openFolds[k], onToggle: () => setOpenFolds((o) => ({ ...o, [k]: !o[k] })) });
  const [range, setRange] = useState<DoneRange>("today");
  const [doneQuery, setDoneQuery] = useState("");
  const [completing, setCompleting] = useState<Set<string>>(new Set());

  // Overdue: not done and past its due day, or scheduled for a time that has gone by.
  // Done: completed tasks, newest first.
  const { overdue, done } = useMemo(() => {
    const today = startOfDay(new Date());
    const now = new Date();
    const lateAt = (t: Item) => (t.start ? t.start : t.dueDate && t.dueDate < today ? t.dueDate : null);
    const over = tasks
      .filter((t) => !t.completed && ((t.start && (t.end ?? t.start) < now) || (!t.start && t.dueDate && t.dueDate < today)))
      .sort((a, b) => (lateAt(a)?.getTime() ?? 0) - (lateAt(b)?.getTime() ?? 0));
    const finished = tasks
      .filter((t) => t.completed)
      .sort((a, b) => (b.completedAt ?? b.updatedAt ?? new Date(0)).getTime() - (a.completedAt ?? a.updatedAt ?? new Date(0)).getTime());
    return { overdue: over, done: finished };
  }, [tasks]);

  const shownDone = useMemo(() => {
    const today = startOfDay(new Date());
    const days = range === "today" ? 0 : range === "week" ? 6 : range === "month" ? 29 : null;
    const since = days === null ? null : new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
    const q = doneQuery.trim().toLowerCase();
    return done.filter((t) => (!since || (t.completedAt ?? t.updatedAt ?? new Date(0)) >= since) && (!q || t.title.toLowerCase().includes(q)));
  }, [done, range, doneQuery]);

  const { unscheduled, scheduled } = useMemo(() => {
    const sort = (a: Item, b: Item) =>
      (b.priority ?? 0) - (a.priority ?? 0) ||
      (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
    // Late tasks are only listed under Overdue (the phone splits them the same way).
    const today = startOfDay(new Date());
    const now = new Date();
    return {
      unscheduled: tasks.filter((t) => !t.completed && !t.start && !(t.dueDate && t.dueDate < today)).sort(sort),
      scheduled: tasks.filter((t) => !t.completed && t.start && (t.end ?? t.start) >= now).sort((a, b) => a.start!.getTime() - b.start!.getTime()),
    };
  }, [tasks]);

  const add = async () => {
    const q = parseQuick(text);
    if (!q.title) return;
    setText("");
    await actions.guard(() =>
      createItem({ type: "user", uid: user.uid }, { kind: "task", title: q.title, durationMin: q.durationMin ?? 30, start: null, end: null, allDay: false, timeZone: localTimeZone(), priority: 0, createdBy: user.uid }),
    );
  };

  const complete = async (t: Item) => {
    setCompleting((s) => new Set(s).add(t.id));
    // Let the check animation play, then complete it. Forget the fade afterwards so the
    // task shows again if it is undone.
    setTimeout(async () => {
      await actions.toggleComplete(t, true);
      setCompleting((s) => {
        const next = new Set(s);
        next.delete(t.id);
        return next;
      });
    }, 350);
  };

  const doneRow = (t: Item, finished: boolean) => {
    const color = (t.typeId && typeMap.get(t.typeId)?.color) || DEFAULT_EVENT_COLOR;
    const lateFrom = t.start ?? t.dueDate;
    return (
      <li key={t.id} className="ss-card group flex items-center gap-2 overflow-hidden px-2.5 py-2.5" style={{ boxShadow: `inset 5px 0 0 ${color}` }}>
        <button
          aria-label={finished ? `Mark ${t.title} as not done` : `Complete ${t.title}`}
          title={finished ? "Mark as not done" : "Mark as done"}
          onClick={() => actions.toggleComplete(t, !finished)}
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border-2 transition ${finished ? "border-accent bg-accent text-on-accent" : "border-muted hover:border-accent"}`}
        >
          {finished && <Icon name="check" size={12} strokeWidth={3} />}
        </button>
        <button className="min-w-0 flex-1 text-left" onClick={() => setPanel({ mode: "details", occ: taskAsOcc(t, user.uid, color) })}>
          <div className={`truncate text-sm font-bold ${finished ? "text-muted line-through" : ""}`}>{t.title}</div>
          <div className="text-[11px] text-muted">
            {finished ? (
              t.completedAt ? `Done ${fmtDate(t.completedAt, { weekday: "short", month: "short", day: "numeric" })}` : "Done"
            ) : (
              lateFrom && (
                <span className="font-bold text-danger">
                  {t.start ? "was" : "due"} {fmtDate(lateFrom, { weekday: "short", month: "short", day: "numeric" })}
                </span>
              )
            )}
          </div>
        </button>
        <button
          aria-label={`Delete ${t.title}`}
          title="Delete"
          onClick={() => actions.removeTask(t)}
          className="shrink-0 rounded-[6px] p-1 text-muted opacity-0 transition hover:bg-danger/20 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Icon name="trash" size={14} />
        </button>
      </li>
    );
  };

  const dropActive = drag && drag.payload.type !== "task" && drag.payload.occ.owner === "me" && !drag.payload.occ.series.rrule;
  const overDrop = dropActive && drag?.hover?.type === "tasks";

  return (
    <div className="flex h-full flex-col" data-drop-tasks>
      <PanelHeader title="Tasks" subtitle="Drag a task onto the calendar to schedule it" onClose={() => setPanelOpen(false)} />
      <div className="border-b border-line p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          className="flex gap-2"
        >
          <input
            className="ss-input"
            placeholder="Add a task… (try “Gym 1h”)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="New task"
            data-quick="task"
          />
          <button type="submit" aria-label="Add task" className="shrink-0 rounded-[8px] bg-accent px-3 text-on-accent hover:brightness-110">
            <Icon name="plus" />
          </button>
        </form>
      </div>

      <div className={`relative min-h-0 flex-1 overflow-y-auto transition ${overDrop ? "bg-accent/10" : ""}`}>
        {dropActive && (
          <div
            className={`pointer-events-none sticky top-0 z-10 m-3 rounded-[8px] border-2 border-dashed px-3 py-4 text-center text-sm font-extrabold transition ${
              overDrop ? "border-accent bg-accent/20 text-text" : "border-line text-muted"
            }`}
          >
            Drop here to unschedule
          </div>
        )}
        <Fold title="To do" count={unscheduled.length} {...fold("todo")}>
          {!loaded.tasks ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="ss-skeleton h-12" />
              ))}
            </div>
          ) : unscheduled.length === 0 ? (
            <Empty action={<Button size="sm" variant="outline" onClick={() => focusQuick("task")}>Add a task</Button>}>Nothing to do. Enjoy it! ✨</Empty>
          ) : (
            <ul className="space-y-1.5">
              {unscheduled.map((t) => {
                const color = (t.typeId && typeMap.get(t.typeId)?.color) || DEFAULT_EVENT_COLOR;
                const done = completing.has(t.id);
                const overdue = t.dueDate && t.dueDate < startOfDay(new Date());
                return (
                  <li
                    key={t.id}
                    onPointerDown={(e) => {
                      if ((e.target as HTMLElement).closest("button")) return;
                      arm({ type: "task", task: t }, e, () => setPanel({ mode: "details", occ: taskAsOcc(t, user.uid, color) }));
                    }}
                    className={`ss-card group flex cursor-grab items-center gap-2 overflow-hidden px-2.5 py-2.5 transition hover:brightness-110 active:cursor-grabbing ${
                      done ? "scale-95 opacity-0" : ""
                    } ${drag?.payload.type === "task" && drag.payload.task.id === t.id ? "opacity-40" : ""}`}
                    style={{ transitionDuration: done ? "350ms" : undefined, boxShadow: `inset 5px 0 0 ${color}` }}
                  >
                    <button
                      aria-label={`Complete ${t.title}`}
                      onClick={() => complete(t)}
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border-2 transition ${done ? "border-accent bg-accent text-on-accent" : "border-muted hover:border-accent"}`}
                    >
                      {done && <Icon name="check" size={12} strokeWidth={3} />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-bold">{t.title}</div>
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                        <span className="inline-flex items-center gap-0.5">
                          <Icon name="clock" size={10} />
                          {fmtDuration(t.durationMin ?? 30)}
                        </span>
                        {t.dueDate && <span className={overdue ? "font-bold text-danger" : ""}>due {fmtDate(t.dueDate, { month: "short", day: "numeric" })}</span>}
                        {!!t.priority && (
                          <span className="inline-flex items-center gap-0.5" style={{ color: PRIORITY_COLORS[t.priority] }}>
                            <Icon name="flag" size={10} />
                            {PRIORITY_LABELS[t.priority]}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      aria-label={`Delete ${t.title}`}
                      title="Delete"
                      onClick={() => actions.removeTask(t)}
                      className="shrink-0 rounded-[6px] p-1 text-muted opacity-0 transition hover:bg-danger/20 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Icon name="trash" size={14} />
                    </button>
                    <Icon name="grip" size={14} className="shrink-0 text-muted opacity-0 group-hover:opacity-100" />
                  </li>
                );
              })}
            </ul>
          )}
        </Fold>

        {overdue.length > 0 && (
          <Fold title="Overdue" count={overdue.length} {...fold("overdue")}>
            <ul className="space-y-1.5">{overdue.map((t) => doneRow(t, false))}</ul>
          </Fold>
        )}

        {scheduled.length > 0 && (
          <Fold title="Scheduled" count={scheduled.length} {...fold("scheduled")}>
            <ul className="space-y-1.5">
              {scheduled.map((t) => {
                const color = (t.typeId && typeMap.get(t.typeId)?.color) || DEFAULT_EVENT_COLOR;
                const done = completing.has(t.id);
                return (
                  <li
                    key={t.id}
                    className={`ss-card group flex items-center gap-2 overflow-hidden px-2.5 py-2.5 transition hover:brightness-110 ${done ? "scale-95 opacity-0" : ""}`}
                    style={{ transitionDuration: done ? "350ms" : undefined, boxShadow: `inset 5px 0 0 ${color}` }}
                  >
                    <button
                      aria-label={`Complete ${t.title}`}
                      title="Mark as done"
                      onClick={() => complete(t)}
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border-2 transition ${done ? "border-accent bg-accent text-on-accent" : "border-muted hover:border-accent"}`}
                    >
                      {done && <Icon name="check" size={12} strokeWidth={3} />}
                    </button>
                    <button className="min-w-0 flex-1 text-left" onClick={() => setPanel({ mode: "details", occ: taskAsOcc(t, user.uid, color) })}>
                      <div className="truncate text-sm font-bold">{t.title}</div>
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                        <span className="inline-flex items-center gap-0.5">
                          <Icon name="calendar" size={10} />
                          {fmtDate(t.start!, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                        </span>
                        <span className="inline-flex items-center gap-0.5">
                          <Icon name="clock" size={10} />
                          {fmtDuration(t.durationMin ?? (Math.round(((t.end ?? t.start!).getTime() - t.start!.getTime()) / 60_000) || 30))}
                        </span>
                        {!!t.priority && (
                          <span className="inline-flex items-center gap-0.5" style={{ color: PRIORITY_COLORS[t.priority] }}>
                            <Icon name="flag" size={10} />
                            {PRIORITY_LABELS[t.priority]}
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      aria-label={`Delete ${t.title}`}
                      title="Delete"
                      onClick={() => actions.removeTask(t)}
                      className="shrink-0 rounded-[6px] p-1 text-muted opacity-0 transition hover:bg-danger/20 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Fold>
        )}

        <Fold title="Done" count={done.length} {...fold("done")}>
          <div className="mb-2 space-y-2">
            <input className="ss-input" placeholder="Search completed…" aria-label="Search completed tasks" value={doneQuery} onChange={(e) => setDoneQuery(e.target.value)} />
            <Segmented size="sm" value={range} onChange={setRange} options={RANGE_LABELS} />
          </div>
          {shownDone.length === 0 ? <Empty>{done.length === 0 ? "No completed tasks yet." : "No completed tasks match."}</Empty> : <ul className="space-y-1.5">{shownDone.map((t) => doneRow(t, true))}</ul>}
        </Fold>
      </div>
    </div>
  );
}

function taskAsOcc(t: Item, uid: string, color: string) {
  const now = new Date();
  return { key: `task:${t.id}`, item: t, series: t, start: now, end: now, owner: "me" as const, ownerId: uid, color, readOnly: false, free: false };
}
