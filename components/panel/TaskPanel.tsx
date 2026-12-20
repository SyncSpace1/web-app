"use client";
import { useEffect, useMemo, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { createItem } from "@/lib/firestore/items";
import { deleteAgentItem, setAgentDone } from "@/lib/firestore/agent";
import { useDialog } from "@/components/providers/DialogProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { bucketTasks, doneAt } from "@/lib/completion";
import type { Instance } from "@/lib/expand";
import { addDays, fmtDate, fmtDuration, fmtTime, localTimeZone, startOfDay } from "@/lib/dates";
import { focusQuick } from "@/lib/quick";
import { Button, Empty, PanelHeader, Segmented } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { PriorityTag } from "@/components/ui/Priority";
import { DEFAULT_EVENT_COLOR } from "@/components/calendar/useOccurrences";
import type { Occurrence } from "@/lib/types";

type DoneRange = "all" | "today" | "week" | "month";

const RANGE_LABELS: { value: DoneRange; label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
];

/** A collapsible group of items. */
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
  const { tasks, taskExceptions, loaded, typeMap, agentDone } = useData();
  const dialog = useDialog();
  const { arm, drag } = useDrag();
  const { setPanel, setPanelOpen } = useCalendar();
  const actions = useItemActions();
  const [text, setText] = useState("");
  const [openFolds, setOpenFolds] = useState<Record<string, boolean>>({ todo: true, overdue: true });
  const fold = (k: string) => ({ open: !!openFolds[k], onToggle: () => setOpenFolds((o) => ({ ...o, [k]: !o[k] })) });
  const [range, setRange] = useState<DoneRange>("today");
  const [doneQuery, setDoneQuery] = useState("");
  const [completing, setCompleting] = useState<Set<string>>(new Set());

  // Items turn overdue as the clock passes their end.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const { unscheduled, overdue, scheduled, done: mineDone } = useMemo(() => bucketTasks(tasks, taskExceptions, now), [tasks, taskExceptions, now]);
  // Everything I got done reads as one list: finished assistant items join mine, by when they were done.
  const done = useMemo(() => {
    if (!agentDone.length) return mineDone;
    const agent: Instance[] = agentDone.map((item) => ({ item, series: item, start: item.start ?? now, end: item.end ?? item.start ?? now }));
    return [...mineDone, ...agent].sort((a, b) => doneAt(b).getTime() - doneAt(a).getTime());
  }, [mineDone, agentDone, now]);

  const shownDone = useMemo(() => {
    const today = startOfDay(new Date());
    const days = range === "today" ? 0 : range === "week" ? 6 : range === "month" ? 29 : null;
    const since = days === null ? null : new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
    const q = doneQuery.trim().toLowerCase();
    // Searching "assistant" also finds what the assistant did: the quiet way to narrow the list.
    const matches = (i: Instance) => i.item.title.toLowerCase().includes(q) || (i.item.completedBy === "assistant" && "assistant".includes(q));
    return done.filter((i) => (!since || doneAt(i) >= since) && (!q || matches(i)));
  }, [done, range, doneQuery]);

  const add = async () => {
    const q = parseQuick(text);
    if (!q.title) return;
    setText("");
    await actions.guard(() =>
      createItem({ type: "user", uid: user.uid }, { kind: "task", title: q.title, durationMin: q.durationMin ?? 30, start: null, end: null, allDay: false, timeZone: localTimeZone(), priority: 0, createdBy: user.uid }),
    );
  };

  /** The full form, not on the calendar until it's given a time. */
  const openForm = () => {
    const s = new Date();
    s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0);
    setPanel({ mode: "new", draft: { start: s, end: new Date(s.getTime() + 30 * 60_000), allDay: false, kind: "task", unscheduled: true } });
  };

  const occOf = (i: Instance): Occurrence => toOcc(i, user.uid, (i.item.typeId && typeMap.get(i.item.typeId)?.color) || DEFAULT_EVENT_COLOR);

  /** Unticks a done item: an assistant item reopens on the assistant calendar. */
  const untick = (occ: Occurrence) => (occ.owner === "agent" ? actions.guard(() => setAgentDone(user.uid, occ.item, false)) : actions.toggleComplete(occ, false));
  const removeOcc = async (occ: Occurrence) => {
    if (occ.owner !== "agent") return actions.remove(occ);
    if (!(await dialog.confirm(`Delete "${occ.item.title}"?`, { body: "It goes from your assistant's calendar too, with its notes.", confirmLabel: "Delete", danger: true }))) return;
    await actions.guard(() => deleteAgentItem(user.uid, occ.item));
  };

  const complete = (occ: Occurrence) => {
    setCompleting((s) => new Set(s).add(occ.key));
    // Let the check animation play, then complete it. Forget the fade afterwards so the
    // item shows again if it is undone.
    setTimeout(async () => {
      await (occ.occurrenceKey ? actions.toggleComplete(occ, true) : actions.toggleComplete(occ.series, true));
      setCompleting((s) => {
        const next = new Set(s);
        next.delete(occ.key);
        return next;
      });
    }, 350);
  };

  /** One item of any list. `late` adds the quick reschedule. */
  const row = (i: Instance, state: "open" | "late" | "done", info: React.ReactNode) => {
    const occ = occOf(i);
    const t = i.item;
    const checked = state === "done" || completing.has(occ.key);
    const leaving = completing.has(occ.key);
    // One day of a repeating item can't be dragged to a new time from here.
    const draggable = state !== "done" && !i.series.rrule && (state === "late" || !t.start);
    const open = () => setPanel({ mode: "details", occ });
    return (
      <li
        key={occ.key}
        onPointerDown={(e) => {
          if (!draggable || (e.target as HTMLElement).closest("button")) return;
          arm({ type: "task", task: i.series }, e, open);
        }}
        onClick={(e) => !draggable && !(e.target as HTMLElement).closest("button") && open()}
        className={`ss-card group overflow-hidden px-2.5 py-2.5 transition hover:brightness-110 ${draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${leaving ? "scale-95 opacity-0" : ""} ${
          drag?.payload.type === "task" && drag.payload.task.id === t.id ? "opacity-40" : ""
        }`}
        style={{ transitionDuration: leaving ? "350ms" : undefined, boxShadow: `inset 5px 0 0 ${occ.color}` }}
      >
        <div className="flex items-center gap-2">
          <button
            aria-label={state === "done" ? `Mark ${t.title} as not done` : `Complete ${t.title}`}
            title={state === "done" ? "Mark as not done" : "Mark as done"}
            onClick={() => (state === "done" ? untick(occ) : complete(occ))}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border-2 transition ${checked ? "border-accent bg-accent text-on-accent" : "border-muted hover:border-accent"}`}
          >
            {checked && <Icon name="check" size={12} strokeWidth={3} />}
          </button>
          <div className="min-w-0 flex-1" role="link" tabIndex={0} aria-label={`Open ${t.title}`} onKeyDown={(e) => e.key === "Enter" && open()}>
            <div className={`truncate text-sm font-bold ${state === "done" ? "text-muted line-through" : ""}`}>{t.title}</div>
            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
              {info}
              {state === "done" && t.completedBy === "assistant" && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-container px-1.5 font-bold" title="Done by your assistant">
                  <Icon name="bot" size={10} /> Assistant
                </span>
              )}
              {i.series.rrule && <Icon name="repeat" size={10} />}
              {state !== "done" && <PriorityTag priority={t.priority} />}
            </div>
          </div>
          <button
            aria-label={`Delete ${t.title}`}
            title="Delete"
            onClick={() => removeOcc(occ)}
            className="shrink-0 rounded-[6px] p-1 text-muted opacity-0 transition hover:bg-danger/20 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
          >
            <Icon name="trash" size={14} />
          </button>
          {draggable && <Icon name="grip" size={14} className="shrink-0 text-muted opacity-0 group-hover:opacity-100" />}
        </div>
        {state === "late" && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-7" role="group" aria-label={`Reschedule ${t.title}`}>
            {rescheduleOptions(occ, now).map((o) => (
              <button key={o.label} type="button" title={o.hint} onClick={() => actions.reschedule(occ, o.start)} className={CHIP}>
                {o.label}
              </button>
            ))}
            <button type="button" title="Pick another time" onClick={() => setPanel({ mode: "details", occ, editing: true })} className={CHIP}>
              Other…
            </button>
          </div>
        )}
      </li>
    );
  };

  const clock = (text: string) => (
    <span className="inline-flex items-center gap-0.5">
      <Icon name="clock" size={10} />
      {text}
    </span>
  );
  const day = (d: Date) => fmtDate(d, { weekday: "short", month: "short", day: "numeric" });

  const dropActive = drag && drag.payload.type !== "task" && drag.payload.occ.owner === "me" && !drag.payload.occ.series.rrule;
  const overDrop = dropActive && drag?.hover?.type === "tasks";

  return (
    <div className="flex h-full flex-col" data-drop-tasks>
      <PanelHeader title="To-dos" subtitle="Drag one onto the calendar to give it a time" onClose={() => setPanelOpen(false)} />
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
            placeholder="Add a to-do… (try “Gym 1h”)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="New to-do"
            data-quick="task"
          />
          {/* Adds what's typed; with nothing typed it opens the full form. */}
          <button type="button" onClick={() => (text.trim() ? add() : openForm())} aria-label={text.trim() ? "Add to-do" : "New to-do"} title={text.trim() ? "Add to-do" : "New item with details"} className="shrink-0 rounded-[8px] bg-accent px-3 text-on-accent hover:brightness-110">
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
        {overdue.length > 0 && (
          <Fold title="Overdue" count={overdue.length} {...fold("overdue")}>
            <ul className="space-y-1.5">{overdue.map((i) => row(i, "late", <span className="font-bold text-danger">{i.item.start ? `ended ${i.item.allDay ? day(addDays(i.end, -1)) : `${day(i.end)}, ${fmtTime(i.end)}`}` : `due ${day(i.start)}`}</span>))}</ul>
          </Fold>
        )}

        <Fold title="To do" count={unscheduled.length} {...fold("todo")}>
          {!loaded.tasks ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="ss-skeleton h-12" />
              ))}
            </div>
          ) : unscheduled.length === 0 ? (
            <Empty action={<Button size="sm" variant="outline" onClick={() => focusQuick("task")}>Add a to-do</Button>}>Nothing to do. Enjoy it! ✨</Empty>
          ) : (
            <ul className="space-y-1.5">
              {unscheduled.map((t) =>
                row(
                  { item: t, series: t, start: now, end: now },
                  "open",
                  <>
                    {clock(fmtDuration(t.durationMin ?? 30))}
                    {t.dueDate && <span>due {fmtDate(t.dueDate, { month: "short", day: "numeric" })}</span>}
                  </>,
                ),
              )}
            </ul>
          )}
        </Fold>

        {scheduled.length > 0 && (
          <Fold title="Scheduled" count={scheduled.length} {...fold("scheduled")}>
            <ul className="space-y-1.5">
              {scheduled.map((i) =>
                row(
                  i,
                  "open",
                  <>
                    <span className="inline-flex items-center gap-0.5">
                      <Icon name="calendar" size={10} />
                      {i.item.allDay ? day(i.start) : `${day(i.start)}, ${fmtTime(i.start)}`}
                    </span>
                    {!i.item.allDay && clock(fmtDuration(Math.round((i.end.getTime() - i.start.getTime()) / 60_000) || 30))}
                  </>,
                ),
              )}
            </ul>
          </Fold>
        )}

        <Fold title="Done" count={done.length} {...fold("done")}>
          <div className="mb-2 space-y-2">
            <input className="ss-input" placeholder="Search completed…" aria-label="Search completed to-dos" value={doneQuery} onChange={(e) => setDoneQuery(e.target.value)} />
            <Segmented size="sm" value={range} onChange={setRange} options={RANGE_LABELS} />
          </div>
          {shownDone.length === 0 ? <Empty>{done.length === 0 ? "Nothing completed yet." : "Nothing matches."}</Empty> : <ul className="space-y-1.5">{shownDone.map((i) => row(i, "done", <span>{`Done ${day(doneAt(i))}`}</span>))}</ul>}
        </Fold>
      </div>
    </div>
  );
}

const CHIP = "rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ring-line transition hover:bg-container hover:ring-accent";

function toOcc(i: Instance, uid: string, color: string): Occurrence {
  if (i.item.agent) return { key: `a:${i.item.id}`, item: i.item, series: i.series, start: i.start, end: i.end, owner: "agent", ownerId: uid, color, readOnly: true, free: false };
  return { key: `task:${i.series.id}:${i.occurrenceKey ?? ""}`, item: i.item, series: i.series, start: i.start, end: i.end, occurrenceKey: i.occurrenceKey, originalStart: i.originalStart, owner: "me", ownerId: uid, color, readOnly: false, free: false };
}

/** Quick new times for an overdue item: it keeps its time of day, and its length. */
function rescheduleOptions(occ: Occurrence, now: Date): { label: string; hint: string; start: Date }[] {
  const today = startOfDay(now);
  const wholeDay = !occ.item.start || occ.item.allDay;
  const on = (days: number) => {
    const d = addDays(today, days);
    return wholeDay ? d : new Date(d.getFullYear(), d.getMonth(), d.getDate(), occ.start.getHours(), occ.start.getMinutes());
  };
  const soon = new Date(now);
  soon.setMinutes(now.getMinutes() < 30 ? 30 : 60, 0, 0);
  const option = (label: string, start: Date) => ({ label, start, hint: wholeDay ? fmtDate(start, { weekday: "long", month: "short", day: "numeric" }) : `${fmtDate(start, { weekday: "long", month: "short", day: "numeric" })}, ${fmtTime(start)}` });
  return [option("Today", wholeDay ? today : on(0) > now ? on(0) : soon), option("Tomorrow", on(1)), option("Next week", on(7))];
}
