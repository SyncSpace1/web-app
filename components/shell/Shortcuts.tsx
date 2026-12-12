"use client";
import { useEffect } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";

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
  ["I", "Insights dashboard"],
  ["F", "Friends"],
  ["G", "Groups"],
  ["B", "Booking page"],
  [",", "Settings"],
  ["P", "Show / hide side panel"],
  ["Ctrl/⌘ D", "Duplicate the open event"],
  ["Del", "Delete the open event"],
  ["Ctrl/⌘ Enter", "Save the event being edited"],
  ["Esc", "Close / cancel"],
  ["?", "Show shortcuts"],
];

function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

export function Shortcuts() {
  const cal = useCalendar();
  const actions = useItemActions();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const open = cal.panel.mode === "details" ? cal.panel.occ : null;
      // Ctrl/⌘+D duplicates the open event (overrides the browser's "bookmark" shortcut).
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d") {
        if (!open || typing(e.target) || document.querySelector("[aria-modal='true']")) return;
        e.preventDefault();
        actions.duplicate(open);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (!open || cal.panel.mode !== "details" || cal.panel.editing || open.readOnly || typing(e.target) || document.querySelector("[aria-modal='true']")) return;
        e.preventDefault();
        (open.item.kind === "task" && !open.item.start ? actions.removeTask(open.item) : actions.remove(open)).then((ok) => ok && cal.setPanel({ mode: "tasks" }));
        return;
      }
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
        i: () => cal.setAnalyticsOpen(true),
        f: () => cal.setPanel({ mode: "friends" }),
        g: () => cal.setPanel({ mode: "groups" }),
        b: () => cal.setPanel({ mode: "bookings" }),
        ",": () => cal.setPanel({ mode: "settings" }),
        "/": () => cal.setSearchOpen(true),
        p: () => cal.setPanelOpen(!cal.panelOpen),
        n: () => {
          const s = new Date();
          s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0);
          cal.setPanel({ mode: "new", draft: { start: s, end: new Date(s.getTime() + 3600_000), allDay: false, groupId: cal.heatGroupId } });
        },
        Escape: () => {
          if (cal.panel.mode === "new") cal.setPanel({ mode: "tasks" });
          else if (cal.panel.mode === "details") cal.setPanel(cal.panel.editing ? { mode: "details", occ: cal.panel.occ } : { mode: "tasks" });
          else if (cal.searchOpen) cal.setSearchOpen(false);
        },
        "?": () => cal.setHelpOpen(true),
      };
      const fn = map[k] ?? map[k.toLowerCase()];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cal, actions]);

  return null;
}
