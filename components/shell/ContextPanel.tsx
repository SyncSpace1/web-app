"use client";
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
  const { panel, setPanel, panelOpen } = useCalendar();
  const { drag } = useDrag();
  const { width, dragging, handle } = usePanelWidth();
  // While dragging one of my events or scheduled tasks, the whole panel becomes a drop target to unschedule it.
  const taskDrag = drag && drag.payload.type !== "task" && drag.payload.occ.owner === "me" && !drag.payload.occ.series.rrule;
  if (!panelOpen) return null;

  let body: React.ReactNode;
  switch (panel.mode) {
    case "tasks":
      body = <TaskPanel />;
      break;
    case "new":
      body = <EventEditor key={`${panel.draft.start.getTime()}-${panel.draft.allDay}-${panel.draft.kind ?? "event"}-${!!panel.draft.forAgent}`} occ={null} draft={panel.draft} onDone={() => setPanel({ mode: "tasks" })} />;
      break;
    case "details":
      body =
        panel.occ.owner === "agent" ? (
          <AgentDetails key={panel.occ.key} occ={panel.occ} />
        ) : (
          <EventDetails key={`${panel.occ.key}-${panel.editing}`} occ={panel.occ} editing={panel.editing} />
        );
      break;
    case "habits":
      body = <HabitsPanel />;
      break;
    case "friends":
      body = <FriendsPanel />;
      break;
    case "groups":
      body = <GroupsPanel />;
      break;
    case "group":
      body = <GroupPanel key={panel.gid} gid={panel.gid} />;
      break;
    case "bookings":
      body = <BookingsPanel />;
      break;
    case "settings":
      body = <SettingsPanel />;
      break;
  }

  return (
    <aside aria-label="Context panel" style={{ ["--panel-w" as string]: `${width}px` }} className="ss-slide-in relative flex w-[var(--panel-w)] shrink-0 flex-col max-md:absolute max-md:inset-y-2 max-md:right-2 max-md:z-40 max-md:w-[340px] max-md:max-w-full max-md:shadow-pop">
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
        <span className={`absolute inset-y-6 left-[2px] w-1 rounded-full transition-colors group-hover:bg-accent group-focus-visible:bg-accent ${dragging ? "bg-accent" : ""}`} />
      </div>
      <div className="ss-sheet relative flex min-h-0 flex-1 flex-col">
      {body}
      {taskDrag && panel.mode !== "tasks" && (
        <div
          data-drop-tasks
          className={`absolute inset-0 z-20 flex items-center justify-center bg-bg/90 p-6 text-center text-sm font-semibold transition ${drag?.hover?.type === "tasks" ? "text-accent" : "text-muted"}`}
        >
          <div className={`w-full rounded-md border-2 border-dashed px-4 py-10 ${drag?.hover?.type === "tasks" ? "border-accent bg-accent/15" : "border-line"}`}>
            Drop here to move it back to your task list
          </div>
        </div>
      )}
      </div>
    </aside>
  );
}
