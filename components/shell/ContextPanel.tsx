"use client";
// The one panel, between the calendar and the strip of icons that opens it: lists, an event, the
// form and settings all take this place.
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { TaskPanel } from "@/components/panel/TaskPanel";
import { EventEditor } from "@/components/panel/EventEditor";
import { EventDetails } from "@/components/panel/EventDetails";
import { AgentDetails } from "@/components/panel/AgentDetails";
import { FriendsPanel } from "@/components/panel/FriendsPanel";
import { GroupsPanel } from "@/components/panel/GroupsPanel";
import { GroupPanel } from "@/components/panel/GroupPanel";
import { BookingsPanel } from "@/components/panel/BookingsPanel";
import { SettingsPanel } from "@/components/panel/SettingsPanel";
import { HabitsPanel } from "@/components/panel/HabitsPanel";
import { PANEL_MAX, PANEL_MIN, usePanelWidth } from "./usePanelWidth";

export function ContextPanel() {
  const { panelOpen } = useCalendar();
  const { width, dragging, handle } = usePanelWidth();
  if (!panelOpen) return null;
  return (
    // On a small screen it lies over the calendar, still beside the strip.
    <aside
      aria-label="Side panel"
      style={{ ["--panel-w" as string]: `${width}px` }}
      className="ss-slide-in relative my-2 ml-2 w-[var(--panel-w)] shrink-0 max-md:absolute max-md:inset-y-0 max-md:right-[56px] max-md:z-50 max-md:w-[min(340px,calc(100vw-72px))] max-md:rounded-lg max-md:shadow-pop"
    >
      <div className="ss-sheet relative flex h-full flex-col">
        <Body />
        <DropToUnschedule />
      </div>
      {/* Drag to resize, double-click for the original width. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side panel"
        aria-valuemin={PANEL_MIN}
        aria-valuemax={PANEL_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title="Drag to resize, double-click to reset"
        {...handle}
        className="group absolute inset-y-0 -left-2 z-30 w-2 cursor-col-resize touch-none outline-none max-md:hidden"
      >
        <span className={`absolute inset-y-6 left-[3px] w-0.5 transition-colors group-hover:bg-accent group-focus-visible:bg-accent ${dragging ? "bg-accent" : ""}`} />
      </div>
    </aside>
  );
}

/** What the open page shows. */
function Body() {
  const { panel, closePanel } = useCalendar();
  switch (panel.mode) {
    case "tasks":
      return <TaskPanel />;
    case "new":
      return <EventEditor key={`${panel.draft.start.getTime()}-${panel.draft.allDay}-${panel.draft.kind ?? "event"}-${!!panel.draft.forAgent}`} occ={null} draft={panel.draft} onDone={closePanel} />;
    case "details":
      return panel.occ.owner === "agent" ? (
        <AgentDetails key={panel.occ.key} occ={panel.occ} editing={panel.editing} />
      ) : (
        <EventDetails key={`${panel.occ.key}-${panel.editing}`} occ={panel.occ} editing={panel.editing} />
      );
    case "habits":
      return <HabitsPanel />;
    case "friends":
      return <FriendsPanel />;
    case "groups":
      return <GroupsPanel />;
    case "group":
      return <GroupPanel key={panel.gid} gid={panel.gid} />;
    case "bookings":
      return <BookingsPanel />;
    case "settings":
      return <SettingsPanel />;
  }
}

/** While one of my events is dragged, the whole panel takes it back as a to-do. */
function DropToUnschedule() {
  const { panel } = useCalendar();
  const { drag } = useDrag();
  const mine = drag && drag.payload.type !== "task" && drag.payload.occ.owner === "me" && !drag.payload.occ.series.rrule;
  if (!mine || panel.mode === "tasks") return null;
  const over = drag?.hover?.type === "tasks";
  return (
    <div data-drop-tasks className={`absolute inset-0 z-20 flex items-center justify-center bg-bg/90 p-6 text-center text-sm font-semibold transition ${over ? "text-accent" : "text-muted"}`}>
      <div className={`w-full rounded-md border-2 border-dashed px-4 py-10 ${over ? "border-accent bg-accent/15" : "border-line"}`}>Drop here to move it back to your task list</div>
    </div>
  );
}
