"use client";
// One pointer-driven drag controller for: tasks → calendar, moving/resizing events,
// moving across month cells, and dragging scheduled tasks back to the task list.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Item, Occurrence } from "@/lib/types";
import { parseDayKey } from "@/lib/dates";

export type DragPayload =
  | { type: "task"; task: Item }
  | { type: "move"; occ: Occurrence; grabOffsetMin: number }
  | { type: "resize"; occ: Occurrence }
  | { type: "month-move"; occ: Occurrence; grabDayOffset: number };

export type Hover =
  | { type: "slot"; day: Date; minutes: number }
  | { type: "allday"; day: Date }
  | { type: "tasks" }
  | null;

interface DragState {
  payload: DragPayload;
  x: number;
  y: number;
  hover: Hover;
}

interface DragCtx {
  drag: DragState | null;
  /** Call from onPointerDown. Becomes a drag after a few pixels of movement; otherwise `onClick` runs. */
  arm: (payload: DragPayload, e: React.PointerEvent, onClick?: () => void) => void;
  /** Re-checks what's under the (unmoved) pointer, e.g. after the calendar auto-scrolls. */
  refresh: () => void;
}

const Ctx = createContext<DragCtx>({ drag: null, arm: () => {}, refresh: () => {} });

function hitTest(x: number, y: number): Hover {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el) return null;
  if (el.closest("[data-drop-tasks]")) return { type: "tasks" };
  const col = el.closest<HTMLElement>("[data-slot-day]");
  if (col) {
    const r = col.getBoundingClientRect();
    const minutes = Math.max(0, Math.min(1439, ((y - r.top) / r.height) * 1440));
    return { type: "slot", day: parseDayKey(col.dataset.slotDay!), minutes };
  }
  const ad = el.closest<HTMLElement>("[data-allday-day]");
  if (ad) return { type: "allday", day: parseDayKey(ad.dataset.alldayDay!) };
  return null;
}

export function DragProvider({ children, onDrop }: { children: React.ReactNode; onDrop: (p: DragPayload, h: Hover) => void }) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const armed = useRef<{ payload: DragPayload; x: number; y: number; onClick?: () => void; active: boolean } | null>(null);
  const onDropRef = useRef(onDrop);
  useEffect(() => {
    onDropRef.current = onDrop;
  }, [onDrop]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const a = armed.current;
      if (!a) return;
      if (!a.active && Math.hypot(e.clientX - a.x, e.clientY - a.y) < 5) return;
      a.active = true;
      e.preventDefault();
      setDrag({ payload: a.payload, x: e.clientX, y: e.clientY, hover: hitTest(e.clientX, e.clientY) });
    };
    const up = (e: PointerEvent) => {
      const a = armed.current;
      armed.current = null;
      document.body.style.userSelect = "";
      if (!a) return;
      if (!a.active) {
        a.onClick?.();
        return;
      }
      const hover = hitTest(e.clientX, e.clientY);
      setDrag(null);
      document.body.style.cursor = "";
      if (hover) onDropRef.current(a.payload, hover);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && armed.current) {
        armed.current = null;
        document.body.style.userSelect = "";
        setDrag(null);
        document.body.style.cursor = "";
      }
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const arm = useCallback<DragCtx["arm"]>((payload, e, onClick) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    armed.current = { payload, x: e.clientX, y: e.clientY, onClick, active: false };
    document.body.style.cursor = payload.type === "resize" ? "ns-resize" : "grabbing";
    // Dragging must not select text (a selection would hijack the next drag).
    document.body.style.userSelect = "none";
    window.getSelection()?.removeAllRanges();
  }, []);

  const refresh = useCallback(() => {
    setDrag((d) => (d ? { ...d, hover: hitTest(d.x, d.y) } : d));
  }, []);

  useEffect(() => {
    if (!drag) document.body.style.cursor = "";
  }, [drag]);

  const title = drag ? (drag.payload.type === "task" ? drag.payload.task.title : drag.payload.occ.item.title) : "";

  return (
    <Ctx.Provider value={{ drag, arm, refresh }}>
      <div className={drag ? "ss-no-select" : undefined} style={{ display: "contents" }}>
        {children}
      </div>
      {/* Cursor chip while not over a calendar slot (the calendar draws its own preview there). */}
      {drag && drag.payload.type !== "resize" && drag.hover?.type !== "slot" && (
        <div
          className="pointer-events-none fixed z-[80] max-w-[220px] truncate rounded-sm bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent shadow-pop"
          style={{ left: drag.x + 12, top: drag.y + 12, transform: "rotate(-2deg)" }}
        >
          {title}
        </div>
      )}
    </Ctx.Provider>
  );
}

export const useDrag = () => useContext(Ctx);
