"use client";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { fmtRange } from "@/lib/dates";
import { describeRRule } from "@/lib/recurrence";
import { Button, PanelHeader, useUsers } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { EventEditor } from "./EventEditor";
import type { Occurrence } from "@/lib/types";


export function EventDetails({ occ, editing }: { occ: Occurrence; editing?: boolean }) {
  const { setPanel } = useCalendar();
  const { typeMap, groupMap } = useData();
  const actions = useItemActions();
  const people = useUsers(occ.owner === "friend" ? [occ.ownerId] : occ.item.createdBy ? [occ.item.createdBy] : []);
  const it = occ.item;
  const back = () => setPanel({ mode: "tasks" });

  if (editing && !occ.readOnly) {
    return <EventEditor occ={occ} onDone={(o) => (o && o.item.start ? setPanel({ mode: "details", occ: o }) : back())} />;
  }

  const type = it.typeId ? typeMap.get(it.typeId) : undefined;
  const group = occ.owner === "group" ? groupMap.get(occ.ownerId) : undefined;
  const unscheduled = !it.start;

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title={it.kind === "task" ? "Task" : "Event"} onClose={back} />
      <div className="ss-slide-in min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="flex items-start gap-3">
          <span className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded-[4px]" style={{ background: occ.color }} />
          <div className="min-w-0">
            <h3 className={`break-words text-xl font-black leading-tight ${it.completed ? "line-through opacity-60" : ""}`}>{it.title}</h3>
            {!unscheduled && <p className="mt-1 text-sm text-muted">{fmtRange(occ.start, occ.end, it.allDay)}</p>}
            {occ.series.rrule && (
              <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                <Icon name="repeat" size={13} /> {describeRRule(occ.series.rrule, occ.series.start)}
              </p>
            )}
          </div>
        </div>

        {it.kind === "task" && occ.owner === "me" && (
          <Button variant={it.completed ? "outline" : "primary"} className="w-full" onClick={() => actions.toggleComplete(occ, !it.completed)}>
            <Icon name="check" size={16} /> {it.completed ? "Mark as not done" : "Mark as done"}
          </Button>
        )}

        <dl className="space-y-2.5 text-sm">
          {type && <Row icon="tasks" label={type.name} swatch={type.color} />}
          {group && <Row icon="groups" label={`${group.name} · group event`} swatch={group.color} />}
          {occ.owner === "friend" && <Row icon="friends" label={`${people[occ.ownerId]?.displayName ?? "Friend"}'s calendar`} />}
          {group && it.createdBy && people[it.createdBy] && <Row icon="edit" label={`Added by ${people[it.createdBy].displayName}`} />}
          {it.location && <Row icon="pin" label={it.location} />}
          {occ.free && <Row icon="eye" label={occ.owner === "friend" ? "Marked as free" : "Shown as free: doesn't block your time"} />}
          {it.source?.provider === "google" && <Row icon="google" label="Imported from Google Calendar (read-only)" />}
        </dl>

        {it.description && <p className="whitespace-pre-wrap break-words rounded-[8px] bg-bg p-3 text-sm">{it.description}</p>}
        {occ.redacted === "busy" && <p className="text-sm text-muted">They share only free/busy time with you.</p>}
        {occ.redacted === "titles" && <p className="text-sm text-muted">They share titles only with you.</p>}
      </div>

      {!occ.readOnly && (
        <div className="flex gap-2 border-t border-line p-3">
          <Button className="flex-1" onClick={() => setPanel({ mode: "details", occ, editing: true })}>
            <Icon name="edit" size={15} /> Edit
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              if (await actions.remove(occ)) back();
            }}
          >
            <Icon name="trash" size={15} /> Delete
          </Button>
        </div>
      )}
    </div>
  );
}

function Row({ icon, label, swatch }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; swatch?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <Icon name={icon} size={16} className="shrink-0 text-muted" />
      {swatch && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: swatch }} />}
      <span className="min-w-0 break-words">{label}</span>
    </div>
  );
}
