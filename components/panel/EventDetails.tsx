"use client";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { autoCompletes, canTick, CHECKBOX_HINTS, checkboxOf, isDone, waitsForTick } from "@/lib/completion";
import { fmtDate, fmtRange, localTimeZone, startOfDay, tzShortName, wallInZone } from "@/lib/dates";
import { describeRRule } from "@/lib/recurrence";
import { Avatar, Button, PanelHeader, useUsers } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { PRIORITY_COLORS, PRIORITY_LABELS } from "@/components/ui/Priority";
import { RichText } from "@/components/ui/RichText";
import { useMe } from "@/components/providers/AuthProvider";
import { EventEditor } from "./EventEditor";
import { SubtaskChecklist } from "./Subtasks";
import type { Occurrence } from "@/lib/types";


export function EventDetails({ occ, editing }: { occ: Occurrence; editing?: boolean }) {
  const { setPanel, closePanel } = useCalendar();
  const { typeMap, groupMap } = useData();
  const actions = useItemActions();
  const { user } = useMe();
  const me = user.uid;
  const people = useUsers(occ.owner === "friend" ? [occ.ownerId] : occ.item.createdBy ? [occ.item.createdBy] : []);
  const it = occ.item;
  const sharedNames = useUsers(occ.participants ?? []);
  const back = closePanel;

  if (editing && !occ.readOnly) {
    return <EventEditor occ={occ} onDone={(o) => (o && o.item.start ? setPanel({ mode: "details", occ: o }) : back())} />;
  }

  const type = it.typeId ? typeMap.get(it.typeId) : undefined;
  const group = occ.owner === "group" ? groupMap.get(occ.ownerId) : undefined;
  const unscheduled = !it.start;
  const zone = it.timeZone && it.timeZone !== localTimeZone() && !it.allDay && !unscheduled ? it.timeZone : null;
  const done = isDone(occ);
  const late = !done && waitsForTick(it) && (unscheduled ? !!it.dueDate && it.dueDate < startOfDay(new Date()) : occ.end <= new Date());
  const toggleDone = async () => {
    const next = !done;
    if (!(await actions.toggleComplete(occ, next))) return;
    // The panel holds a snapshot of the occurrence, so reflect the change in it right away.
    const oneDay = !!occ.occurrenceKey && !!occ.series.rrule;
    // Unticking something that ticked itself off turns its auto-complete off (see useItemActions).
    const kind = !next && !oneDay && !it.completed ? ("task" as const) : it.kind;
    const item = { ...occ.item, completed: next, kind, keptOpen: oneDay && !next };
    setPanel({ mode: "details", occ: { ...occ, item, series: oneDay ? occ.series : { ...occ.series, completed: next, kind } } });
  };

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title={late ? "Overdue" : "Details"} onClose={back} />
      <div className="ss-slide-in min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4 pt-1">
        {/* What it is and when, in its own colour, as on the calendar. */}
        <div className="rounded-md p-4" style={{ background: `color-mix(in srgb, ${occ.color} 24%, transparent)`, boxShadow: `inset 4px 0 0 ${occ.color}` }}>
          <div className="min-w-0">
            <h3 className={`break-words text-xl font-bold leading-tight ${it.completed ? "line-through opacity-60" : ""}`}>{it.title}</h3>
            {!unscheduled && <p className="mt-1.5 text-sm font-semibold">{fmtRange(occ.start, occ.end, it.allDay)}</p>}
            {zone && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                <Icon name="clock" size={12} /> {fmtRange(wallInZone(occ.start, zone), wallInZone(occ.end, zone), false).replace(/^.* · /, "")} {tzShortName(zone, occ.start)} · {zone.replace(/_/g, " ")}
              </p>
            )}
            {occ.series.rrule && (
              <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                <Icon name="repeat" size={13} /> {describeRRule(occ.series.rrule, occ.series.start)}
              </p>
            )}
          </div>
        </div>

        {canTick(occ) && (
          <Button variant={done || !late && autoCompletes(it) ? "outline" : "primary"} className="w-full" onClick={toggleDone}>
            <Icon name="check" size={16} /> {done ? "Mark as not done" : "Mark as done"}
          </Button>
        )}

        <dl className="space-y-3 text-sm">
          {type && <Row icon="tasks" label={type.name} swatch={type.color} />}
          {group && <Row icon="groups" label={`${group.name} (group event)`} swatch={group.color} />}
          {occ.owner === "friend" && occ.sharedBy && <Row icon="friends" label={`Shared with you by ${occ.sharedBy}`} />}
          {occ.owner === "friend" && !occ.sharedBy && (
            <Row icon="friends" label={`${people[occ.ownerId]?.displayName ?? "Friend"}'s calendar`} avatars={[{ name: people[occ.ownerId]?.displayName ?? "?", photoURL: people[occ.ownerId]?.photoURL }]} />
          )}
          {occ.owner === "shared" && (
            <Row
              icon="friends"
              swatch={occ.color}
              avatars={(occ.participants ?? []).filter((u) => u !== me).map((u) => ({ name: sharedNames[u]?.displayName ?? "?", photoURL: sharedNames[u]?.photoURL }))}
              label={`Shared with ${(occ.participants ?? []).filter((u) => u !== me).map((u) => sharedNames[u]?.displayName ?? "…").join(", ") || "friends"}. Everyone can edit.`}
            />
          )}
          {group && it.createdBy && people[it.createdBy] && <Row icon="edit" label={`Added by ${people[it.createdBy].displayName}`} avatars={[{ name: people[it.createdBy].displayName, photoURL: people[it.createdBy].photoURL }]} />}
          {!!it.priority && PRIORITY_LABELS[it.priority] && <Row icon="flag" label={`${PRIORITY_LABELS[it.priority]} priority`} swatch={PRIORITY_COLORS[it.priority]} />}
          {it.dueDate && waitsForTick(it) && <Row icon="clock" label={`Due ${fmtDate(it.dueDate, { weekday: "short", month: "short", day: "numeric" })}`} />}
          {canTick(occ) && !unscheduled && <Row icon="check" label={CHECKBOX_HINTS[checkboxOf(it)]} />}
          {it.location && <Row icon="pin" label={it.location} />}
          {occ.free && <Row icon="eye" label={occ.owner === "friend" ? "Marked as free" : "Shown as free: doesn't block your time"} />}
          {it.source?.provider === "google" && <Row icon="google" label="Imported from Google Calendar (read-only)" />}
        </dl>

        <SubtaskChecklist occ={occ} onFinish={canTick(occ) && !done ? toggleDone : undefined} />
        {it.description && <RichText text={it.description} className="ss-card p-4 text-sm" />}
        {occ.redacted === "busy" && <p className="text-sm text-muted">They share only free/busy time with you.</p>}
        {occ.redacted === "titles" && <p className="text-sm text-muted">They share titles only with you.</p>}
      </div>

      {!occ.readOnly && (
        <div className="flex gap-2 p-4">
          <Button className="flex-1" onClick={() => setPanel({ mode: "details", occ, editing: true })}>
            <Icon name="edit" size={15} /> Edit
          </Button>
          <Button variant="outline" aria-label="Duplicate (Ctrl+D)" title="Duplicate (Ctrl+D)" onClick={() => actions.duplicate(occ)}>
            <Icon name="copy" size={15} />
          </Button>
          <Button
            variant="danger"
            aria-label="Delete"
            title="Delete"
            onClick={async () => {
              if (await actions.remove(occ)) back();
            }}
          >
            <Icon name="trash" size={15} />
          </Button>
        </div>
      )}
      {occ.readOnly && occ.owner === "friend" && (
        <p className="flex items-center gap-2 px-5 py-4 text-xs text-muted">
          <Icon name="lock" size={13} /> Only {occ.sharedBy ?? people[occ.ownerId]?.displayName ?? "your friend"} can change this event.
        </p>
      )}
    </div>
  );
}

function Row({ icon, label, swatch, avatars }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; swatch?: string; avatars?: { name: string; photoURL?: string }[] }) {
  return (
    <div className="flex items-center gap-2.5">
      <Icon name={icon} size={16} className="shrink-0 text-muted" />
      {swatch && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: swatch }} />}
      {/* The people involved, as an overlapping stack of profile pictures. */}
      {!!avatars?.length && (
        <span className="flex shrink-0 -space-x-1.5">
          {avatars.slice(0, 4).map((a, i) => (
            <span key={i} className="flex rounded-full ring-2 ring-bg" title={a.name}>
              <Avatar name={a.name} photoURL={a.photoURL} size={20} />
            </span>
          ))}
        </span>
      )}
      <span className="min-w-0 break-words">{label}</span>
    </div>
  );
}
