"use client";
// Infinite, horizontally scrolling time grid for the N days view.
// Every day is an integer index from `base`, so there's no list to grow: only the visible
// days plus a buffer are rendered, columns are viewport width ÷ day count, and scrolling
// snaps to day boundaries. The first visible day is reported back as the calendar anchor.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, atMinutes, DAY, dayKey, fmtDate, fmtHour, fmtTime, minutesOfDay, parseDayKey, sameDay, snapMinutes, startOfDay } from "@/lib/dates";
import type { Occurrence, Subtask } from "@/lib/types";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { dropRange } from "./dropMath";
import { canTick, isDone } from "@/lib/completion";
import { layoutDay } from "./layout";
import { usePeek } from "./Peek";
import { SubtaskLayer, SubtaskSketch, type Sketch } from "./SubtaskLayer";
import { canTickSubtasks, clockMinutes, dragTimes, newSubtaskId, placeSubtasks, progressOf } from "@/lib/subtasks";
import { heatSegmentsFor, type MemberBusy } from "./useHeatmap";
import { Icon } from "@/components/ui/Icon";
import { PriorityBadge } from "@/components/ui/Priority";
import { SharedFaces } from "@/components/ui/ui";
import { useMe } from "@/components/providers/AuthProvider";
import { useItemActions } from "./useItemActions";

export const HOUR_PX = 60; // same as the phone
const DAY_PX = HOUR_PX * 24;
const minToPx = (m: number) => (m / 60) * HOUR_PX;
const GUTTER = 66;
const HEADER_H = 36;
/** Virtual strip length in days (~±5.5 years around `base`); re-centred when you get near an end. */
const TOTAL = 4000;
const HALF = TOTAL / 2;
const EDGE_ZONE = 56;
/** How close (px) the pointer must come to a day column's right edge to slide the tile beside it over (see .ss-event-edge). */
const EDGE_REVEAL = 26;
/** The all-day strip grows to this many rows; a day with more scrolls inside it. */
const ALLDAY_MAX = 8;

export interface HeatProps {
  busy: Record<string, MemberBusy>;
  included: string[];
  names: Record<string, string>;
}

interface Props {
  /** Days per screen: 1, 3 or 7. */
  count: number;
  /** First visible day. */
  anchor: Date;
  onAnchorChange: (d: Date) => void;
  occurrences: Occurrence[];
  heat: HeatProps | null;
  onOpen: (occ: Occurrence) => void;
  loading?: boolean;
}

