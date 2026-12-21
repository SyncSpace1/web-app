"use client";
import { useMemo, useState } from "react";
import { canTick } from "@/lib/completion";
import { addDays, dayKey, fmtDate, fmtTime, parseDayKey, sameDay, startOfDay } from "@/lib/dates";
import type { Occurrence } from "@/lib/types";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { dropRange } from "./dropMath";
import { AllDayChip, doneLook, OthersFaces, TaskDot, textColorFor } from "./TimeGrid";

import { PriorityBadge } from "@/components/ui/Priority";
import { Icon } from "@/components/ui/Icon";

const MAX_CHIPS = 3;

export function MonthGrid({ days, anchor, occurrences, onOpen }: { days: Date[]; anchor: Date; occurrences: Occurrence[]; onOpen: (o: Occurrence) => void }) {
  const { setPanel, openDay, draft, heatGroupId, drawForAgent, panel } = useCalendar();
  const { drag, arm } = useDrag();
  const [sel, setSel] = useState<{ a: Date; b: Date } | null>(null);
  const today = new Date();

  const byDay = useMemo(() => {
    const m = new Map<string, Occurrence[]>();
    for (const d of days) m.set(dayKey(d), []);
    for (const o of occurrences) {
      for (const d of days) {
        if (o.start < addDays(d, 1) && o.end > d) m.get(dayKey(d))!.push(o);
      }
    }
    for (const list of m.values()) list.sort((a, b) => Number(b.item.allDay) - Number(a.item.allDay) || a.start.getTime() - b.start.getTime());
    return m;
  }, [days, occurrences]);

  const preview = drag && drag.hover?.type === "allday" ? dropRange(drag.payload, drag.hover) : null;
  const draggingKey = drag && drag.payload.type !== "task" ? drag.payload.occ.key : null;
  const selectedKey = panel.mode === "details" ? panel.occ.key : null;
  const range = sel ? (sel.a <= sel.b ? { s: sel.a, e: sel.b } : { s: sel.b, e: sel.a }) : null;

  const cellAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-allday-day]");
    return el ? parseDayKey(el.dataset.alldayDay!) : null;
  };

  const onCellDown = (e: React.PointerEvent, d: Date) => {
    if (e.button !== 0 || drag) return;
    setSel({ a: d, b: d });
    const move = (ev: PointerEvent) => {
      const c = cellAt(ev.clientX, ev.clientY);
      if (c) setSel((s) => (s ? { ...s, b: c } : s));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setSel((s) => {
        if (s) {
          const [a, b] = s.a <= s.b ? [s.a, s.b] : [s.b, s.a];
          setTimeout(() => setPanel({ mode: "new", draft: { start: startOfDay(a), end: addDays(startOfDay(b), 1), allDay: true, groupId: heatGroupId, forAgent: drawForAgent } }), 0);
        }
        return null;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid shrink-0 grid-cols-7 border-b border-line">
        {days.slice(0, 7).map((d) => (
          <div key={d.getDay()} className="py-2 text-center text-[11px] font-bold uppercase tracking-wider text-muted">
            {fmtDate(d, { weekday: "short" })}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((d) => {
          const list = byDay.get(dayKey(d)) ?? [];
          const inMonth = d.getMonth() === anchor.getMonth();
          const isToday = sameDay(d, today);
          const selected = (range && d >= range.s && d <= range.e) || (draft && draft.start <= d && draft.end > d);
          const dropHere = preview && preview.start <= d && preview.end > d;
          return (
            <div
              key={dayKey(d)}
              data-allday-day={dayKey(d)}
              onPointerDown={(e) => onCellDown(e, d)}
              className={`group relative flex min-h-0 cursor-cell flex-col gap-0.5 overflow-hidden border-b border-l border-line-soft p-1 transition ${
                inMonth ? "" : "bg-black/15"
              } ${selected ? "bg-accent/15" : ""} ${dropHere ? "!bg-accent/25 ring-2 ring-inset ring-accent" : ""}`}
            >
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  openDay(d);
                }}
                className={`mb-0.5 flex h-6 min-w-6 items-center justify-center self-start rounded-full px-1 text-xs font-extrabold transition ${
                  isToday ? "bg-accent text-on-accent" : inMonth ? "text-text hover:bg-container" : "text-muted hover:bg-container"
                }`}
                title="Show from this day"
              >
                {d.getDate() === 1 ? fmtDate(d, { month: "short", day: "numeric" }) : d.getDate()}
              </button>
              {list.slice(0, MAX_CHIPS).map((o) =>
                o.item.allDay ? (
                  <AllDayChip key={o.key} occ={o} day={d} onOpen={onOpen} dragging={draggingKey === o.key} selected={selectedKey === o.key} />
                ) : (
                  <div
                    key={o.key}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && onOpen(o)}
                    onClick={() => o.readOnly && onOpen(o)}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (o.readOnly) return;
                      arm({ type: "month-move", occ: o, grabDayOffset: 0 }, e, () => onOpen(o));
                    }}
                    className={`flex cursor-pointer items-center gap-1 truncate rounded-[6px] px-1 py-0.5 text-[11px] hover:bg-container/60 ${draggingKey === o.key ? "opacity-30" : ""} ${
                      `${doneLook(o)} ${o.item.completed ? "line-through" : ""}`
                    }`}
                  >
                    {canTick(o) && <TaskDot occ={o} />}
                    <span className="h-2 w-2 shrink-0 rounded-full" style={o.free ? { boxShadow: `inset 0 0 0 1.5px ${o.color}` } : { background: o.color }} title={o.free ? "Free" : undefined} />
                    <span className="shrink-0 font-semibold text-muted">{fmtTime(o.start)}</span>
                    {o.owner === "agent" && <Icon name="bot" size={11} className="shrink-0 text-muted" />}
                    <span className="truncate font-bold">{o.item.title}</span>
                    <PriorityBadge priority={o.item.priority} size={9} />
                    <OthersFaces occ={o} size={13} />
                  </div>
                ),
              )}
              {list.length > MAX_CHIPS && (
                <button
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    openDay(d);
                  }}
                  className="self-start rounded-[6px] px-1 text-[11px] font-extrabold text-muted hover:bg-container hover:text-text"
                >
                  +{list.length - MAX_CHIPS} more
                </button>
              )}
              {/* tiny color strip so busy days read at a glance */}
              {list.length > 0 && (
                <div className="pointer-events-none absolute bottom-1 right-1 flex gap-0.5">
                  {list.slice(0, 6).map((o) => (
                    <span key={o.key} className="h-1.5 w-1.5 rounded-full" style={{ background: o.color, color: textColorFor(o.color) }} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
