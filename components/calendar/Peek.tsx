"use client";
// A small card with the details of an event that sits behind another one, shown right beside it
// while the pointer rests on it. It only informs: nothing on the calendar moves, and clicks go
// straight through it.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Occurrence } from "@/lib/types";
import { fmtTime } from "@/lib/dates";
import { isTicked, progressOf, sortSubtasks, subtaskTimes } from "@/lib/subtasks";
import { Icon } from "@/components/ui/Icon";
import { useData } from "@/components/providers/DataProvider";

const DELAY = 350;
const W = 220;
const H = 92; // room kept for it; a long title makes it at most this tall
const GAP = 8;
/** Subtasks listed at most, and the height of each. */
const ROWS = 8;
const ROW_H = 17;

/**
 * Directly to the right of the hovered tile, level with its top; directly to its left when the
 * right side has no room. It only moves up or down to stay on screen.
 */
function place(tile: HTMLElement, h: number): { left: number; top: number } {
  const own = tile.getBoundingClientRect();
  const right = own.right + GAP;
  const left = right + W <= innerWidth - GAP ? right : Math.max(GAP, own.left - GAP - W);
  const top = Math.max(GAP, Math.min(own.top, innerHeight - h - GAP));
  return { left, top };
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

  const rows = occ.item.subtasks?.length ?? 0;
  const h = H + (rows ? Math.min(rows, ROWS + 1) * ROW_H + 14 : 0);

  const onPointerEnter = (e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || e.pointerType !== "mouse" || e.buttons) return;
    const tile = e.currentTarget;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => tile.isConnected && setAt(place(tile, h)), DELAY);
  };

  return { onPointerEnter, onPointerLeave: hide, hide, card: at && enabled ? createPortal(<Card occ={occ} at={at} />, document.body) : null };
}

function Card({ occ, at }: { occ: Occurrence; at: { left: number; top: number } }) {
  const { eventTypes } = useData();
  const type = occ.item.typeId ? (eventTypes.find((t) => t.id === occ.item.typeId)?.name ?? occ.item.typeId) : null;
  return (
    <div
      aria-hidden
      className="ss-peek pointer-events-none fixed z-[60] overflow-hidden rounded-md bg-raised py-2 pl-3.5 pr-3 text-text shadow-pop"
      style={{ left: at.left, top: at.top, width: W }}
    >
      <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: occ.color }} />
      <div className="line-clamp-2 break-words text-sm font-semibold leading-tight">{occ.item.title}</div>
      {!occ.item.allDay && (
        <div className="mt-1 text-xs tabular-nums">
          {fmtTime(occ.start)} – {fmtTime(occ.end)}
        </div>
      )}
      {type && <div className="truncate text-xs text-muted">{type}</div>}
      <Subtasks occ={occ} />
    </div>
  );
}

function Subtasks({ occ }: { occ: Occurrence }) {
  const list = sortSubtasks(occ.item.subtasks ?? []);
  if (!list.length) return null;
  const { done, total } = progressOf(occ);
  return (
    <div className="mt-1.5 border-t border-[var(--rule)] pt-1.5 text-xs leading-[17px]">
      {list.slice(0, ROWS).map((s) => {
        const t = subtaskTimes(occ, s);
        const ticked = isTicked(occ, s.id);
        return (
          <div key={s.id} className={`flex items-center gap-1.5 ${ticked ? "text-muted" : ""}`}>
            <span className="flex w-3 shrink-0 justify-center">{ticked ? <Icon name="check" size={11} strokeWidth={3} /> : <span className="h-1 w-1 rounded-full bg-current" />}</span>
            <span className={`min-w-0 flex-1 truncate ${ticked ? "line-through" : ""}`}>{s.title}</span>
            {t && <span className="shrink-0 tabular-nums text-muted">{fmtTime(t.start)}</span>}
          </div>
        );
      })}
      {total > ROWS && <div className="text-muted">+{total - ROWS} more · {done} of {total} done</div>}
    </div>
  );
}
