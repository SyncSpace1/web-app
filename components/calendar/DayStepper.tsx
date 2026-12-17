"use client";
import { DAYS_MAX, DAYS_MIN } from "@/components/providers/CalendarProvider";

/** − and + for how many days the "N days" view shows. */
export function DayStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const button = "flex h-7 w-7 items-center justify-center rounded-[6px] text-base font-black leading-none hover:bg-container disabled:opacity-30";
  return (
    <div role="group" aria-label="Days shown" className="inline-flex items-center rounded-[8px] bg-bg p-0.5 text-text ring-1 ring-line">
      <button type="button" className={button} aria-label="Show one day fewer" title="One day fewer" disabled={value <= DAYS_MIN} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="min-w-6 text-center text-sm font-bold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" className={button} aria-label="Show one day more" title="One day more" disabled={value >= DAYS_MAX} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
