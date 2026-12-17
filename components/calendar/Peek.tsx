"use client";
// A small card with the details of an event that sits behind another one, shown beside its day
// while the pointer rests on it. It only informs: nothing on the calendar moves, and clicks go
// straight through it.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Occurrence } from "@/lib/types";
import { fmtTime } from "@/lib/dates";
import { useData } from "@/components/providers/DataProvider";

const DELAY = 350;
const W = 220;
const H = 92; // room kept for it; a long title makes it at most this tall
const GAP = 8;

/** Where it covers the least of the other events: beside the day, as level with the tile as it can be. */
function place(tile: HTMLElement): { left: number; top: number } {
  const day = (tile.closest("[data-slot-day]") ?? tile).getBoundingClientRect();
  const own = tile.getBoundingClientRect();
  const others = [...document.querySelectorAll(".ss-event")].map((e) => e.getBoundingClientRect());
  const beside = [day.right + GAP, day.left - GAP - W].filter((x) => x >= GAP && x + W <= innerWidth - GAP);
  // One day fills the screen: use the day's own free space.
  const lefts = beside.length ? beside : [Math.min(day.right, innerWidth) - W - GAP, Math.max(day.left, 0) + GAP];
  const level = Math.max(GAP, Math.min(own.top, innerHeight - H - GAP));
  let best = { left: lefts[0], top: level, cost: Infinity };
  for (const left of lefts) {
    for (let dy = -240; dy <= 240; dy += 20) {
      const top = level + dy;
      if (top < GAP || top + H > innerHeight - GAP) continue;
      let covered = 0;
      for (const r of others) {
        covered += Math.max(0, Math.min(r.right, left + W) - Math.max(r.left, left)) * Math.max(0, Math.min(r.bottom, top + H) - Math.max(r.top, top));
      }
      const cost = covered + Math.abs(dy) * 4;
      if (cost < best.cost) best = { left, top, cost };
    }
  }
  return best;
}

/** Handlers for the tile, and the card while it shows. */
export function usePeek(occ: Occurrence, enabled: boolean) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setAt(null);
  }, []);
  useEffect(() => hide, [hide]);
  useEffect(() => {
    if (!at) return;
    window.addEventListener("scroll", hide, true);
    window.addEventListener("pointerdown", hide, true);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("pointerdown", hide, true);
    };
  }, [at, hide]);

  const onPointerEnter = (e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || e.pointerType !== "mouse" || e.buttons) return;
    const tile = e.currentTarget;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => tile.isConnected && setAt(place(tile)), DELAY);
  };

  return { onPointerEnter, onPointerLeave: hide, hide, card: at && enabled ? createPortal(<Card occ={occ} at={at} />, document.body) : null };
}

function Card({ occ, at }: { occ: Occurrence; at: { left: number; top: number } }) {
  const { eventTypes } = useData();
  const type = occ.item.typeId ? (eventTypes.find((t) => t.id === occ.item.typeId)?.name ?? occ.item.typeId) : null;
  return (
    <div
      aria-hidden
      className="ss-peek pointer-events-none fixed z-[60] overflow-hidden rounded-[8px] border border-line bg-raised py-2 pl-3.5 pr-3 text-text shadow-xl"
      style={{ left: at.left, top: at.top, width: W }}
    >
      <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: occ.color }} />
      <div className="line-clamp-2 break-words text-[13px] font-extrabold leading-tight">{occ.item.title}</div>
      <div className="mt-1 text-[12px] tabular-nums">
        {fmtTime(occ.start)} – {fmtTime(occ.end)}
      </div>
      {type && <div className="truncate text-[12px] text-muted">{type}</div>}
    </div>
  );
}
