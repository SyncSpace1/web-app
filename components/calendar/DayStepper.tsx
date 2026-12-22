"use client";
import { DAYS_MAX, DAYS_MIN } from "@/components/providers/CalendarProvider";

/** − and + for how many days the "N days" view shows. */
export function DayStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const button = "flex h-8 w-8 items-center justify-center rounded-full text-base font-semibold leading-none transition hover:bg-text/10 disabled:opacity-30";
  return (
    <div role="group" aria-label="Days shown" className="inline-flex items-center rounded-full bg-text/[0.07] p-0.5">
      <button type="button" className={button} aria-label="Show one day fewer" title="One day fewer" disabled={value <= DAYS_MIN} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="min-w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" className={button} aria-label="Show one day more" title="One day more" disabled={value >= DAYS_MAX} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
