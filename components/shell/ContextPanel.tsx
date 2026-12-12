"use client";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { TaskPanel } from "@/components/panel/TaskPanel";
import { EventEditor } from "@/components/panel/EventEditor";
import { EventDetails } from "@/components/panel/EventDetails";
import { FriendsPanel } from "@/components/panel/FriendsPanel";
import { GroupsPanel } from "@/components/panel/GroupsPanel";
import { GroupPanel } from "@/components/panel/GroupPanel";
import { BookingsPanel } from "@/components/panel/BookingsPanel";
import { SettingsPanel } from "@/components/panel/SettingsPanel";
import { HabitsPanel } from "@/components/panel/HabitsPanel";

export function ContextPanel() {
  const { panel, setPanel, panelOpen } = useCalendar();
  const { drag } = useDrag();
  // While dragging one of my events or scheduled tasks, the whole panel becomes a drop target to unschedule it.
  const taskDrag = drag && drag.payload.type !== "task" && drag.payload.occ.owner === "me" && !drag.payload.occ.series.rrule;
  if (!panelOpen) return null;

  let body: React.ReactNode;
  switch (panel.mode) {
    case "tasks":
      body = <TaskPanel />;
      break;
    case "new":
      body = <EventEditor key={`${panel.draft.start.getTime()}-${panel.draft.allDay}`} occ={null} draft={panel.draft} onDone={() => setPanel({ mode: "tasks" })} />;
      break;
    case "details":
      body = <EventDetails key={`${panel.occ.key}-${panel.editing}`} occ={panel.occ} editing={panel.editing} />;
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
    <aside aria-label="Context panel" className="ss-slide-in relative flex w-[340px] shrink-0 flex-col border-l border-line bg-rail max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-2xl">
      {body}
      {taskDrag && panel.mode !== "tasks" && (
        <div
          data-drop-tasks
          className={`absolute inset-0 z-20 flex items-center justify-center bg-rail/90 p-6 text-center text-sm font-extrabold transition ${drag?.hover?.type === "tasks" ? "text-accent" : "text-muted"}`}
        >
          <div className={`w-full rounded-[8px] border-2 border-dashed px-4 py-10 ${drag?.hover?.type === "tasks" ? "border-accent bg-accent/15" : "border-line"}`}>
            Drop here to move it back to your task list
          </div>
        </div>
      )}
    </aside>
  );
}
