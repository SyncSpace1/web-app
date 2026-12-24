"use client";
// The inside of an event while it is hovered: its block goes hollow and the subtasks show at their times.
import { useSubtaskTick, SubtaskTick } from "@/components/panel/Subtasks";
import { fmtTime } from "@/lib/dates";
import { canTickSubtasks, isTicked, subtaskTimes, type placeSubtasks } from "@/lib/subtasks";
import type { Occurrence } from "@/lib/types";

export function SubtaskLayer({ occ, placed }: { occ: Occurrence; placed: ReturnType<typeof placeSubtasks> }) {
  const tick = useSubtaskTick(occ);
  const canToggle = canTickSubtasks(occ);
  const box = (id: string, title: string) => {
    const done = isTicked(occ, id);
    return <SubtaskTick small done={done} title={title} onToggle={canToggle ? () => tick(id, !done) : undefined} />;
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
            className="absolute overflow-hidden rounded-[3px] px-1.5"
            style={{
              top,
              height: height - 1,
              left: `calc(${(lane / lanes) * 100}% + 3px)`,
              width: `calc(${100 / lanes}% - 6px)`,
              background: `color-mix(in srgb, ${occ.color} 26%, var(--bg))`,
              boxShadow: `inset 2px 0 0 ${occ.color}`,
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
        <div key={s.id} className="absolute inset-x-2 flex h-[18px] items-center gap-1.5" style={{ top }}>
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
