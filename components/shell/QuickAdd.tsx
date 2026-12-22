"use client";
// One "+" for everything you can create, so you don't have to know which panel it lives in.
import { useEffect, useRef, useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { Icon, type IconName } from "@/components/ui/Icon";
import { focusQuick } from "@/lib/quick";

/** `slim`: just the plus, on the folded panel. */
export function QuickAdd({ slim = false }: { slim?: boolean }) {
  const cal = useCalendar();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const newItem = () => {
    const s = new Date();
    s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0);
    cal.setPanel({ mode: "new", draft: { start: s, end: new Date(s.getTime() + 3600_000), allDay: false, groupId: cal.heatGroupId, unscheduled: !cal.heatGroupId } });
  };
  const items: { icon: IconName; label: string; hint?: string; run: () => void }[] = [
    { icon: "calendar", label: "Event or to-do", hint: "N", run: newItem },
    { icon: "heat", label: "Habit", hint: "H", run: () => (cal.setPanel({ mode: "habits" }), focusQuick("habit")) },
    { icon: "groups", label: "Group", run: () => (cal.setPanel({ mode: "groups" }), focusQuick("group")) },
    { icon: "friends", label: "Invite a friend", run: () => (cal.setPanel({ mode: "friends" }), focusQuick("friend")) },
  ];

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Create…"
        aria-label="New"
        className={`flex h-9 items-center justify-center gap-1.5 rounded-sm bg-accent text-sm font-bold ${slim ? "w-9" : "px-3.5"} text-on-accent transition hover:brightness-110`}
      >
        <Icon name="plus" size={18} strokeWidth={2.6} />
        {!slim && "New"}
      </button>
      {open && (
        <div role="menu" className={`ss-fade-in absolute ${slim ? "left-0" : "right-0"} top-full z-50 mt-1.5 w-56 overflow-hidden rounded-md bg-raised p-1.5 text-text shadow-pop`}>
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.run();
              }}
              className="flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-left text-sm font-semibold transition hover:bg-container"
            >
              <Icon name={it.icon} size={16} className="text-muted" />
              <span className="flex-1">{it.label}</span>
              {it.hint && <kbd className="rounded-sm border border-line bg-bg px-1.5 font-mono text-2xs text-muted">{it.hint}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
