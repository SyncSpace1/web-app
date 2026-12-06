"use client";
import { Icon } from "@/components/ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar, type Draft } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { createEventType, TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { addDays, fromDateInput, fromLocalInput, localTimeZone, startOfDay, toDateInput, toLocalInput } from "@/lib/dates";
import { rruleToSpec, specToRRule, WEEKDAYS, type RecurrenceSpec, type WeekdayCode } from "@/lib/recurrence";
import { Button, Field, PanelHeader, Segmented, Toggle } from "@/components/ui/ui";
import type { Item, Occurrence, ShowAs } from "@/lib/types";
import type { Scope } from "@/lib/firestore/items";

const REMINDER_OPTIONS: { value: string; label: string }[] = [
  { value: "default", label: "Default" },
  { value: "none", label: "No reminder" },
  { value: "0", label: "At start" },
  { value: "5", label: "5 min before" },
  { value: "10", label: "10 min before" },
  { value: "15", label: "15 min before" },
  { value: "30", label: "30 min before" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" },
];

/** "Show as" (SPEC §3.2): "" follows the event type's "Counts as busy". */
type ShowAsChoice = "" | ShowAs;

interface Props {
  /** Editing an existing occurrence (or an unscheduled task); null when creating. */
  occ: Occurrence | null;
  draft?: Draft;
  onDone: (savedOcc?: Occurrence | null) => void;
}

export function EventEditor({ occ, draft, onDone }: Props) {
  const { user, profile } = useMe();
  const { eventTypes, groups } = useData();
  const { setDraft } = useCalendar();
  const actions = useItemActions();
  const titleRef = useRef<HTMLInputElement>(null);
  const item = occ?.item;
  const isNew = !occ;

  const initialStart = occ ? occ.start : draft!.start;
  const initialEnd = occ ? occ.end : draft!.end;
  const unscheduledTask = !!item && item.kind === "task" && !item.start;

  const [kind, setKind] = useState<"event" | "task">(item?.kind ?? draft?.kind ?? "event");
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [location, setLocation] = useState(item?.location ?? "");
  const [allDay, setAllDay] = useState(item?.allDay ?? draft?.allDay ?? false);
  const [scheduled, setScheduled] = useState(!unscheduledTask);
  const [start, setStart] = useState<Date>(unscheduledTask ? nextHalfHour() : initialStart);
  const [end, setEnd] = useState<Date>(unscheduledTask ? new Date(nextHalfHour().getTime() + (item?.durationMin ?? 30) * 60_000) : initialEnd);
  const [durationMin, setDurationMin] = useState(item?.durationMin ?? 30);
  const [dueDate, setDueDate] = useState<Date | null>(item?.dueDate ?? null);
  const [priority, setPriority] = useState(item?.priority ?? 0);
  const [typeId, setTypeId] = useState<string>(item?.typeId ?? "");
  const [target, setTarget] = useState<string>(occ ? (occ.owner === "group" ? occ.ownerId : "me") : draft?.groupId ?? "me");
  const [spec, setSpec] = useState<RecurrenceSpec>(() => rruleToSpec(occ?.series.rrule));
  const [reminder, setReminder] = useState<string>(item?.reminders === undefined ? "default" : item.reminders.length === 0 ? "none" : String(item.reminders[0]));
  const [showAs, setShowAs] = useState<ShowAsChoice>(item?.showAs ?? "");
  const [saving, setSaving] = useState(false);
  const [newType, setNewType] = useState<string | null>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  // Keep the highlighted range on the calendar in step with the form.
  useEffect(() => {
    if (isNew && scheduled) setDraft({ start, end, allDay, groupId: target === "me" ? null : target, kind });
  }, [isNew, scheduled, start, end, allDay, target, kind, setDraft]);

  const isGroup = target !== "me";
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- groups only hold events
    if (isGroup && kind === "task") setKind("event");
  }, [isGroup, kind]);

  const allDayEndInclusive = useMemo(() => addDays(end, -1), [end]);
  const invalid = scheduled && end <= start;

  const save = async () => {
    if (!title.trim() || invalid) return;
    setSaving(true);
    const rrule = scheduled ? specToRRule(spec) : null;
    const data: Partial<Item> = {
      kind,
      title: title.trim(),
      description: description.trim() || undefined,
      location: location.trim() || undefined,
      allDay: scheduled ? allDay : false,
      start: scheduled ? (allDay ? startOfDay(start) : start) : null,
      end: scheduled ? (allDay ? startOfDay(end) : end) : null,
      timeZone: localTimeZone(),
      typeId: typeId || null,
      rrule,
      reminders: reminder === "default" ? undefined : reminder === "none" ? [] : [Number(reminder)],
      showAs: showAs || undefined,
    };
    if (kind === "task") {
      data.durationMin = scheduled ? Math.max(5, Math.round((end.getTime() - start.getTime()) / 60_000)) : durationMin;
      if (allDay && scheduled) data.durationMin = durationMin;
      data.dueDate = dueDate;
      data.priority = priority;
      if (isNew) data.completed = false;
    }
    if (isNew) data.exdates = [];
    const scope: Scope = isGroup ? { type: "group", gid: target } : { type: "user", uid: user.uid };
    const ok = await actions.save(occ, data, scope);
    setSaving(false);
    if (ok) onDone();
  };

  const addType = async () => {
    if (!newType?.trim()) return setNewType(null);
    const color = TYPE_PALETTE[eventTypes.length % TYPE_PALETTE.length];
    const id = await createEventType(user.uid, newType, color);
    setTypeId(id);
    setNewType(null);
  };

  return (
    <form
      className="flex h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
      }}
    >
      <PanelHeader title={isNew ? (kind === "task" ? "New task" : "New event") : `Edit ${kind}`} onClose={() => onDone(occ)} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {!isGroup && (
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: "event", label: "Event" },
              { value: "task", label: "Task" },
            ]}
          />
        )}
        <input
          ref={titleRef}
          className="ss-input !py-2.5 !text-lg !font-extrabold"
          placeholder={kind === "task" ? "What needs doing?" : "What's happening?"}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Title"
          required
        />

        {kind === "task" && (
          <div className="flex items-center justify-between rounded-[8px] bg-bg px-3 py-2">
            <span className="text-sm font-bold">On the calendar</span>
            <Toggle checked={scheduled} onChange={setScheduled} label="Schedule this task" />
          </div>
        )}

        {scheduled ? (
          <div className="space-y-3 rounded-[8px] bg-bg p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold">All day</span>
              <Toggle
                checked={allDay}
                onChange={(v) => {
                  setAllDay(v);
                  if (v) {
                    const s = startOfDay(start);
                    setStart(s);
                    setEnd(addDays(s, Math.max(1, Math.round((startOfDay(end).getTime() - s.getTime()) / 86_400_000) || 1)));
                  } else {
                    const s = new Date(startOfDay(start).getTime() + 9 * 3600_000);
                    setStart(s);
                    setEnd(new Date(s.getTime() + 3600_000));
                  }
                }}
                label="All day"
              />
            </div>
            {allDay ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label="From">
                  <input
                    type="date"
                    className="ss-input"
                    value={toDateInput(start)}
                    onChange={(e) => {
                      const d = fromDateInput(e.target.value);
                      if (!d) return;
                      const len = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000));
                      setStart(d);
                      setEnd(addDays(d, len));
                    }}
                  />
                </Field>
                <Field label="To">
                  <input
                    type="date"
                    className="ss-input"
                    value={toDateInput(allDayEndInclusive)}
                    min={toDateInput(start)}
                    onChange={(e) => {
                      const d = fromDateInput(e.target.value);
                      if (d) setEnd(addDays(d, 1));
                    }}
                  />
                </Field>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2">
                <Field label="Starts">
                  <input
                    type="datetime-local"
                    className="ss-input"
                    step={300}
                    value={toLocalInput(start)}
                    onChange={(e) => {
                      const d = fromLocalInput(e.target.value);
                      if (!d) return;
                      const len = end.getTime() - start.getTime();
                      setStart(d);
                      setEnd(new Date(d.getTime() + len));
                    }}
                  />
                </Field>
                <Field label="Ends">
                  <input
                    type="datetime-local"
                    className={`ss-input ${invalid ? "!border-danger" : ""}`}
                    step={300}
                    value={toLocalInput(end)}
                    onChange={(e) => {
                      const d = fromLocalInput(e.target.value);
                      if (d) setEnd(d);
                    }}
                  />
                </Field>
                {invalid && <p className="text-xs font-bold text-danger">The end needs to be after the start.</p>}
              </div>
            )}
            <RepeatEditor spec={spec} onChange={setSpec} start={start} />
          </div>
        ) : (
          <Field label="Estimated time">
            <select className="ss-input" value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))}>
              {[15, 30, 45, 60, 90, 120, 180, 240].map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} min` : `${m / 60} h`}
                </option>
              ))}
            </select>
          </Field>
        )}

        {kind === "task" && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Due">
              <input type="date" className="ss-input" value={dueDate ? toDateInput(dueDate) : ""} onChange={(e) => setDueDate(fromDateInput(e.target.value))} />
            </Field>
            <Field label="Priority">
              <select className="ss-input" value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
                <option value={0}>None</option>
                <option value={1}>Low</option>
                <option value={2}>Medium</option>
                <option value={3}>High</option>
              </select>
            </Field>
          </div>
        )}

        <Field label="Calendar">
          <select className="ss-input" value={target} onChange={(e) => setTarget(e.target.value)} disabled={unscheduledTask}>
            <option value="me">My calendar</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} (group)
              </option>
            ))}
          </select>
        </Field>

        {!isGroup && (
          <Field label="Type">
            {newType === null ? (
              <div className="flex flex-wrap gap-1.5">
                <TypeChip active={!typeId} color="#90A4AE" label="None" onClick={() => setTypeId("")} />
                {eventTypes.map((t) => (
                  <TypeChip key={t.id} active={typeId === t.id} color={t.color} label={t.name} onClick={() => setTypeId(t.id)} />
                ))}
                <button type="button" onClick={() => setNewType("")} className="rounded-full border border-dashed border-line px-2.5 py-1 text-xs font-bold text-muted hover:border-accent hover:text-accent">
                  + New type
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  autoFocus
                  className="ss-input"
                  placeholder="e.g. Gym"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addType();
                    }
                    if (e.key === "Escape") setNewType(null);
                  }}
                />
                <Button type="button" size="sm" onClick={addType}>
                  Add
                </Button>
              </div>
            )}
          </Field>
        )}

        <Field label="Location">
          <input className="ss-input" placeholder="Add a place" value={location} onChange={(e) => setLocation(e.target.value)} />
        </Field>
        <Field label="Notes">
          <textarea className="ss-input min-h-[72px] resize-y" placeholder="Add details" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>

        <div className="grid grid-cols-2 gap-2">
          {scheduled && (
            <Field label="Reminder">
              <select className="ss-input" value={reminder} onChange={(e) => setReminder(e.target.value)}>
                {REMINDER_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.value === "default" ? `Default (${profile.defaultReminderMin} min)` : o.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Show as">
            <select className="ss-input" value={showAs} onChange={(e) => setShowAs(e.target.value as ShowAsChoice)}>
              <option value="">
                {isGroup
                  ? "Busy (default)"
                  : `Follow type (${(typeId && eventTypes.find((t) => t.id === typeId)?.countsAsBusy === false) ? "free" : "busy"})`}
              </option>
              <option value="busy">Busy</option>
              <option value="free">Free</option>
            </select>
            <p className="mt-1 text-[11px] text-muted">Free events never block time in the busy view or group heatmap.</p>
          </Field>
        </div>
      </div>
      <div className="flex gap-2 border-t border-line p-3">
        <Button type="submit" className="flex-1" loading={saving} disabled={!title.trim() || invalid}>
          {isNew ? "Create" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(occ)}>
          Cancel
        </Button>
        {occ && !occ.readOnly && (
          <Button
            type="button"
            variant="danger"
            aria-label={`Delete this ${kind}`}
            title={`Delete this ${kind}`}
            onClick={async () => {
              // Unscheduled to-dos have no occurrence on the calendar; delete the doc itself.
              const ok = unscheduledTask ? await actions.removeTask(occ.item) : await actions.remove(occ);
              if (ok) onDone(null);
            }}
          >
            <Icon name="trash" size={15} />
          </Button>
        )}
      </div>
    </form>
  );
}

function nextHalfHour() {
  const d = new Date();
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d;
}

function TypeChip({ active, color, label, onClick }: { active: boolean; color: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ring-1 transition ${active ? "bg-container ring-accent" : "ring-line hover:ring-container"}`}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {label}
    </button>
  );
}

