"use client";
// One "+" for everything you can create, so you don't have to know which panel it lives in.
import { useEffect, useRef, useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { Icon, type IconName } from "@/components/ui/Icon";
import { focusQuick } from "@/lib/quick";

export function QuickAdd() {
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

  const newEvent = () => {
    const s = new Date();
    s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0);
    cal.setPanel({ mode: "new", draft: { start: s, end: new Date(s.getTime() + 3600_000), allDay: false, groupId: cal.heatGroupId } });
  };
  const items: { icon: IconName; label: string; hint?: string; run: () => void }[] = [
    { icon: "calendar", label: "Event", hint: "N", run: newEvent },
    { icon: "tasks", label: "Task", hint: "K", run: () => (cal.setPanel({ mode: "tasks" }), focusQuick("task")) },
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
        className="flex items-center gap-1 rounded-[8px] bg-accent px-3 py-1.5 text-sm font-extrabold text-on-accent transition hover:brightness-110"
      >
        <Icon name="plus" size={16} /> New
      </button>
      {open && (
        <div role="menu" className="ss-fade-in absolute left-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-[10px] border border-line bg-rail p-1 text-text shadow-2xl">
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.run();
              }}
              className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left text-sm font-bold transition hover:bg-raised"
            >
              <Icon name={it.icon} size={16} className="text-accent" />
              <span className="flex-1">{it.label}</span>
              {it.hint && <kbd className="rounded-[5px] border border-line bg-bg px-1.5 font-mono text-[10px] text-muted">{it.hint}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
