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
import { Button, Empty, PanelHeader, Section } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { DEFAULT_EVENT_COLOR } from "@/components/calendar/useOccurrences";
import type { Item } from "@/lib/types";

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
  const [showScheduled, setShowScheduled] = useState(false);
  const [completing, setCompleting] = useState<Set<string>>(new Set());

  const { unscheduled, scheduled } = useMemo(() => {
    const sort = (a: Item, b: Item) =>
      (b.priority ?? 0) - (a.priority ?? 0) ||
      (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
    return {
      unscheduled: tasks.filter((t) => !t.completed && !t.start).sort(sort),
      scheduled: tasks.filter((t) => !t.completed && t.start && t.start >= startOfDay(new Date())).sort((a, b) => a.start!.getTime() - b.start!.getTime()),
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
    setTimeout(() => actions.toggleComplete(t, true), 350); // let the check animation play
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
        <Section title={`To do · ${unscheduled.length}`}>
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
        </Section>

        {scheduled.length > 0 && (
          <Section
            title={`Scheduled · ${scheduled.length}`}
            action={
              <button className="text-xs font-bold text-muted hover:text-text" onClick={() => setShowScheduled(!showScheduled)}>
                {showScheduled ? "Hide" : "Show"}
              </button>
            }
          >
            {showScheduled && (
              <ul className="space-y-1">
                {scheduled.map((t) => (
                  <li key={t.id} className="group flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-sm hover:bg-raised">
                    <span className="h-2 w-2 rounded-full" style={{ background: (t.typeId && typeMap.get(t.typeId)?.color) || DEFAULT_EVENT_COLOR }} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{t.title}</span>
                    <span className="shrink-0 text-xs text-muted">{fmtDate(t.start!, { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
                    <button
                      aria-label={`Delete ${t.title}`}
                      title="Delete"
                      onClick={() => actions.removeTask(t)}
                      className="shrink-0 rounded-[6px] p-1 text-muted opacity-0 transition hover:bg-danger/20 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}

function taskAsOcc(t: Item, uid: string, color: string) {
  const now = new Date();
  return { key: `task:${t.id}`, item: t, series: t, start: now, end: now, owner: "me" as const, ownerId: uid, color, readOnly: false, free: false };
}