function RepeatEditor({ spec, onChange, start }: { spec: RecurrenceSpec; onChange: (s: RecurrenceSpec) => void; start: Date }) {
  const dayCode = WEEKDAYS[(start.getDay() + 6) % 7];
  return (
    <div className="space-y-2">
      <Field label="Repeat">
        <select
          className="ss-input"
          value={spec.freq}
          onChange={(e) => {
            const freq = e.target.value as RecurrenceSpec["freq"];
            onChange({ ...spec, freq, byDay: freq === "WEEKLY" && spec.byDay.length === 0 ? [dayCode] : spec.byDay });
          }}
        >
          <option value="none">Does not repeat</option>
          <option value="DAILY">Daily</option>
          <option value="WEEKLY">Weekly</option>
          <option value="MONTHLY">Monthly</option>
          <option value="YEARLY">Yearly</option>
        </select>
      </Field>
      {spec.freq !== "none" && (
        <>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Every</span>
            <input
              type="number"
              min={1}
              max={99}
              className="ss-input !w-16"
              value={spec.interval}
              onChange={(e) => onChange({ ...spec, interval: Math.max(1, Number(e.target.value) || 1) })}
              aria-label="Interval"
            />
            <span className="text-muted">{({ DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" } as const)[spec.freq]}(s)</span>
          </div>
          {spec.freq === "WEEKLY" && (
            <div className="flex gap-1" role="group" aria-label="Days of the week">
              {WEEKDAYS.map((w: WeekdayCode) => {
                const on = spec.byDay.includes(w);
                return (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onChange({ ...spec, byDay: on ? spec.byDay.filter((x) => x !== w) : [...spec.byDay, w] })}
                    className={`h-8 w-8 rounded-full text-xs font-extrabold transition ${on ? "bg-accent text-on-accent" : "bg-raised text-muted hover:text-text"}`}
                  >
                    {w.charAt(0)}
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Ends</span>
            <select className="ss-input !w-auto" value={spec.ends} onChange={(e) => onChange({ ...spec, ends: e.target.value as RecurrenceSpec["ends"], until: spec.until ?? addDays(start, 30), count: spec.count ?? 10 })}>
              <option value="never">Never</option>
              <option value="until">On date</option>
              <option value="count">After</option>
            </select>
            {spec.ends === "until" && (
              <input type="date" className="ss-input !w-auto" value={toDateInput(spec.until ?? addDays(start, 30))} onChange={(e) => onChange({ ...spec, until: fromDateInput(e.target.value) ?? undefined })} />
            )}
            {spec.ends === "count" && (
              <>
                <input type="number" min={1} className="ss-input !w-16" value={spec.count ?? 10} onChange={(e) => onChange({ ...spec, count: Math.max(1, Number(e.target.value) || 1) })} />
                <span className="text-muted">times</span>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
