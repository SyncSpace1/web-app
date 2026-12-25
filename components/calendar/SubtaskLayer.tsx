"use client";
// The inside of an event while it is hovered: its block turns see-through and the subtasks show at their times, in full colour.
import { useRef, useState } from "react";
import { useSubtaskTick, SubtaskTick } from "@/components/panel/Subtasks";
import { fmtTime } from "@/lib/dates";
import { canTickSubtasks, clockAfter, isTicked, subtaskTimes, type placeSubtasks } from "@/lib/subtasks";
import { textColorFor } from "@/lib/colors";
import type { Occurrence } from "@/lib/types";

interface LayerProps {
  occ: Occurrence;
  placed: ReturnType<typeof placeSubtasks>;
  /** Shift is held: a subtask can be dragged. */
  grab?: boolean;
  /** The one being dragged. */
  movingId?: string;
}

export function SubtaskLayer({ occ, placed, grab = false, movingId }: LayerProps) {
  const tick = useSubtaskTick(occ);
  const canToggle = canTickSubtasks(occ);
  const solid = { background: occ.color, color: textColorFor(occ.color) };
  const box = (id: string, title: string) => {
    const done = isTicked(occ, id);
    return <SubtaskTick small mark={occ.color} done={done} title={title} onToggle={canToggle ? () => tick(id, !done) : undefined} />;
  };
  const name = (id: string, title: string) => <span className={`min-w-0 flex-1 truncate ${isTicked(occ, id) ? "line-through opacity-60" : ""}`}>{title}</span>;

  return (
    <div className="ss-fade-in absolute inset-0 text-2xs font-semibold leading-tight">
      {placed.showTitle && <div className="truncate px-2 pt-1 text-xs font-bold">{occ.item.title}</div>}
      {placed.timed.map(({ subtask: s, top, height, lane, lanes }) => {
        const t = subtaskTimes(occ, s)!;
        return (
          <div
            key={s.id}
            data-subtask-id={s.id}
            className={`absolute overflow-hidden rounded-[3px] px-1.5 ${grab ? "cursor-move" : ""} ${movingId === s.id ? "opacity-30" : ""}`}
            style={{
              top,
              height: height - 1,
              left: `calc(${(lane / lanes) * 100}% + 3px)`,
              width: `calc(${100 / lanes}% - 6px)`,
              ...solid,
            }}
          >
            <div className="flex items-center gap-1.5" style={{ height: Math.min(height - 1, 18) }}>
              {box(s.id, s.title)}
              {name(s.id, s.title)}
              {height < 32 && lanes === 1 && <span className="shrink-0 font-normal tabular-nums opacity-75">{fmtTime(t.start)}</span>}
            </div>
            {height >= 32 && (
              <div className="truncate pl-5 font-normal tabular-nums opacity-75">
                {fmtTime(t.start)} – {fmtTime(t.end)}
              </div>
            )}
          </div>
        );
      })}
      {placed.untimed.map(({ subtask: s, top }) => (
        <div key={s.id} data-subtask-id={s.id} className={`absolute inset-x-[3px] flex h-[17px] items-center gap-1.5 rounded-[3px] px-1.5 ${grab ? "cursor-move" : ""} ${movingId === s.id ? "opacity-30" : ""}`} style={{ top, ...solid }}>
          {box(s.id, s.title)}
          {name(s.id, s.title)}
        </div>
      ))}
      {placed.more && (
        <div className="absolute inset-x-2 flex h-[18px] items-center font-normal opacity-75" style={{ top: placed.more.top }}>
          +{placed.more.count} more
        </div>
      )}
    </div>
  );
}

/** A subtask while it is drawn or moved with Shift, and the field for its name once it is drawn. */
export interface Sketch {
  /** The one being moved; undefined for a new one. */
  id?: string;
  title: string;
  startMin: number;
  endMin: number;
  naming?: boolean;
}

const NAME_PX = 24;

export function SubtaskSketch({ occ, sketch, top, height, room, onName, onCancel }: { occ: Occurrence; sketch: Sketch; top: number; height: number; /** Height of the event's block. */ room: number; onName: (title: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  // Enter also takes the focus away; only the first of the two counts.
  const settled = useRef(false);
  const settle = (name: string) => {
    if (settled.current) return;
    settled.current = true;
    if (name) onName(name);
    else onCancel();
  };
  const h = Math.max(height - 1, sketch.naming ? NAME_PX : 15);
  const time = `${fmtTime(clockAfter(occ.start, sketch.startMin))} – ${fmtTime(clockAfter(occ.start, sketch.endMin))}`;
  return (
    <div
      className={`absolute inset-x-[3px] z-10 overflow-hidden rounded-[3px] px-1.5 text-2xs font-semibold leading-tight shadow-pop ${sketch.naming ? "cursor-text" : "pointer-events-none"}`}
      style={{
        top: Math.max(0, Math.min(top, room - h)),
        height: h,
        background: occ.color,
        color: textColorFor(occ.color),
        // Told apart from the subtasks it is drawn over.
        boxShadow: "inset 0 0 0 1.5px currentColor",
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1.5" style={{ height: Math.min(h, NAME_PX) }}>
        {sketch.naming ? (
          <input
            autoFocus
            aria-label={`Name of the new subtask, ${time}`}
            placeholder="Name the subtask"
            className="min-w-0 flex-1 select-text bg-transparent text-xs font-semibold outline-none! placeholder:font-normal placeholder:text-current placeholder:opacity-70"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation(); // Enter on the tile would open the event
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault(); // or the same press picks an answer in the dialog that opens
                settle(title.trim());
              }
              if (e.key === "Escape") settle("");
            }}
            onBlur={() => settle(title.trim())}
          />
        ) : (
          sketch.title && <span className="min-w-0 flex-1 truncate">{sketch.title}</span>
        )}
        {h < 40 && !sketch.naming && <span className="shrink-0 tabular-nums">{time}</span>}
      </div>
      {h >= 40 && <div className="truncate tabular-nums">{time}</div>}
    </div>
  );
}
