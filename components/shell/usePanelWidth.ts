"use client";
// Width of the side panel: dragged by its edge, remembered on this device.
import { useCallback, useEffect, useRef, useState } from "react";

export const PANEL_DEFAULT = 340;
export const PANEL_MIN = 280;
export const PANEL_MAX = 640;
const KEY = "syncspace.panelWidth";
/** The calendar always keeps at least this much room next to the panel. */
const CALENDAR_MIN = 420;

function clamp(w: number): number {
  const room = typeof window === "undefined" ? PANEL_MAX : window.innerWidth - CALENDAR_MIN;
  return Math.round(Math.max(PANEL_MIN, Math.min(w, PANEL_MAX, Math.max(room, PANEL_MIN))));
}

export function usePanelWidth() {
  const [width, setWidth] = useState(PANEL_DEFAULT);
  const [dragging, setDragging] = useState(false);
  const latest = useRef(PANEL_DEFAULT);
  const stop = useRef<(() => void) | null>(null);

  const apply = useCallback((w: number, save: boolean) => {
    latest.current = clamp(w);
    setWidth(latest.current);
    if (save) localStorage.setItem(KEY, String(latest.current));
  }, []);

  useEffect(() => {
    const saved = Number(localStorage.getItem(KEY));
    if (saved) apply(saved, false);
    // A smaller window may no longer fit the saved width; a bigger one gets it back.
    const onResize = () => apply(Number(localStorage.getItem(KEY)) || PANEL_DEFAULT, false);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      stop.current?.();
    };
  }, [apply]);

  /** The panel is on the left, so dragging its right edge to the right makes it wider. */
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const from = e.clientX;
      const start = latest.current;
      let moved = false;
      const move = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - from) < 3) return;
        moved = true;
        apply(start + ev.clientX - from, false);
      };
      const end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        stop.current = null;
        setDragging(false);
        if (moved) apply(latest.current, true);
      };
      stop.current?.();
      stop.current = end;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      setDragging(true);
    },
    [apply],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const step = e.key === "ArrowLeft" ? -20 : e.key === "ArrowRight" ? 20 : 0;
      if (!step) return;
      e.preventDefault();
      e.stopPropagation(); // the arrows also page the calendar
      apply(latest.current + step, true);
    },
    [apply],
  );

  const reset = useCallback(() => {
    localStorage.removeItem(KEY);
    apply(PANEL_DEFAULT, false);
  }, [apply]);

  return { width, dragging, handle: { onPointerDown, onKeyDown, onDoubleClick: reset } };
}
