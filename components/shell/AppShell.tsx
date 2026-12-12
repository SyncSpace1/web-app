"use client";
import { useCallback } from "react";
import { BookingProvider } from "@/components/providers/BookingProvider";
import { DataProvider } from "@/components/providers/DataProvider";
import { CalendarProvider } from "@/components/providers/CalendarProvider";
import { DragProvider, type DragPayload, type Hover } from "@/components/providers/DragProvider";
import { CalendarView } from "@/components/calendar/CalendarView";
import { useItemActions } from "@/components/calendar/useItemActions";
import { dropRange } from "@/components/calendar/dropMath";
import { NavRail } from "./NavRail";
import { ContextPanel } from "./ContextPanel";
import { Shortcuts } from "./Shortcuts";
import { AnalyticsDashboard } from "@/components/analytics/AnalyticsDashboard";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { Background } from "./Background";
import { ShortcutsDialog } from "./ShortcutsDialog";

export function AppShell() {
  return (
    <DataProvider>
      <BookingProvider>
      <CalendarProvider>
        <DnD>
          <div className="flex h-full">
            <main className="relative flex min-w-0 flex-1">
              <CalendarView />
              <ContextPanel />
            </main>
            {/* Tabs sit right next to the panel they control. */}
            <NavRail />
          </div>
          <Shortcuts />
          <Insights />
          <ShortcutsDialog />
          <Background />
        </DnD>
      </CalendarProvider>
      </BookingProvider>
    </DataProvider>
  );
}

function Insights() {
  const { analyticsOpen } = useCalendar();
  return analyticsOpen ? <AnalyticsDashboard /> : null;
}

function DnD({ children }: { children: React.ReactNode }) {
  const actions = useItemActions();
  const onDrop = useCallback(
    (p: DragPayload, h: Hover) => {
      if (h?.type === "tasks") {
        if (p.type !== "task") actions.unschedule(p.occ);
        return;
      }
      const r = dropRange(p, h);
      if (!r) return;
      if (p.type === "task") actions.scheduleTask(p.task, r.start, r.allDay);
      else {
        if (r.start.getTime() === p.occ.start.getTime() && r.end.getTime() === p.occ.end.getTime() && r.allDay === p.occ.item.allDay) return;
        actions.moveOccurrence(p.occ, r.start, r.end, r.allDay);
      }
    },
    [actions],
  );
  return <DragProvider onDrop={onDrop}>{children}</DragProvider>;
}
