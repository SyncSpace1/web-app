"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

/** Dark or light check mark, whichever shows on `hex`. */
function inkOn(hex: string): string {
  const n = parseInt(hex.replace("#", ""), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? "#111" : "#fff";
}

/**
 * A colour dot that opens a small grid of preset colours. Used instead of the
 * browser's colour dialog so the web offers the same choices as the phone app.
 */
export function ColorPicker({ value, colors, onChange, label, size = 24 }: { value: string; colors: readonly string[]; onChange: (c: string) => void; label: string; size?: number }) {
  const root = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [shift, setShift] = useState(0);
  const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

  // Open upward when there isn't room below.
  useLayoutEffect(() => {
    if (!open || !root.current || !pop.current) return;
    const box = root.current.getBoundingClientRect();
    const height = pop.current.offsetHeight;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- needs the rendered popover's height
    setUp(box.bottom + height + 8 > window.innerHeight && box.top > height + 8);
    // Stay inside the panel (or window) it sits in, so the side nav doesn't cut it off.
    const width = pop.current.offsetWidth;
    const host = root.current.closest("aside, [role='dialog']")?.getBoundingClientRect();
    const minLeft = Math.max(host?.left ?? 0, 0) + 8;
    const maxLeft = Math.min(host?.right ?? window.innerWidth, window.innerWidth) - 8 - width;
    const left = Math.max(minLeft, Math.min(box.left, maxLeft));
    setShift(left - box.left);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Captured so Escape closes the picker and not the panel behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", outside);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className={`block rounded-full ring-1 ring-white/20 transition hover:scale-110 ${open ? "ring-2 ring-accent" : ""}`}
        style={{ background: value, width: size, height: size }}
      />
      {open && (
        <div
          ref={pop}
          role="dialog"
          aria-label={label}
          style={{ marginLeft: shift }}
          className={`ss-fade-in absolute left-0 z-50 grid w-max grid-cols-5 gap-2 rounded-[10px] border border-line bg-raised p-2.5 shadow-2xl ${up ? "bottom-full mb-2" : "top-full mt-2"}`}
        >
          {colors.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              aria-pressed={same(c, value)}
              onClick={() => {
                setOpen(false);
                if (!same(c, value)) onChange(c);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-full transition hover:scale-110"
              style={{ background: c, color: inkOn(c) }}
            >
              {same(c, value) && <Icon name="check" size={14} strokeWidth={3} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
