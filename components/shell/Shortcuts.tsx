"use client";
import { useEffect } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useToast } from "@/components/providers/ToastProvider";

export const SHORTCUTS: [string, string][] = [
  ["T", "Jump to today"],
  ["D", "Day view"],
  ["X", "3-day view"],
  ["W", "Week view"],
  ["M", "Month view"],
  ["← / →", "Previous / next"],
  ["N", "New event"],
  ["/", "Search"],
  ["K", "Task list"],
  ["H", "Habits"],
  ["P", "Show / hide side panel"],
  ["Esc", "Close / cancel"],
  ["?", "Show shortcuts"],
];

function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

export function Shortcuts() {
  const cal = useCalendar();
  const toast = useToast();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector("[aria-modal='true']")) return;
      const k = e.key;
      const map: Record<string, () => void> = {
        t: cal.today,
        d: () => cal.setView("day"),
        x: () => cal.setView("3day"),
        "3": () => cal.setView("3day"),
        w: () => cal.setView("week"),
        m: () => cal.setView("month"),
        ArrowLeft: () => cal.page(-1),
        ArrowRight: () => cal.page(1),
        k: () => cal.setPanel({ mode: "tasks" }),
        h: () => cal.setPanel({ mode: "habits" }),
        "/": () => cal.setSearchOpen(true),
        p: () => cal.setPanelOpen(!cal.panelOpen),
        n: () => {
          const s = new Date();
          s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0);
          cal.setPanel({ mode: "new", draft: { start: s, end: new Date(s.getTime() + 3600_000), allDay: false, groupId: cal.heatGroupId } });
        },
        Escape: () => {
          if (cal.panel.mode === "new" || cal.panel.mode === "details") cal.setPanel({ mode: "tasks" });
        },
        "?": () => toast("Keyboard shortcuts", { body: SHORTCUTS.map(([a, b]) => `${a} ${b}`).join(" · "), ms: 9000 }),
      };
      const fn = map[k] ?? map[k.toLowerCase()];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cal, toast]);

  return null;
}