const indexOf = (base: Date, d: Date) => Math.round((startOfDay(d).getTime() - base.getTime()) / DAY);
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TimeGrid({ count, anchor, onAnchorChange, occurrences, heat, onOpen, loading }: Props) {
  const { draft, setPanel, heatGroupId, drawForAgent, openDay, panel } = useCalendar();
  const { drag, refresh } = useDrag();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [sel, setSel] = useState<{ a: { day: Date; min: number }; b: { day: Date; min: number }; moved: boolean } | null>(null);

  const [base, setBase] = useState(() => addDays(startOfDay(anchor), -HALF));
  const [colW, setColW] = useState(0);
  /** Height of the horizontal scrollbar, which is pushed below a clipped edge to hide it. */
  const [hBar, setHBar] = useState(0);
  /** Scroll position in days (fractional). Drives which columns render, so snap targets exist before we scroll to them. */
  const [scrollPos, setScrollPos] = useState(HALF);
  /** Index of the day we last reported (or scrolled to) as the anchor. */
  const reported = useRef(HALF);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didInitY = useRef(false);

  useEffect(() => {
    // Often enough that the time shown turns over soon after the minute does.
    const t = setInterval(() => setNow((prev) => (fmtTime(prev) === fmtTime(new Date()) ? prev : new Date())), 5_000);
    return () => clearInterval(t);
  }, []);

  // Column width = visible width ÷ day count; re-measured on resize.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setColW(Math.max(40, (el.clientWidth - GUTTER) / count));
      setHBar(el.offsetHeight - el.clientHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [count]);

  // Keep the reported first day pinned to the left edge when the width or base changes.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !colW) return;
    // A scroll still settling would read the new position with the old width, and change the date.
    if (settleTimer.current) clearTimeout(settleTimer.current);
    el.scrollLeft = reported.current * colW;
    if (!didInitY.current) {
      didInitY.current = true;
      const today = new Date();
      const showsToday = indexOf(base, today) >= reported.current && indexOf(base, today) < reported.current + count;
      el.scrollTop = minToPx(Math.max(0, showsToday ? minutesOfDay(today) - 120 : 8 * 60 - 30));
    }
  }, [colW, base, count]);

  // Anchor changed from outside (Today, arrows, keyboard): glide there.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !colW) return;
    const idx = indexOf(base, anchor);
    if (idx < count * 2 || idx > TOTAL - count * 3) {
      // Far outside the strip: re-centre on the anchor (the layout effect above scrolls).
      reported.current = HALF;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- re-centre the virtual strip on a far-away anchor
      setScrollPos(HALF);
      setBase(addDays(startOfDay(anchor), -HALF));
      return;
    }
    if (idx === reported.current) return;
    const far = Math.abs(idx - reported.current) > count * 2;
    reported.current = idx;
    if (far) {
      // Long jump: pause snapping (the browser would otherwise re-snap to whichever columns
      // were rendered mid-swap), render the target days, then move there instantly.
      el.style.scrollSnapType = "none";
      setScrollPos(idx);
      requestAnimationFrame(() => {
        el.scrollLeft = idx * colW;
        requestAnimationFrame(() => (el.style.scrollSnapType = "x mandatory"));
      });
    } else {
      el.scrollTo({ left: idx * colW, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [anchor, base, colW, count]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !colW) return;
    setScrollPos(el.scrollLeft / colW);
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      const idx = Math.round(el.scrollLeft / colW);
      if (idx < count * 2 || idx > TOTAL - count * 3) {
        reported.current = HALF;
        setScrollPos(HALF);
        setBase((b) => addDays(b, idx - HALF));
        onAnchorChange(addDays(base, idx));
        return;
      }
      if (idx !== reported.current) {
        reported.current = idx;
        onAnchorChange(addDays(base, idx));
      }
    }, 140);
  };

  // Only the visible days plus one screen either side are rendered.
  const first = Math.floor(scrollPos + 0.001);
  const from = Math.max(0, first - count);
  const to = Math.min(TOTAL, first + count * 2 + 1);
  const days = useMemo(() => {
    const out: { i: number; d: Date; key: string }[] = [];
    for (let i = from; i < to; i++) {
      const d = addDays(base, i);
      out.push({ i, d, key: dayKey(d) });
    }
    return out;
  }, [from, to, base]);

  const { timed, allDay } = useMemo(() => {
    const timed = new Map<string, Occurrence[]>();
    const allDay = new Map<string, Occurrence[]>();
    for (const { d, key } of days) {
      timed.set(key, []);
      allDay.set(key, []);
      const ds = d.getTime();
      const de = addDays(d, 1).getTime();
      for (const o of occurrences) {
        if (o.start.getTime() >= de || o.end.getTime() <= ds) continue;
        (o.item.allDay ? allDay : timed).get(key)!.push(o);
      }
    }
    return { timed, allDay };
  }, [days, occurrences]);

  // The strip fits the fullest day in view, also one that is only partly in view.
  const lastInView = Math.ceil(scrollPos + count - 0.01);
  const maxAllDay = Math.max(0, ...days.filter(({ i }) => i >= first && i < lastInView).map(({ key }) => allDay.get(key)?.length ?? 0));
  const allDayH = Math.max(30, 6 + Math.min(maxAllDay, ALLDAY_MAX) * 23);

  // ----- range highlight (drag on empty grid) -----
  const selRange = sel ? orderSel(sel.a, sel.b) : null;
  const selUpdate = useRef<((x: number, y: number) => void) | null>(null);
  const pointToSlot = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-slot-day]");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { day: parseDayKey(el.dataset.slotDay!), min: Math.max(0, Math.min(1440, ((y - r.top) / r.height) * 1440)) };
  };

  const onGridPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || drag) return;
    const p = pointToSlot(e.clientX, e.clientY);
    if (!p) return;
    e.preventDefault();
    const start = { day: p.day, min: Math.floor(p.min / 15) * 15 };
    setSel({ a: start, b: start, moved: false });
    const update = (x: number, y: number) => {
      const q = pointToSlot(x, y);
      if (q) setSel((s) => (s ? { ...s, b: { day: q.day, min: q.min }, moved: s.moved || Math.abs(q.min - p.min) > 5 || !sameDay(q.day, p.day) } : s));
    };
    selUpdate.current = update;
    const move = (ev: PointerEvent) => update(ev.clientX, ev.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      selUpdate.current = null;
      setSel((s) => {
        if (s) {
          let range = orderSel(s.a, s.b);
          if (!s.moved) {
            const st = atMinutes(s.a.day, Math.floor(s.a.min / 30) * 30);
            range = { start: st, end: new Date(st.getTime() + 60 * 60_000) };
          }
          // Defer so we don't update another component during this state update.
          setTimeout(() => setPanel({ mode: "new", draft: { start: range.start, end: range.end, allDay: false, groupId: heatGroupId, forAgent: drawForAgent } }), 0);
        }
        return null;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ----- free strip at a column's right edge -----
  // Tiles fill the column; when the pointer comes near its right edge, only the
  // tile(s) at the pointer's height slide over to uncover a strip you can drag
  // in to add an event next to them. Classes are toggled on the elements
  // directly, so moving the mouse doesn't re-render the grid.
  const onColumnPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const col = e.currentTarget;
    const near = !drag && e.pointerType === "mouse" && col.getBoundingClientRect().right - e.clientX < EDGE_REVEAL;
    col.querySelectorAll<HTMLElement>(".ss-event").forEach((tile) => {
      let edge = false;
      if (near) {
        const r = tile.getBoundingClientRect();
        edge = e.clientY >= r.top && e.clientY <= r.bottom;
      }
      if (edge !== tile.classList.contains("ss-event-edge")) tile.classList.toggle("ss-event-edge", edge);
    });
  };
  const onColumnPointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.querySelectorAll(".ss-event-edge").forEach((t) => t.classList.remove("ss-event-edge"));
  };

  // ----- auto-scroll when dragging near the left/right edge -----
  const dragging = !!drag || !!sel;
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);
  useEffect(() => {
    if (!dragging) return;
    const pointer = { x: -1, y: -1 };
    const move = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    };
    window.addEventListener("pointermove", move);
    let raf = 0;
    const tick = () => {
      const el = scrollRef.current;
      if (el && pointer.x >= 0) {
        const r = el.getBoundingClientRect();
        let dx = 0;
        if (pointer.y > r.top && pointer.y < r.bottom) {
          if (pointer.x <= r.right && pointer.x > r.right - EDGE_ZONE) dx = (pointer.x - (r.right - EDGE_ZONE)) / EDGE_ZONE;
          else if (pointer.x >= r.left && pointer.x < r.left + GUTTER + EDGE_ZONE) dx = -Math.min(1, (r.left + GUTTER + EDGE_ZONE - pointer.x) / EDGE_ZONE);
        }
        if (dx) {
          el.scrollLeft += dx * 16;
          refreshRef.current();
          selUpdate.current?.(pointer.x, pointer.y);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
    };
  }, [dragging]);

  // Snapping is paused while dragging; settle onto a day boundary afterwards.
  useEffect(() => {
    const el = scrollRef.current;
    if (dragging || !el || !colW) return;
    const idx = Math.round(el.scrollLeft / colW);
    if (Math.abs(el.scrollLeft - idx * colW) > 1) el.scrollTo({ left: idx * colW, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [dragging, colW]);

  const preview = drag && drag.hover?.type === "slot" ? dropRange(drag.payload, drag.hover) : null;
  const draggingKey = drag && drag.payload.type !== "task" ? drag.payload.occ.key : null;
  /** The event open in the side panel: ringed and lifted, the rest dimmed. */
  const selectedKey = panel.mode === "details" ? panel.occ.key : null;
  const highlight = selRange ?? (draft && !draft.allDay ? { start: draft.start, end: draft.end } : null);
  const stripW = TOTAL * colW;
  const colStyle = (i: number): React.CSSProperties => ({ position: "absolute", top: 0, bottom: 0, left: i * colW, width: colW });

  return (
    <div className="relative h-full min-h-0 select-none overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="overflow-auto overscroll-x-contain"
        // Taller than the wrapper by the scrollbar height, so the horizontal scrollbar sits
        // below the clipped edge (CSS can't hide just one axis's scrollbar everywhere).
        style={{ height: `calc(100% + ${hBar}px)`, scrollSnapType: dragging ? "none" : "x mandatory", scrollPaddingLeft: GUTTER }}
      >
        <div style={{ width: GUTTER + stripW }}>
          {/* Day headers (sticky top) */}
          <div className="sticky top-0 z-40 flex bg-bg shadow-[0_0_0_1px_var(--bg)]">
            <div className="sticky left-0 z-10 shrink-0 bg-bg" style={{ width: GUTTER, height: HEADER_H }} />
            <div className="relative" style={{ width: stripW, height: HEADER_H }}>
              {days.map(({ i, d, key }) => {
                const isToday = sameDay(d, now);
                return (
                  <button
                    key={key}
                    style={colStyle(i)}
                    onClick={() => openDay(d)}
                    className={`group flex items-center justify-center overflow-hidden whitespace-nowrap ${colW < 56 ? "" : "gap-1"}`}
                    title="Start on this day"
                  >
                    <span className={`text-xs ${isToday ? "font-bold" : "text-muted"}`}>
                      {/* Narrow columns have room for one short word. */}
                      {d.getDate() === 1 && colW < 96 ? "" : fmtDate(d, { weekday: colW < 56 ? "narrow" : "short" })}
                      {d.getDate() === 1 && `${colW < 96 ? "" : ", "}${fmtDate(d, { month: "short" })}`}
                    </span>
                    <span className={`flex h-6 min-w-6 items-center justify-center rounded-tile px-1 text-sm font-bold tabular-nums transition ${isToday ? "bg-accent text-on-accent" : "group-hover:bg-text/10"}`}>
                      {d.getDate()}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* All-day row (sticky below the headers) */}
          <div className="sticky z-40 flex border-b border-[var(--rule)] bg-bg" style={{ top: HEADER_H }}>
            <div className="sticky left-0 z-10 flex shrink-0 items-start justify-end bg-bg pr-2.5 pt-1.5 text-2xs text-muted transition-[height] duration-200 ease-out motion-reduce:transition-none" style={{ width: GUTTER, height: allDayH }}>
              All day
            </div>
            <div className="relative overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none" style={{ width: stripW, height: allDayH }}>
              {days.map(({ i, d, key }) => {
                const list = allDay.get(key) ?? [];
                const target = drag?.hover?.type === "allday" && sameDay(drag.hover.day, d);
                const isDraft = draft?.allDay && draft.start <= d && draft.end > d;
                return (
                  <div
                    key={key}
                    data-allday-day={key}
                    style={colStyle(i)}
                    onClick={(e) => {
                      if (e.target !== e.currentTarget) return;
                      setPanel({ mode: "new", draft: { start: startOfDay(d), end: addDays(startOfDay(d), 1), allDay: true, groupId: heatGroupId, forAgent: drawForAgent } });
                    }}
                    className={`space-y-0.5 ${list.length > ALLDAY_MAX ? "overflow-y-auto overscroll-y-contain" : "overflow-hidden"} p-0.5 transition ${target ? "bg-accent/20" : isDraft ? "bg-accent/15" : ""}`}
                  >
                    {list.map((o) => (
                      <AllDayChip key={o.key} occ={o} day={d} onOpen={onOpen} dragging={draggingKey === o.key} selected={selectedKey === o.key} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Hours */}
          <div className="flex">
            <div className="sticky left-0 z-30 shrink-0 bg-bg" style={{ width: GUTTER, height: DAY_PX }}>
              <div className="relative h-full">
                {Array.from({ length: 23 }, (_, h) => h + 1).map((h) => (
                  <div key={h} className="absolute right-2.5 -translate-y-1/2 text-2xs tabular-nums text-muted" style={{ top: minToPx(h * 60) }}>
                    {fmtHour(h)}
                  </div>
                ))}
                {/* A solid pill over the hour labels, as on the phone. */}
                <div
                  className="absolute inset-x-0.5 flex h-5 -translate-y-1/2 items-center justify-center whitespace-nowrap rounded-tile bg-now text-2xs font-semibold tabular-nums"
                  style={{ top: minToPx(minutesOfDay(now)), color: "var(--on-now)" }}
                >
                  {fmtTime(now)}
                </div>
              </div>
            </div>
            <div className="relative" style={{ width: stripW, height: DAY_PX }}>
              {days.map(({ i, d, key }) => {
                const placed = layoutDay(timed.get(key) ?? [], d);
                const isToday = sameDay(d, now);
                return (
                  <div
                    key={key}
                    data-slot-day={key}
                    onPointerDown={onGridPointerDown}
                    onPointerMove={onColumnPointerMove}
                    onPointerLeave={onColumnPointerLeave}
                    className={`ss-hours cursor-crosshair border-l border-[var(--rule)] ${isToday ? "bg-text/[0.035]" : ""}`}
                    style={{ ...colStyle(i), scrollSnapAlign: "start", ["--hour-h" as string]: `${HOUR_PX}px` }}
                  >
                    {heat && <HeatColumn day={d} heat={heat} />}

                    {highlight && <RangeBlock day={d} start={highlight.start} end={highlight.end} label={!!selRange || !!draft} />}

                    {placed.map((p) => (
                      <EventBlock key={p.occ.key} p={p} day={d} onOpen={onOpen} dragging={draggingKey === p.occ.key} selected={selectedKey === p.occ.key} dimmed={!!selectedKey && selectedKey !== p.occ.key} />
                    ))}

                    {preview && !preview.allDay && <PreviewBlock day={d} start={preview.start} end={preview.end} />}

                    {isToday && (
                      <div className="pointer-events-none absolute left-0 right-0 z-20" style={{ top: minToPx(minutesOfDay(now)) }}>
                        <div className="absolute -left-1 -top-[5px] h-2.5 w-2.5 rounded-full bg-now" />
                        <div className="h-[2px] bg-now" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {/* Keeps the last hour above the clipped edge. */}
          <div style={{ height: hBar }} />
        </div>
      </div>
      {loading && (
        <div className="pointer-events-none absolute right-4 top-[72px] z-50 flex items-center gap-2 rounded-sm bg-raised/90 px-2 py-1 text-xs text-muted">
          <span className="ss-spinner !h-3 !w-3" /> Loading
        </div>
      )}
    </div>
  );
}

function orderSel(a: { day: Date; min: number }, b: { day: Date; min: number }) {
  const da = atMinutes(a.day, snapMinutes(a.min));
  const db = atMinutes(b.day, snapMinutes(b.min));
  const s = da <= db ? da : db;
  let e = da <= db ? db : da;
  if (e.getTime() - s.getTime() < 15 * 60_000) e = new Date(s.getTime() + 15 * 60_000);
  if (s.getTime() === e.getTime()) e = new Date(s.getTime() + 30 * 60_000);
  return { start: s, end: e };
}

function clipToDay(day: Date, start: Date, end: Date) {
  const ds = day.getTime();
  const de = addDays(day, 1).getTime();
  if (start.getTime() >= de || end.getTime() <= ds) return null;
  const s = Math.max(start.getTime(), ds);
  const e = Math.min(end.getTime(), de);
  return { top: (s - ds) / 60_000, height: (e - s) / 60_000 };
}

function RangeBlock({ day, start, end, label }: { day: Date; start: Date; end: Date; label: boolean }) {
  const c = clipToDay(day, start, end);
  if (!c) return null;
  return (
    <div
      className="pointer-events-none absolute left-0.5 right-0.5 z-10 rounded-tile border-2 border-accent bg-accent/25 shadow-[0_0_0_4px_rgb(var(--heat)/0.12)]"
      style={{ top: minToPx(c.top), height: Math.max(minToPx(c.height), 12) }}
    >
      {label && sameDay(day, start) && (
        <div className="px-1.5 py-0.5 text-2xs font-semibold text-text">
          {fmtTime(start)} – {fmtTime(end)}
        </div>
      )}
    </div>
  );
}

function PreviewBlock({ day, start, end }: { day: Date; start: Date; end: Date }) {
  const c = clipToDay(day, start, end);
  if (!c) return null;
  return (
    <div
      className="pointer-events-none absolute left-0.5 right-0.5 z-30 rounded-tile border-2 border-dashed border-accent bg-accent/35 shadow-pop"
      style={{ top: minToPx(c.top), height: Math.max(minToPx(c.height), 14) }}
    >
      {sameDay(day, start) && <div className="px-1.5 py-0.5 text-2xs font-semibold">{fmtTime(start)} – {fmtTime(end)}</div>}
    </div>
  );
}

const HeatColumn = memo(function HeatColumn({ day, heat }: { day: Date; heat: HeatProps }) {
  const slots = heatSegmentsFor(day, heat.busy, heat.included);
  if (!heat.included.length) return null;
  return (
    <div className="absolute inset-0">
      {slots.map((s, i) => {
        const frac = s.free.length / s.total;
        return (
          <div
            key={i}
            title={
              s.total === 1
                ? `${fmtTime(s.start)} · ${heat.names[heat.included[0]] ?? "…"} is ${s.free.length ? "free" : "busy"}`
                : `${fmtTime(s.start)} · ${s.free.length}/${s.total} free${s.free.length ? `: ${s.free.map((u) => heat.names[u] ?? "…").join(", ")}` : ""}`
            }
            className="absolute left-0 right-0"
            style={{
              top: minToPx(s.startMin),
              height: minToPx(s.endMin - s.startMin),
              // Same curve as the phone: darker = more people free. One friend is only ever free or not: a light tint.
              background: frac > 0 ? `rgb(var(--heat) / ${s.total === 1 ? 0.19 : (0.05 + 0.4 * frac * frac).toFixed(3)})` : undefined,
            }}
          />
        );
      })}
    </div>
  );
});

function textColorFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#111" : "#fff";
}

/** Whether Shift is held, while `on`. */
function useShiftKey(on: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on) return;
    const read = (e: KeyboardEvent | PointerEvent) => setHeld(e.shiftKey);
    const off = () => setHeld(false);
    window.addEventListener("keydown", read);
    window.addEventListener("keyup", read);
    window.addEventListener("pointermove", read); // it was already down when the pointer came in
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", read);
      window.removeEventListener("keyup", read);
      window.removeEventListener("pointermove", read);
      window.removeEventListener("blur", off);
      off();
    };
  }, [on]);
  return on && held;
}

/**
 * Shift and drag inside an event: on empty space it draws a new subtask, which then asks for its name; on a
 * subtask it moves that one. Both stay inside the event, on this day of it.
 */
function useSketch(o: Occurrence, day: Date, fromMin: number, onOpen: (o: Occurrence) => void) {
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const { saveSubtasks } = useItemActions();
  const { panel, refreshOpen, closePanel } = useCalendar();
  const subtasks = o.item.subtasks ?? [];

  const commit = async (list: Subtask[]) => {
    const scope = await saveSubtasks(o, list, () => setSketch(null));
    if (!scope || panel.mode !== "details" || panel.occ.key !== o.key) return;
    // The event open beside it: from here on it belongs to a new series, or it just has the new list.
    if (scope === "following") closePanel();
    else refreshOpen({ ...o, item: { ...o.item, subtasks: list, ownSubtasks: scope === "this" }, series: scope === "this" ? o.series : { ...o.series, subtasks: list } });
  };

  /** False when there is no room for one, so it is an ordinary press. */
  const begin = (e: React.PointerEvent<HTMLElement>): boolean => {
    const hi = Math.min(clockMinutes(o.start, o.end), clockMinutes(o.start, addDays(day, 1)));
    if (e.button !== 0 || hi - fromMin < 5) return false;
    const tile = e.currentTarget;
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-subtask-id]")?.dataset.subtaskId;
    const moving = subtasks.find((s) => s.id === id);
    const times = dragTimes(minutesOfDay(o.start), fromMin, hi);
    const minuteAt = (y: number) => fromMin + ((y - tile.getBoundingClientRect().top) / HOUR_PX) * 60;
    const downY = e.clientY;
    const down = minuteAt(downY);
    // One without a time gets half an hour where it is dropped.
    const length = moving?.startMin === undefined ? Math.min(30, hi - fromMin) : moving.endMin! - moving.startMin;
    const grab = moving?.startMin === undefined ? 0 : down - moving.startMin;
    let now: Sketch | null = null;

    const move = (ev: PointerEvent) => {
      if (!now && Math.abs(ev.clientY - downY) < 5) return;
      const at = minuteAt(ev.clientY);
      now = moving ? { id, title: moving.title, ...times.move(at - grab, length) } : { title: "", ...times.draw(down, at) };
      setSketch(now);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
    };
    const cancel = () => {
      stop();
      setSketch(null);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation(); // it only ends the drag
      cancel();
    };
    const up = () => {
      stop();
      if (!now) return onOpen(o);
      if (!moving) return setSketch({ ...now, naming: true });
      const { startMin, endMin } = now;
      if (startMin === moving.startMin) return setSketch(null);
      void commit(subtasks.map((s) => (s.id === id ? { ...s, startMin, endMin } : s)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    window.getSelection()?.removeAllRanges();
    return true;
  };

  const name = (title: string) => {
    if (!sketch) return;
    const { startMin, endMin } = sketch;
    setSketch({ title, startMin, endMin });
    void commit([...subtasks, { id: newSubtaskId(), title, startMin, endMin }]);
  };

  return { sketch, setSketch, begin, name };
}

function EventBlock({ p, day, onOpen, dragging, selected, dimmed }: { p: ReturnType<typeof layoutDay>[number]; day: Date; onOpen: (o: Occurrence) => void; dragging: boolean; selected: boolean; dimmed: boolean }) {
  const { arm, drag } = useDrag();
  const o = p.occ;
  const height = Math.max(minToPx(p.height) - 2, 16);
  const subtasks = o.item.subtasks ?? [];
  const { done: ticked, total } = progressOf(o);
  // Hovered (or focused with the keyboard): the block goes hollow and shows its subtasks at their times.
  const [over, setOver] = useState(false);
  const fromMin = Math.max(0, clockMinutes(o.start, day));
  // With Shift held it shows them on any event of mine, ready to draw one or to move one.
  const canSketch = canTickSubtasks(o);
  const shift = useShiftKey(over && canSketch);
  const { sketch, setSketch, begin, name } = useSketch(o, day, fromMin, onOpen);
  const inside = total || shift || sketch ? placeSubtasks(subtasks, fromMin, height, HOUR_PX / 60) : null;
  const hollow = !drag && !!inside && (!!sketch || (over && (shift || inside.timed.length + inside.untimed.length > 0)));
  // What can't be read in the block itself is in the card beside it.
  const peek = usePeek(o, (p.behind || !!inside?.cramped) && !drag && !shift && !sketch);
  const short = p.height < 40;
  const friend = o.owner === "friend";
  // Overlapping events cascade: each later lane is indented a little and drawn on top. Hovering
  // never reorders them; one that is partly covered shows its details beside the day (Peek.tsx).
  // Tiles stop short of the
  // column's right edge when the pointer nears it beside them (.ss-event-edge), leaving a strip to drag out a new event.
  const step = p.cols > 1 ? Math.min(24, 60 / (p.cols - 1)) : 0;
  const stacked = p.cols > 1;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${o.item.title}, ${fmtTime(o.start)} to ${fmtTime(o.end)}`}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen(o);
      }}
      onClick={() => o.readOnly && onOpen(o)}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setOver(true);
        peek.onPointerEnter(e);
      }}
      onPointerLeave={() => {
        setOver(false);
        peek.onPointerLeave();
      }}
      onFocus={(e) => e.target.matches(":focus-visible") && setOver(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)}
      data-hollow={hollow || undefined}
      onPointerDown={(e) => {
        e.stopPropagation();
        peek.hide();
        if (o.readOnly) return;
        if (e.shiftKey && canSketch && begin(e)) return;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const grabOffsetMin = ((e.clientY - rect.top) / HOUR_PX) * 60;
        arm({ type: "move", occ: o, grabOffsetMin: Math.max(0, grabOffsetMin) }, e, () => onOpen(o));
      }}
      aria-current={selected || undefined}
      className={`ss-event group absolute overflow-hidden rounded-tile text-left ${stacked ? "ss-event-stacked" : ""} ${selected ? "ss-event-selected" : ""} ${dimmed ? "ss-event-dim" : ""} ${
        o.readOnly ? "cursor-pointer" : shift || sketch ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"
      } ${dragging ? "opacity-30" : ""}`}
      style={{
        top: minToPx(p.top) + 1,
        height,
        left: `calc(${p.col} * min(${step}%, 44px) + 2px)`,
        // Later starts above earlier ones; kept under the now line (z-20).
        ["--z" as string]: 10 + Math.min(p.layer, 9),
        ...tileStyle(o),
        ...(hollow ? { background: "var(--bg)", color: "var(--text)", border: `1.5px solid ${o.color}` } : {}),
      }}
    >
      {hollow && <SubtaskLayer occ={o} placed={inside} grab={shift} movingId={sketch?.id} />}
      {hollow && sketch && (
        <SubtaskSketch
          occ={o}
          sketch={sketch}
          top={minToPx(sketch.startMin - fromMin)}
          height={minToPx(sketch.endMin - sketch.startMin)}
          room={height}
          onName={name}
          onCancel={() => setSketch(null)}
        />
      )}
      {!hollow && <div className={`@container flex h-full ${short ? "items-center gap-1.5 px-2" : "flex-col px-2 py-1.5"}`}>
        <div className="flex min-w-0 items-center gap-1.5">
          {canTick(o) && <TaskDot occ={o} />}
          {o.readOnly && !friend && <Icon name="lock" size={10} className="shrink-0 opacity-70" />}
          {o.series.rrule && <Icon name="repeat" size={10} className="shrink-0 opacity-70" />}
          <span className={`min-w-0 flex-1 truncate text-xs font-bold leading-tight ${o.item.completed ? "line-through" : ""}`}>{o.item.title}</span>
          {o.owner === "group" && <Icon name="groups" size={12} className="shrink-0 opacity-75" />}
          {o.owner === "agent" && <Icon name="bot" size={12} className="shrink-0 opacity-80" />}
          {total > 0 && (
            <span className={`shrink-0 text-2xs font-semibold tabular-nums opacity-80 ${short ? "hidden @min-[170px]:inline" : ""}`} title={`${ticked} of ${total} subtasks done`}>
              {ticked}/{total}
            </span>
          )}
          <PriorityBadge priority={o.item.priority} size={10} />
          <OthersFaces occ={o} size={15} />
        </div>
        <span className={`truncate text-2xs tabular-nums opacity-80 ${short ? "shrink-0" : "mt-0.5"}`}>
          {fmtTime(o.start)}
          {!short && ` – ${fmtTime(o.end)}`}
          </span>
        {/* The place gets its own line once there is room for one. */}
        {p.height >= 60 && o.item.location && <span className="truncate text-2xs opacity-80">{o.item.location}</span>}
      </div>}
      {!o.readOnly && (
        <div
          className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize opacity-0 group-hover:opacity-100"
          onPointerDown={(e) => {
            if (e.shiftKey && canSketch) return; // the tile draws a subtask here
            e.stopPropagation();
            arm({ type: "resize", occ: o }, e, () => onOpen(o));
          }}
        >
          <div className="mx-auto mt-0.5 h-1 w-6 rounded-full bg-black/30" />
        </div>
      )}
      {peek.card}
    </div>
  );
}

/**
 * Behind me: ticked off, called off, or over with nothing to tick. Those fade to a tint of their colour, so
 * what is still ahead (or still waiting for a tick) is what stands out.
 */
export const isBehind = (o: Occurrence) => (canTick(o) ? isDone(o) || o.item.agent?.status === "cancelled" : o.item.completed || o.end.getTime() <= Date.now());

/** Checkbox on a tile: click it to mark the item done (or not done) without opening it. */
export function TaskDot({ occ }: { occ: Occurrence }) {
  const actions = useItemActions();
  const done = isDone(occ);
  const canToggle = canTick(occ);
  return (
    <span
      role={canToggle ? "checkbox" : undefined}
      aria-checked={canToggle ? done : undefined}
      aria-label={canToggle ? (done ? "Mark as not done" : "Mark as done") : undefined}
      tabIndex={canToggle ? 0 : undefined}
      title={canToggle ? (done ? "Mark as not done" : "Mark as done") : undefined}
      aria-hidden={canToggle ? undefined : true}
      onPointerDown={(e) => {
        if (canToggle) e.stopPropagation(); // don't start dragging the tile
      }}
      onClick={(e) => {
        if (!canToggle) return;
        e.stopPropagation();
        actions.toggleComplete(occ, !done);
      }}
      onKeyDown={(e) => {
        if (canToggle && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          e.stopPropagation();
          actions.toggleComplete(occ, !done);
        }
      }}
      className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] border-current ${done ? "bg-current" : ""} ${canToggle ? "cursor-pointer hover:scale-110" : ""}`}
    >
      {done && <span style={{ color: occ.owner === "friend" || isBehind(occ) || occ.free ? "var(--bg)" : occ.color }} className="flex"><Icon name="check" size={9} strokeWidth={4} /></span>}
    </span>
  );
}

function AllDayChip({ occ, day, onOpen, dragging, selected }: { occ: Occurrence; day: Date; onOpen: (o: Occurrence) => void; dragging: boolean; selected?: boolean }) {
  const { arm, drag } = useDrag();
  const continues = !sameDay(occ.start, day);
  // No hours to place subtasks at here, so they are listed in the card beside it.
  const { done: ticked, total } = progressOf(occ);
  const peek = usePeek(occ, total > 0 && !drag);
  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen(occ)}
      onPointerEnter={peek.onPointerEnter}
      onPointerLeave={peek.onPointerLeave}
      onPointerDown={(e) => {
        e.stopPropagation();
        peek.hide();
        if (occ.readOnly) return;
        const grabDayOffset = Math.round((startOfDay(day).getTime() - startOfDay(occ.start).getTime()) / 86_400_000);
        arm({ type: "month-move", occ, grabDayOffset }, e, () => onOpen(occ));
      }}
      onClick={() => occ.readOnly && onOpen(occ)}
      className={`flex cursor-pointer items-center gap-1.5 truncate rounded-tile px-1.5 py-0.5 text-2xs font-semibold transition-[box-shadow,opacity] duration-200 ease-out ${selected ? "ring-2 ring-text ring-offset-1 ring-offset-bg" : ""} ${dragging ? "opacity-30" : ""} ${occ.item.completed ? "line-through" : ""}`}
      style={tileStyle(occ)}
    >
      {canTick(occ) && <TaskDot occ={occ} />}
      {continues && "← "}
      {occ.owner === "agent" && <Icon name="bot" size={11} className="shrink-0 opacity-80" />}
      <span className="truncate">{occ.item.title}</span>
      {total > 0 && <span className="shrink-0 tabular-nums opacity-80">{ticked}/{total}</span>}
      <PriorityBadge priority={occ.item.priority} size={9} />
      <OthersFaces occ={occ} size={13} />
      {peek.card}
    </div>
  );
}

/**
 * Faces on a tile: everyone else on a shared event, or the friend who shared one of theirs with
 * me. Nothing for other events.
 */
export function OthersFaces({ occ, size }: { occ: Occurrence; size: number }) {
  const { user } = useMe();
  const uids =
    occ.owner === "shared" ? (occ.participants ?? []).filter((u) => u !== user.uid) : occ.owner === "friend" && occ.sharedBy ? [occ.ownerId] : [];
  if (!uids.length) return occ.owner === "shared" ? <Icon name="friends" size={size - 2} className="shrink-0 opacity-90" /> : null;
  return <SharedFaces uids={uids} size={size} />;
}

export { textColorFor, AllDayChip };

/**
 * Tile colors. Free events (SPEC §3.2: don't count as busy) and friends' events are outlined
 * with a light fill; everything else is a solid block in the event's colour.
 */
export function tileStyle(o: Occurrence): React.CSSProperties {
  // Free events, and a friend's events drawn among mine, are outlined, not filled.
  if (o.free || (o.owner === "friend" && !o.alone)) {
    // The tint sits on an opaque base so a stacked tile doesn't show the one underneath through it.
    return { background: `linear-gradient(${o.color}29, ${o.color}29), var(--bg)`, color: "var(--text)", border: `1.2px solid ${o.color}cc` };
  }
  // The tint sits on an opaque base, as above.
  if (isBehind(o)) return { background: `color-mix(in srgb, ${o.color} 30%, var(--bg))`, color: "color-mix(in srgb, var(--text) 85%, transparent)", ...(o.owner === "agent" ? { border: `1.5px dashed ${o.color}` } : {}) };
  const fg = textColorFor(o.color);
  // The assistant's notes: filled like mine, with a dashed edge (and a bot icon on the tile).
  if (o.owner === "agent") return { background: o.color, color: fg, border: `1.5px dashed ${fg === "#fff" ? "#ffffffb3" : "#111111a0"}` };
  return { background: o.color, color: fg };
}
