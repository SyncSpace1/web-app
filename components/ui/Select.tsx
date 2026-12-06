"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface SelectOption<T> {
  value: T;
  label: string;
  /** Smaller, muted text after the label. */
  hint?: string;
  /** Draws a rule above this option, to set a group apart. */
  divider?: boolean;
}

/**
 * A dropdown in the app's own style, used in place of the browser's `<select>`.
 * Works with the mouse and the keyboard: arrows move, Enter or Space picks,
 * Escape closes, and typing a letter jumps to the next option starting with it.
 */
export function Select<T extends string | number>({
  value,
  options,
  onChange,
  label,
  className = "",
  placeholder = "Choose…",
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  /** Accessible name, for a select with no visible label. */
  label?: string;
  /** Sizing classes for the wrapper, e.g. "w-full" (the default) or "w-auto". */
  className?: string;
  placeholder?: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);
  const selected = options.findIndex((o) => o.value === value);

  const show = () => {
    setActive(Math.max(0, selected));
    setOpen(true);
  };
  const pick = (i: number) => {
    setOpen(false);
    if (options[i] && options[i].value !== value) onChange(options[i].value);
  };

  // Open upward when there isn't room below.
  useLayoutEffect(() => {
    if (!open || !root.current || !list.current) return;
    const box = root.current.getBoundingClientRect();
    const height = list.current.offsetHeight;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- needs the rendered list's height
    setUp(box.bottom + height + 8 > window.innerHeight && box.top > height + 8);
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Captured so Escape closes the menu and not the panel behind it.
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

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + step + options.length) % options.length);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open) pick(active);
      else show();
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const from = open ? active : selected;
      const hit = options.findIndex((o, i) => i > from && o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      const next = hit >= 0 ? hit : options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (next >= 0) {
        if (open) setActive(next);
        else pick(next);
      }
    }
  };

  return (
    <div ref={root} className={`relative ${className || "w-full"}`}>
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-label={label}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        className={`ss-input flex items-center justify-between gap-2 text-left ${open ? "!border-accent" : ""}`}
      >
        <span className="truncate">{selected >= 0 ? options[selected].label : <span className="text-muted">{placeholder}</span>}</span>
        <Icon name="down" size={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          ref={list}
          id={`${id}-list`}
          role="listbox"
          className={`ss-fade-in absolute left-0 z-50 max-h-72 min-w-full overflow-y-auto rounded-[10px] border border-line bg-raised p-1 shadow-2xl ${up ? "bottom-full mb-1" : "top-full mt-1"}`}
        >
          {options.map((o, i) => (
            <div key={String(o.value)}>
              {o.divider && <div className="mx-1 my-1 h-px bg-line" />}
              <div
                role="option"
                data-i={i}
                aria-selected={i === selected}
                onMouseEnter={() => setActive(i)}
                // mousedown, not click: keeps focus on the button and beats the outside-click handler.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(i);
                }}
                className={`flex cursor-pointer items-center gap-3 whitespace-nowrap rounded-[6px] px-2.5 py-1.5 text-sm ${i === active ? "bg-container" : ""} ${
                  i === selected ? "font-extrabold text-accent" : "text-text"
                }`}
              >
                <span className="flex-1">
                  {o.label}
                  {o.hint && <span className="ml-1.5 font-normal text-muted">{o.hint}</span>}
                </span>
                <Icon name="check" size={14} className={i === selected ? "" : "invisible"} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
