"use client";
import { Icon } from "@/components/ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar, type Draft } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { createEventType, DEFAULT_TYPE_COLOR, TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { addDays, fromDateInput, fromLocalInput, localTimeZone, startOfDay, toDateInput, toLocalInput } from "@/lib/dates";
import { describeRRule, firstOnOrAfter, formCanShow, MONTH_NAMES, ordinalName, recurrencePresets, rruleToSpec, sameRule, specToRRule, WEEKDAY_NAMES, WEEKDAYS, type NthWhat, type RecurrenceSpec, type WeekdayCode } from "@/lib/recurrence";
import { Button, Field, PanelHeader, Segmented, Toggle } from "@/components/ui/ui";
import { Select } from "@/components/ui/Select";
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
  const [rrule, setRrule] = useState<string | null>(occ?.series.rrule ?? null);
  const [reminder, setReminder] = useState<string>(item?.reminders === undefined ? "default" : item.reminders.length === 0 ? "none" : String(item.reminders[0]));
  const [showAs, setShowAs] = useState<ShowAsChoice>(item?.showAs ?? "");
  const [saving, setSaving] = useState(false);
  const [newType, setNewType] = useState<string | null>(null);
  const [newTypeColor, setNewTypeColor] = useState(DEFAULT_TYPE_COLOR);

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
    const repeat = scheduled ? rrule : null;
    let from = allDay ? startOfDay(start) : start;
    let to = allDay ? startOfDay(end) : end;
    // A new or changed repeat starts on the first day its rule allows:
    // "weekdays" picked on a Saturday begins that Monday.
    if (repeat && !sameRule(repeat, occ?.series.rrule)) {
      const first = firstOnOrAfter(repeat, from);
      to = new Date(first.getTime() + (to.getTime() - from.getTime()));
      from = first;
    }
    const data: Partial<Item> = {
      kind,
      title: title.trim(),
      description: description.trim() || undefined,
      location: location.trim() || undefined,
      allDay: scheduled ? allDay : false,
      start: scheduled ? from : null,
      end: scheduled ? to : null,
      timeZone: localTimeZone(),
      typeId: typeId || null,
      rrule: repeat,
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
    const id = await createEventType(user.uid, newType, newTypeColor);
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
            <RepeatEditor value={rrule} onChange={setRrule} start={start} />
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
              <div className="flex items-center gap-2">
                <ColorPicker value={newTypeColor} colors={TYPE_PALETTE} label="New type color" onChange={setNewTypeColor} />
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

const NTH_CHOICES = [1, 2, 3, 4, -1];
const chip = (on: boolean) => `rounded-full text-xs font-extrabold transition ${on ? "bg-accent text-on-accent" : "bg-raised text-muted hover:text-text"}`;

/**
 * "Repeat" for an event starting at `start`. `value` is the stored RRULE, or
 * null for an event that happens once. Offers the common choices, and a custom
 * form for everything else.
 */
function RepeatEditor({ value, onChange, start }: { value: string | null; onChange: (rrule: string | null) => void; start: Date }) {
  const startMs = start.getTime();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the instant, not the Date object
  const presets = useMemo(() => recurrencePresets(start), [startMs]);
  const presetIdx = presets.findIndex((p) => (p.rrule ? sameRule(p.rrule, value) : !value));
  const [custom, setCustom] = useState(presetIdx < 0);
  const spec = rruleToSpec(value, start);
  const showable = !value || formCanShow(value, start);
  const set = (patch: Partial<RecurrenceSpec>) => onChange(specToRRule({ ...spec, ...patch }, start));
  /** Flips `v` in a multi-select list, but never empties it. */
  const flip = <T,>(list: T[], v: T): T[] => (list.includes(v) ? (list.length > 1 ? list.filter((x) => x !== v) : list) : [...list, v]);
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year", none: "" }[spec.freq];

  return (
    <div className="space-y-2">
      <div>
        <span className="ss-label">Repeat</span>
        <Select<string>
          label="Repeat"
          value={custom || presetIdx < 0 ? "custom" : String(presetIdx)}
          options={[
            ...presets.map((p, i) => ({ value: String(i), label: p.label, hint: p.hint })),
            { value: "custom", label: "Custom…", divider: true },
          ]}
          onChange={(v) => {
            if (v === "custom") {
              setCustom(true);
              if (!value) onChange("RRULE:FREQ=WEEKLY");
            } else {
              setCustom(false);
              onChange(presets[Number(v)].rrule);
            }
          }}
        />
      </div>
      {(custom || presetIdx < 0) && value && !showable && (
        <p className="rounded-[8px] bg-raised px-3 py-2 text-xs text-muted">
          This repeat came from another calendar and uses options SyncSpace can&apos;t edit. It keeps working as it is; pick another option above to replace it.
        </p>
      )}
      {(custom || presetIdx < 0) && value && showable && (
        <div className="space-y-3 rounded-[8px] bg-bg p-3 ring-1 ring-line">
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Every</span>
            <input
              type="number"
              min={1}
              max={99}
              className="ss-input !w-16"
              value={spec.interval}
              onChange={(e) => set({ interval: Math.min(99, Math.max(1, Number(e.target.value) || 1)) })}
              aria-label="Interval"
            />
            <Select
              label="Unit"
              className="w-28"
              value={spec.freq}
              options={(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const).map((f) => ({
                value: f,
                label: { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[f] + (spec.interval > 1 ? "s" : ""),
              }))}
              onChange={(freq) => set({ freq })}
            />
          </div>

          {spec.freq === "DAILY" && (
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted">Skip weekends</span>
              <Toggle checked={spec.skipWeekends} onChange={(skipWeekends) => set({ skipWeekends })} label="Skip weekends" />
            </label>
          )}

          {spec.freq === "WEEKLY" && (
            <div className="flex gap-1" role="group" aria-label="Days of the week">
              {WEEKDAYS.map((w: WeekdayCode, i) => (
                <button key={w} type="button" title={WEEKDAY_NAMES[i]} aria-label={WEEKDAY_NAMES[i]} aria-pressed={spec.byDay.includes(w)} onClick={() => set({ byDay: flip(spec.byDay, w) })} className={`h-8 w-8 ${chip(spec.byDay.includes(w))}`}>
                  {w.charAt(0)}
                </button>
              ))}
            </div>
          )}

          {spec.freq === "MONTHLY" && (
            <div className="space-y-2">
              <Segmented
                size="sm"
                value={spec.monthMode}
                options={[
                  { value: "days", label: "On days" },
                  { value: "nth", label: "On the…" },
                ]}
                onChange={(monthMode) => set({ monthMode })}
              />
              {spec.monthMode === "days" ? (
                <div className="grid grid-cols-7 gap-1" role="group" aria-label="Days of the month">
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                    <button key={d} type="button" aria-pressed={spec.monthDays.includes(d)} onClick={() => set({ monthDays: flip(spec.monthDays, d) })} className={`h-7 ${chip(spec.monthDays.includes(d))}`}>
                      {d}
                    </button>
                  ))}
                  <button type="button" aria-pressed={spec.monthDays.includes(-1)} onClick={() => set({ monthDays: flip(spec.monthDays, -1) })} className={`col-span-4 h-7 ${chip(spec.monthDays.includes(-1))}`}>
                    Last day
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Select label="Which one" className="w-28" value={spec.nth} options={NTH_CHOICES.map((n) => ({ value: n, label: ordinalName(n) }))} onChange={(nth) => set({ nth })} />
                  <Select<NthWhat>
                    label="Day"
                    className="min-w-0 flex-1"
                    value={spec.nthWhat}
                    options={[
                      ...WEEKDAYS.map((w, i) => ({ value: w as NthWhat, label: WEEKDAY_NAMES[i] })),
                      { value: "day", label: "day", divider: true },
                      { value: "weekday", label: "weekday", hint: "Mon–Fri" },
                    ]}
                    onChange={(nthWhat) => set({ nthWhat })}
                  />
                </div>
              )}
            </div>
          )}

          {spec.freq === "YEARLY" && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted">On day {start.getDate()} of</p>
              <div className="grid grid-cols-6 gap-1" role="group" aria-label="Months">
                {MONTH_NAMES.map((m, i) => (
                  <button key={m} type="button" aria-pressed={spec.months.includes(i + 1)} onClick={() => set({ months: flip(spec.months, i + 1) })} className={`h-7 ${chip(spec.months.includes(i + 1))}`}>
                    {m.slice(0, 3)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Ends</span>
            <Select
              label="Ends"
              className="w-28"
              value={spec.ends}
              options={[
                { value: "never", label: "Never" },
                { value: "until", label: "On date" },
                { value: "count", label: "After" },
              ]}
              onChange={(ends) => set({ ends, until: spec.until ?? addDays(start, 30), count: spec.count ?? 10 })}
            />
            {spec.ends === "until" && (
              <input type="date" className="ss-input !w-auto" min={toDateInput(start)} value={toDateInput(spec.until ?? addDays(start, 30))} onChange={(e) => set({ until: fromDateInput(e.target.value) ?? undefined })} />
            )}
            {spec.ends === "count" && (
              <>
                <input type="number" min={1} max={999} className="ss-input !w-16" value={spec.count ?? 10} onChange={(e) => set({ count: Math.max(1, Number(e.target.value) || 1) })} />
                <span className="text-muted">times</span>
              </>
            )}
          </div>
          {unit && <p className="text-xs font-bold text-accent">{describeRRule(value, start)}</p>}
        </div>
      )}
    </div>
  );
}
