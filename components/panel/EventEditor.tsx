"use client";
import { Icon } from "@/components/ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar, type Draft } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { createEventType, DEFAULT_TYPE_COLOR, TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { addDays, fromDateInput, fromLocalInput, instantFromWall, localTimeZone, startOfDay, timeZoneList, toDateInput, toLocalInput, tzShortName, wallInZone } from "@/lib/dates";
import { describeRRule, firstOnOrAfter, formCanShow, MONTH_NAMES, ordinalName, recurrencePresets, rruleToSpec, sameRule, specToRRule, WEEKDAY_NAMES, WEEKDAYS, type NthWhat, type RecurrenceSpec, type WeekdayCode } from "@/lib/recurrence";
import { Avatar, Button, Field, PanelHeader, Segmented, Toggle, useUsers } from "@/components/ui/ui";
import { Select } from "@/components/ui/Select";
import { RichTextEditor } from "@/components/ui/RichText";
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

/** A titled group of fields, so every part of the form lines up the same way. */
function Group({ title, children, className = "" }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`space-y-3 ${className}`}>
      {title && <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-muted">{title}</h3>}
      {children}
    </section>
  );
}

export function EventEditor({ occ, draft, onDone }: Props) {
  const { user, profile } = useMe();
  const { eventTypes, groups, friends } = useData();
  const friendNames = useUsers(friends.map((f) => f.uid));
  const { setDraft } = useCalendar();
  const actions = useItemActions();
  const titleRef = useRef<HTMLInputElement>(null);
  // The item being edited, or (when duplicating) the item the new one is copied from.
  const item = occ?.item;
  const seed: Partial<Item> | undefined = item ?? draft?.from;
  const isNew = !occ;

  const initialStart = occ ? occ.start : draft!.start;
  const initialEnd = occ ? occ.end : draft!.end;
  const unscheduledTask = !!item && item.kind === "task" && !item.start;
  const local = localTimeZone();
  const initialTz = seed?.timeZone && !(seed.allDay ?? draft?.allDay) ? seed.timeZone : local;

  const [kind, setKind] = useState<"event" | "task">(seed?.kind ?? draft?.kind ?? "event");
  const [title, setTitle] = useState(seed?.title ?? "");
  const [description, setDescription] = useState(seed?.description ?? "");
  const [location, setLocation] = useState(seed?.location ?? "");
  const [allDay, setAllDay] = useState(seed?.allDay ?? draft?.allDay ?? false);
  const [scheduled, setScheduled] = useState(!unscheduledTask);
  // Date fields hold the wall clock of `tz` (the zone the event happens in).
  const [tz, setTz] = useState(initialTz);
  const [start, setStart] = useState<Date>(unscheduledTask ? nextHalfHour() : wallInZone(initialStart, initialTz));
  const [end, setEnd] = useState<Date>(unscheduledTask ? new Date(nextHalfHour().getTime() + (item?.durationMin ?? 30) * 60_000) : wallInZone(initialEnd, initialTz));
  const [durationMin, setDurationMin] = useState(seed?.durationMin ?? 30);
  const [dueDate, setDueDate] = useState<Date | null>(seed?.dueDate ?? null);
  const [priority, setPriority] = useState(seed?.priority ?? 0);
  const [typeId, setTypeId] = useState<string>(seed?.typeId ?? "");
  const [target, setTarget] = useState<string>(occ ? (occ.owner === "group" ? occ.ownerId : "me") : draft?.groupId ?? "me");
  const [rrule, setRrule] = useState<string | null>(occ ? occ.series.rrule ?? null : (seed?.rrule ?? null));
  const [reminder, setReminder] = useState<string>(seed?.reminders === undefined ? "default" : seed.reminders.length === 0 ? "none" : String(seed.reminders[0]));
  const [showAs, setShowAs] = useState<ShowAsChoice>(seed?.showAs ?? "");
  // An event shared with friends lives in sharedEvents: everyone in it can edit, and it has no type.
  const wasShared = occ?.owner === "shared";
  const iOwnIt = !wasShared || occ?.series.sharedOwner === user.uid;
  const [sharedWith, setSharedWith] = useState<string[]>((occ?.series.participants ?? draft?.from?.participants ?? []).filter((u) => u !== user.uid));
  const [saving, setSaving] = useState(false);
  const [newType, setNewType] = useState<string | null>(null);
  const [newTypeColor, setNewTypeColor] = useState(DEFAULT_TYPE_COLOR);
  const zones = useMemo(() => timeZoneList(initialTz), [initialTz]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  // Keep the highlighted range on the calendar in step with the form.
  useEffect(() => {
    if (isNew && scheduled) setDraft({ start: allDay ? start : instantFromWall(start, tz), end: allDay ? end : instantFromWall(end, tz), allDay, groupId: target === "me" ? null : target, kind, from: draft?.from });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draft.from never changes while the form is open
  }, [isNew, scheduled, start, end, allDay, tz, target, kind, setDraft]);

  const isGroup = target !== "me";
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- groups only hold events
    if (isGroup && kind === "task") setKind("event");
  }, [isGroup, kind]);

  const allDayEndInclusive = useMemo(() => addDays(end, -1), [end]);
  const invalid = scheduled && end <= start;
  const canShare = !isGroup && kind === "event" && scheduled && friends.length > 0 && iOwnIt;
  const sharing = !isGroup && kind === "event" && scheduled && (canShare ? sharedWith.length > 0 : wasShared);

  const save = async () => {
    if (!title.trim() || invalid) return;
    setSaving(true);
    const repeat = scheduled ? rrule : null;
    const zone = allDay ? local : tz;
    let from = allDay ? startOfDay(start) : instantFromWall(start, zone);
    let to = allDay ? startOfDay(end) : instantFromWall(end, zone);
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
      timeZone: zone,
      typeId: sharing ? null : typeId || null,
      rrule: repeat,
      reminders: reminder === "default" ? undefined : reminder === "none" ? [] : [Number(reminder)],
      showAs: showAs || undefined,
      // Non-owners can't change who is in a shared event, so leave the list alone for them.
      ...(canShare || !wasShared ? { sharedWith: canShare ? sharedWith.filter((u) => friends.some((f) => f.uid === u)) : [] } : {}),
    };
    if (kind === "task") {
      data.durationMin = scheduled ? Math.max(5, Math.round((end.getTime() - start.getTime()) / 60_000)) : durationMin;
      if (allDay && scheduled) data.durationMin = durationMin;
      data.dueDate = dueDate;
      data.priority = priority;
      if (isNew) data.completed = false;
    }
    if (isNew) data.exdates = [];
    const scope: Scope = isGroup ? { type: "group", gid: target } : sharing ? { type: "shared", uid: user.uid } : { type: "user", uid: user.uid };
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

  const heading = isNew ? (draft?.from ? `Duplicate ${kind}` : kind === "task" ? "New task" : "New event") : `Edit ${kind}`;

  return (
    <form
      className="flex h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          save();
        } else if (e.key === "Escape" && !e.defaultPrevented) {
          // A custom dropdown handles its own Esc first.
          e.stopPropagation();
          if (newType !== null) setNewType(null);
          else onDone(occ);
        }
      }}
    >
      <PanelHeader title={heading} subtitle={!isNew ? item?.title : undefined} onClose={() => onDone(occ)} />
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <Group>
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
        </Group>

        <Group title="When">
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
                  <Field label="Time zone">
                    <select className="ss-input" value={tz} onChange={(e) => setTz(e.target.value)} aria-label="Time zone">
                      {zones.map((z) => (
                        <option key={z} value={z}>
                          {z === local ? `${z.replace(/_/g, " ")} (your time zone)` : z.replace(/_/g, " ")}
                        </option>
                      ))}
                    </select>
                    {tz !== local && (
                      <p className="mt-1 text-[11px] text-muted">
                        {tzShortName(tz, instantFromWall(start, tz))} time. That is {fmtLocal(instantFromWall(start, tz))} for you.
                      </p>
                    )}
                  </Field>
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
        </Group>

        <Group title="Details">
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

          {!isGroup && !sharing && (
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
          <div>
            <span className="ss-label">Notes</span>
            <RichTextEditor value={description} onChange={setDescription} placeholder="Add details. You can use **bold**, *italic*, lists and links." />
          </div>
        </Group>

        {canShare && (
          <Group title="Share with friends">
            <div className="flex flex-wrap gap-1.5">
              {friends.map((f) => {
                const on = sharedWith.includes(f.uid);
                const name = friendNames[f.uid]?.displayName ?? "…";
                return (
                  <button
                    key={f.uid}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSharedWith(on ? sharedWith.filter((u) => u !== f.uid) : [...sharedWith, f.uid])}
                    className={`flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 text-xs font-bold ring-1 transition ${on ? "bg-accent/15 text-accent ring-accent" : "ring-line hover:ring-container"}`}
                  >
                    <Avatar name={name} photoURL={friendNames[f.uid]?.photoURL} size={20} />
                    {name}
                    {on && <Icon name="check" size={12} strokeWidth={3} />}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted">Friends you pick see this event in full and can edit it, like a group event. A shared event has no type; it takes the colour you give each friend (Friends tab).</p>
          </Group>
        )}

        {wasShared && !iOwnIt && (
          <Group title="Shared event">
            <p className="text-xs text-muted">
              Shared by {occ?.series.sharedOwnerName ?? "a friend"}. You can edit it. Only they can change who it is shared with.
            </p>
          </Group>
        )}

        <Group title="Reminders & availability">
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
            <Field label="Show as" className={scheduled ? "" : "col-span-2"}>
              <select className="ss-input" value={showAs} onChange={(e) => setShowAs(e.target.value as ShowAsChoice)}>
                <option value="">
                  {isGroup
                    ? "Busy (default)"
                    : `Follow type (${(typeId && eventTypes.find((t) => t.id === typeId)?.countsAsBusy === false) ? "free" : "busy"})`}
                </option>
                <option value="busy">Busy</option>
                <option value="free">Free</option>
              </select>
            </Field>
          </div>
          <p className="text-[11px] text-muted">Free events never block time in the busy view or group heatmap.</p>
        </Group>
      </div>
      <div className="flex gap-2 border-t border-line p-3">
        <Button type="button" variant="ghost" onClick={() => onDone(occ)} title="Cancel (Esc)">
          Cancel
        </Button>
        <Button type="submit" className="flex-1" loading={saving} disabled={!title.trim() || invalid} title="Save (Ctrl+Enter)">
          {isNew ? "Create" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

function fmtLocal(d: Date) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(d);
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
