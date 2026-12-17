"use client";
// A time of day in the format picked in Settings. The browser's own time field can't do that: it
// always follows the system. Type any time ("9", "9:05", "930p", "21:30") or pick one from the list.
import { useEffect, useRef, useState } from "react";
import { fmtMinutes, parseTimeText } from "@/lib/dates";

const STEP = 15;

export function TimeInput({ value, onChange, label, className = "", invalid = false }: { /** Minutes since midnight. */ value: number; onChange: (min: number) => void; label: string; className?: string; invalid?: boolean }) {
  const [text, setText] = useState<string | null>(null); // while typing
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-min="${Math.round(value / STEP) * STEP}"]`)?.scrollIntoView({ block: "center" });
  }, [open, value]);

  const commit = () => {
    const min = text === null ? null : parseTimeText(text, value);
    setText(null);
    setOpen(false);
    if (min !== null && min !== value) onChange(min);
  };

  return (
    <div className={`relative ${className}`}>
      <input
        className={`ss-input tabular-nums ${invalid ? "!border-danger" : ""}`}
        aria-label={label}
        autoComplete="off"
        value={text ?? fmtMinutes(value)}
        onFocus={(e) => {
          e.target.select();
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && (open || text !== null)) {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            setText(null);
            setOpen(false);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setText(null);
            onChange((value + (e.key === "ArrowUp" ? STEP : -STEP) + 1440) % 1440);
          }
        }}
      />
      {open && (
        <div ref={list} className="ss-fade-in absolute left-0 top-full z-50 mt-1 max-h-56 w-full min-w-28 overflow-y-auto rounded-[10px] border border-line bg-raised p-1 shadow-2xl">
          {Array.from({ length: 1440 / STEP }, (_, i) => i * STEP).map((m) => (
            <div
              key={m}
              data-min={m}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the field focused, so leaving it doesn't commit first
                setText(null);
                setOpen(false);
                onChange(m);
              }}
              className={`cursor-pointer rounded-[6px] px-2 py-1 text-sm font-semibold tabular-nums hover:bg-container ${m === value ? "bg-accent/15 text-accent" : ""}`}
            >
              {fmtMinutes(m)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
