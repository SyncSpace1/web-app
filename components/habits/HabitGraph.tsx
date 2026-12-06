"use client";
// A year of squares, one per day, shaded by how much of the daily target was done: the look of
// the GitHub contribution graph. Columns are weeks (Monday on top), newest on the right.
import { memo } from "react";
import { habitDayKey, habitGraphStart, habitLevel } from "@/lib/habits";
import { fmtDate } from "@/lib/dates";

export const CELL = 13;
const GAP = 3;
const STEP = CELL + GAP;
const LABELS_H = 16;
const GUTTER = 0; // weekday labels are a separate, pinned column (HabitWeekdays)

/** Fill for a level 0–4. */
export function habitShade(color: string, level: number): string {
  if (level === 0) return "color-mix(in srgb, var(--text) 9%, transparent)";
  const pct = [30, 52, 76, 100][level - 1];
  return pct === 100 ? color : `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}

interface Props {
  counts: Record<string, number>;
  target: number;
  color: string;
  name: string;
  today: Date;
  weeks?: number;
  onPick: (day: Date, count: number) => void;
}

export const HabitGraph = memo(function HabitGraph({ counts, target, color, name, today, weeks = 53, onPick }: Props) {
  const start = habitGraphStart(today, weeks);
  const cells: React.ReactNode[] = [];
  const months: React.ReactNode[] = [];
  let lastMonth = -1;
  let lastLabelCol = -10;

  for (let col = 0; col < weeks; col++) {
    const monday = new Date(start.getFullYear(), start.getMonth(), start.getDate() + col * 7);
    if (monday.getMonth() !== lastMonth) {
      if (lastMonth !== -1 && col - lastLabelCol >= 3) {
        months.push(
          <text key={col} x={GUTTER + col * STEP} y={10} className="fill-muted text-[10px]">
            {fmtDate(monday, { month: "short" })}
          </text>,
        );
        lastLabelCol = col;
      }
      lastMonth = monday.getMonth();
    }
    for (let row = 0; row < 7; row++) {
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + col * 7 + row);
      if (day > today) continue;
      const key = habitDayKey(day);
      const count = counts[key] ?? 0;
      const isToday = key === habitDayKey(today);
      const label = `${fmtDate(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}: ${
        target > 1 ? `${count} of ${target}` : count > 0 ? "done" : "not done"
      }`;
      cells.push(
        <rect
          key={key}
          x={GUTTER + col * STEP}
          y={LABELS_H + row * STEP}
          width={CELL}
          height={CELL}
          rx={3}
          fill={habitShade(color, habitLevel(count, target))}
          stroke={isToday ? "var(--text)" : "transparent"}
          strokeOpacity={0.7}
          strokeWidth={1.2}
          className="cursor-pointer outline-none transition-[fill] hover:stroke-[var(--text)] focus-visible:stroke-[var(--accent)]"
          onClick={() => onPick(day, count)}
        >
          <title>{label}</title>
        </rect>,
      );
    }
  }

  const width = GUTTER + weeks * STEP - GAP;
  const height = LABELS_H + 7 * STEP - GAP;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${name}: one square per day for the last ${weeks} weeks`} className="block select-none">
      {months}
      {cells}
    </svg>
  );
});

/** Mon / Wed / Fri labels, lined up with the graph's rows. Kept outside the scrolling graph so they stay put. */
export function HabitWeekdays() {
  return (
    <svg width={26} height={LABELS_H + 7 * STEP - GAP} className="block shrink-0 select-none" aria-hidden>
      {["Mon", "Wed", "Fri"].map((l, i) => (
        <text key={l} x={0} y={LABELS_H + i * 2 * STEP + 10} className="fill-muted text-[10px]">
          {l}
        </text>
      ))}
    </svg>
  );
}

export function HabitLegend({ color }: { color: string }) {
  return (
    <div className="flex items-center gap-1 text-[10px] text-muted" aria-hidden>
      Less
      {[0, 1, 2, 3, 4].map((l) => (
        <span key={l} className="h-2.5 w-2.5 rounded-[2.5px]" style={{ background: habitShade(color, l) }} />
      ))}
      More
    </div>
  );
}
