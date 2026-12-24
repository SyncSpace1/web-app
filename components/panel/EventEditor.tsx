"use client";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar, type Draft } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { createEventType, DEFAULT_TYPE_COLOR, TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { addDays, atMinutes, minutesOfDay, fromDateInput, fmtDate, fmtTime, instantFromWall, localTimeZone, startOfDay, timeZoneList, toDateInput, tzShortName, wallInZone } from "@/lib/dates";
import { describeRRule, firstOnOrAfter, formCanShow, MONTH_NAMES, ordinalName, recurrencePresets, rruleToSpec, sameRule, specToRRule, WEEKDAY_NAMES, WEEKDAYS, type NthWhat, type RecurrenceSpec, type WeekdayCode } from "@/lib/recurrence";
import { Avatar, Button, Field, PanelHeader, Segmented, Toggle, useUsers } from "@/components/ui/ui";
import { Select } from "@/components/ui/Select";
import { PRIORITY_LABELS } from "@/components/ui/Priority";
import { RichTextEditor } from "@/components/ui/RichText";
import { TimeInput } from "@/components/ui/TimeInput";
import { CHECKBOX_HINTS, CHECKBOX_LABELS, CHECKBOXES, checkboxFields, checkboxOf } from "@/lib/completion";
import type { Checkbox, Item, Occurrence, ShowAs, Subtask } from "@/lib/types";
import type { Scope } from "@/lib/firestore/items";
import { firstName } from "@/lib/names";
import { agentOn } from "@/lib/firestore/users";
import { createAgentItem, updateAgentItem } from "@/lib/firestore/agent";
import { moveToAgent } from "@/lib/firestore/items";
import { useToast } from "@/components/providers/ToastProvider";
import { cleanSubtasks, rebaseSubtasks, sortSubtasks, subtasksAsText } from "@/lib/subtasks";
import { SubtasksField } from "./Subtasks";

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
  /** Editing an existing occurrence (or an item with no time); null when creating. */
  occ: Occurrence | null;
  draft?: Draft;
  onDone: (savedOcc?: Occurrence | null) => void;
}

/** A titled group of fields, so every part of the form lines up the same way. */
function Group({ title, children, className = "" }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`space-y-2.5 ${className}`}>
      {title && <h3 className="text-sm font-bold">{title}</h3>}
      {children}
    </section>
  );
}

/** One property of the item: its name on the left, its value on the right. */
function Prop({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-2.5 px-3 text-sm">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="flex min-w-0 flex-1 justify-end">{children}</span>
    </label>
  );
}

export function EventEditor({ occ, draft, onDone }: Props) {
  const { user, profile } = useMe();
  const { eventTypes, groups, friends } = useData();
  const friendNames = useUsers(friends.map((f) => f.uid));
  const { setDraft, agentView } = useCalendar();
  const actions = useItemActions();
  const toast = useToast();
  const titleRef = useRef<HTMLInputElement>(null);
  const item = occ?.item;
  const seed = item;
  const isNew = !occ;

  /** Assigned to the AI: it goes on the assistant calendar, with only the fields that one has. */
  const agentItem = occ?.owner === "agent";
  const canAssign = agentOn(profile) && !occ?.item.completed && (!occ || agentItem || (occ.owner === "me" && !occ.readOnly && !occ.series.rrule));
  const agentType = eventTypes.find((t) => t.id === profile.agentCalendar?.defaultType)?.id ?? "";
  const startsAssigned = canAssign && !!draft?.forAgent;
  const [assigned, setAssigned] = useState(startsAssigned || agentItem);
  // The assistant's items have a time of day, so a whole day drawn for it starts at 9.
  const drawnDay = startsAssigned && !!draft?.allDay;
  const initialStart = occ ? occ.start : drawnDay ? nineOn(draft!.start) : draft!.start;
  const initialEnd = occ ? occ.end : drawnDay ? new Date(initialStart.getTime() + 3600_000) : draft!.end;
  const unscheduledTask = !!item && !item.start;
  const local = localTimeZone();
  const initialTz = seed?.timeZone && !(seed.allDay ?? draft?.allDay) ? seed.timeZone : local;

  /** The checkbox picked by hand or already saved; null follows the type's setting, then mine. */
  const [boxPick, setBoxPick] = useState<Checkbox | null>(seed ? checkboxOf(seed) : null);
  const [title, setTitle] = useState(seed?.title ?? "");
  const [description, setDescription] = useState(seed?.agent?.brief ?? seed?.description ?? "");
  const [location, setLocation] = useState(seed?.location ?? "");
  const [allDay, setAllDay] = useState(seed?.allDay ?? (!drawnDay && draft?.allDay) ?? false);
  const [onCalendar, setOnCalendar] = useState(!unscheduledTask && !(isNew && draft?.unscheduled));
  // Date fields hold the wall clock of `tz` (the zone the event happens in).
  const [tz, setTz] = useState(initialTz);
  const [start, setStart] = useState<Date>(unscheduledTask ? nextHalfHour() : wallInZone(initialStart, initialTz));
  const [end, setEnd] = useState<Date>(unscheduledTask ? new Date(nextHalfHour().getTime() + (item?.durationMin ?? 30) * 60_000) : wallInZone(initialEnd, initialTz));
  const [durationMin, setDurationMin] = useState(seed?.durationMin ?? 30);
  const [dueDate, setDueDate] = useState<Date | null>(seed?.dueDate ?? null);
  const [priority, setPriority] = useState(seed?.priority ?? 0);
  const [typeId, setTypeId] = useState<string>(seed?.typeId ?? (startsAssigned ? agentType : ""));
  const [target, setTarget] = useState<string>(occ ? (occ.owner === "group" ? occ.ownerId : "me") : draft?.groupId ?? "me");
  const [rrule, setRrule] = useState<string | null>(occ ? occ.series.rrule ?? null : (seed?.rrule ?? null));
  const [reminder, setReminder] = useState<string>(seed?.reminders === undefined ? "default" : seed.reminders.length === 0 ? "none" : String(seed.reminders[0]));
  const [showAs, setShowAs] = useState<ShowAsChoice>(seed?.showAs ?? "");
  // An event shared with friends lives in sharedEvents: everyone in it can edit, and it has no type.
  const wasShared = occ?.owner === "shared";
  const iOwnIt = !wasShared || occ?.series.sharedOwner === user.uid;
  const [sharedWith, setSharedWith] = useState<string[]>((occ?.series.participants ?? []).filter((u) => u !== user.uid));
  const [subtasks, setSubtasks] = useState<Subtask[]>(() => sortSubtasks(seed?.subtasks ?? []));
  const [saving, setSaving] = useState(false);
  const [newType, setNewType] = useState<string | null>(null);
  const [newTypeColor, setNewTypeColor] = useState(DEFAULT_TYPE_COLOR);
  const zones = useMemo(() => timeZoneList(initialTz), [initialTz]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  /** Subtasks move along with the start. When it only jumps to or from midnight (all day on or off), they keep their time of day. */
  const jumpTo = (s: Date) => {
    setSubtasks((list) => rebaseSubtasks(list, minutesOfDay(s) - minutesOfDay(start)));
    setStart(s);
  };

  const forAgent = assigned && (canAssign || agentItem);
  /** The chip flips between me and the assistant; flipping back restores what the assistant can't have. */
  const mine = useRef<{ onCalendar: boolean; target: string; sharedWith: string[]; typeId: string; allDay: { start: Date; end: Date } | null } | null>(null);
  const assign = (on: boolean) => {
    setAssigned(on);
    if (on) {
      mine.current = { onCalendar, target, sharedWith, typeId, allDay: allDay ? { start, end } : null };
      // It works at a time of day, on its own.
      setOnCalendar(true);
      setTarget("me");
      setSharedWith([]);
      if (allDay) makeTimed();
      if (!typeId) setTypeId(agentType);
    } else if (mine.current) {
      const was = mine.current;
      setOnCalendar(was.onCalendar);
      setTarget(was.target);
      setSharedWith(was.sharedWith);
      if (!was.typeId && typeId === agentType) setTypeId("");
      if (was.allDay) {
        setAllDay(true);
        jumpTo(was.allDay.start);
        setEnd(was.allDay.end);
      }
    }
  };
  /** All day → 9 to 10 on its first day. */
  const makeTimed = () => {
    const s = nineOn(start);
    setAllDay(false);
    jumpTo(s);
    setEnd(new Date(s.getTime() + 3600_000));
  };

  const isGroup = target !== "me";
  /** An item is of one type or in one group, so picking a type takes it out of the group. */
  const pickType = (id: string) => {
    setTypeId(id);
    setTarget("me");
  };
  // The assistant's, group and shared events always have a time, and one day of a repeating item can't lose its own.
  const mustSchedule = forAgent || isGroup || wasShared || !!occ?.series.rrule;
  const scheduled = mustSchedule || onCalendar;
  const canShare = !forAgent && !isGroup && scheduled && friends.length > 0 && iOwnIt;
  const sharing = !isGroup && scheduled && (canShare ? sharedWith.length > 0 : wasShared);
  // Without a time nothing can pass, so it waits for a tick. With other people in it, a tick
  // would count for everyone, so it has no checkbox to choose.
  const othersInIt = isGroup || sharing;
  const typeBox = eventTypes.find((t) => t.id === typeId)?.checkbox;
  const checkbox: Checkbox = othersInIt ? "auto" : !scheduled ? "self" : (boxPick ?? typeBox ?? profile.defaultCheckbox ?? "auto");
  const { kind } = checkboxFields(checkbox);

  // Keep the highlighted range on the calendar in step with the form.
  useEffect(() => {
    if (!isNew) return;
    if (!scheduled) setDraft(null);
    else setDraft({ start: allDay ? start : instantFromWall(start, tz), end: allDay ? end : instantFromWall(end, tz), allDay, groupId: target === "me" ? null : target, kind });
  }, [isNew, scheduled, start, end, allDay, tz, target, kind, setDraft]);

  const allDayEndInclusive = useMemo(() => addDays(end, -1), [end]);
  const invalid = scheduled && end <= start;

  /** Moves the start (keeping the length) or the end to another day or time of day. */
  const setWhen = (which: "start" | "end", day: Date, min: number) => {
    const d = atMinutes(day, min);
    if (which === "end") return setEnd(d);
    setStart(d);
    setEnd(new Date(d.getTime() + (end.getTime() - start.getTime())));
  };

  const save = async () => {
    if (!title.trim() || invalid) return;
    setSaving(true);
    const repeat = scheduled && !forAgent ? rrule : null;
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
    if (forAgent) {
      const place = location.trim();
      const brief = [description.trim(), subtasksAsText({ start: from }, cleanSubtasks(subtasks), from, fmtTime), place && `Location: ${place}`].filter(Boolean).join("\n\n");
      const work = { title: title.trim(), start: from, end: to, timeZone: zone, typeId: typeId || null, brief };
      const ok = await actions.guard(() => (agentItem ? updateAgentItem(user.uid, occ.item, work) : occ ? moveToAgent(user.uid, occ.series, work) : createAgentItem(user.uid, work)));
      setSaving(false);
      if (!ok) return;
      if (agentItem) return onDone(occ);
      toast("Assigned to your assistant", agentView === "mine" ? { body: "Choose Assistant above the calendar to see its tasks." } : undefined);
      return onDone();
    }
    const data: Partial<Item> = {
      ...checkboxFields(checkbox),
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
      priority,
      subtasks: cleanSubtasks(subtasks),
      // Non-owners can't change who is in a shared event, so leave the list alone for them.
      ...(canShare || !wasShared ? { sharedWith: canShare ? sharedWith.filter((u) => friends.some((f) => f.uid === u)) : [] } : {}),
    };
    if (checkbox === "self") {
      data.durationMin = scheduled ? Math.max(5, Math.round((end.getTime() - start.getTime()) / 60_000)) : durationMin;
      if (allDay && scheduled) data.durationMin = durationMin;
      data.dueDate = dueDate;
    }
    if (isNew || agentItem) {
      data.completed = false;
      data.exdates = [];
    }
    const scope: Scope = isGroup ? { type: "group", gid: target } : sharing ? { type: "shared", uid: user.uid } : { type: "user", uid: user.uid };
    const ok = await actions.save(occ, data, scope);
    setSaving(false);
    if (ok) onDone();
  };

  const addType = async () => {
    if (!newType?.trim()) return setNewType(null);
    const id = await createEventType(user.uid, newType, newTypeColor);
    pickType(id);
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
      <PanelHeader title={isNew ? "New item" : "Edit item"} subtitle={!isNew ? item?.title : undefined} onClose={() => onDone(occ)} />
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <Group>
          <input
            ref={titleRef}
            className="ss-title-input"
            placeholder="What's the plan?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Title"
            required
          />
          <div className="flex flex-wrap gap-1.5">
            {canAssign && (
              <FormChip
                icon={forAgent ? "bot" : "friends"}
                on={forAgent}
                label={forAgent ? "For assistant" : "For me"}
                title={forAgent ? "Your AI assistant does it. Click to make it yours" : "Click to assign it to your AI assistant"}
                onClick={() => assign(!forAgent)}
              />
            )}
            {scheduled ? (
              <FormChip icon="clock" on label={whenLabel(start, end, allDay)} onRemove={mustSchedule ? undefined : () => setOnCalendar(false)} removeLabel="Remove the time" />
            ) : (
              <FormChip icon="clock" label="Add time" title="Put it on the calendar" onClick={() => setOnCalendar(true)} />
            )}
            {!forAgent &&
              checkbox === "self" &&
              (dueDate ? (
                <FormChip icon="flag" on label={`Due ${fmtDate(dueDate, { weekday: "short", month: "short", day: "numeric" })}`} onRemove={() => setDueDate(null)} removeLabel="Remove the due date" />
              ) : (
                <FormChip icon="flag" label="Due date" title="Set the day it must be done by" onClick={() => setDueDate(startOfDay(new Date()))} />
              ))}
            {!othersInIt && !forAgent && (
              <FormChip
                icon={checkbox === "none" ? "minus" : checkbox === "self" ? "check" : "repeat"}
                label={CHECKBOX_LABELS[checkbox]}
                title={scheduled ? "Click to change how it gets ticked off" : "With no time, it waits for you to tick it"}
                onClick={scheduled ? () => setBoxPick(CHECKBOXES[(CHECKBOXES.indexOf(checkbox) + 1) % CHECKBOXES.length]) : undefined}
              />
            )}
          </div>
          <p className="text-2xs text-muted" aria-live="polite">
            {agentItem && !forAgent ? "Saving moves it to your calendar. What the assistant wrote down goes into its notes." : forAgent ? (isNew || agentItem ? "Goes on your assistant's calendar. It picks the work up from the start time." : "Saving moves it to your assistant's calendar. Its reminder, priority and due date don't go with it; subtasks go into the brief.") : othersInIt ? "Other people are in it, so it has no checkbox." : scheduled ? CHECKBOX_HINTS[checkbox] : "A to-do: it waits in your list until you tick it or add a time."}
          </p>
        </Group>

        <Group>
          {!sharing && (
            <div role="group" aria-label="Type">
              <span className="ss-label">Type</span>
              {newType === null ? (
                <div className="flex flex-wrap gap-1.5">
                  <TypeChip active={!isGroup && !typeId} color="#90A4AE" label="None" onClick={() => pickType("")} />
                  {eventTypes.map((t) => (
                    <TypeChip key={t.id} active={!isGroup && typeId === t.id} color={t.color} label={t.name} onClick={() => pickType(t.id)} />
                  ))}
                  <button type="button" onClick={() => setNewType("")} className="ss-chip text-muted">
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
            </div>
          )}
          {!forAgent && !unscheduledTask && groups.length > 0 && (
            <div role="group" aria-label="Group">
              <span className="ss-label flex! items-center gap-1.5">
                <Icon name="groups" size={14} /> {sharing ? "Or put it in a group instead" : "Or put it in a group"}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {groups.map((g) => {
                  const on = target === g.id;
                  return (
                    <button key={g.id} type="button" aria-pressed={on} onClick={() => (setTypeId(""), setTarget(on ? "me" : g.id))} className={`ss-chip pl-1.5 ${on ? "ss-chip-on" : ""}`}>
                      {/* A letter on a square, as groups look everywhere; types are a dot. */}
                      <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-tile text-2xs font-bold text-[#111]" style={{ background: g.color }}>
                        {g.name.charAt(0).toUpperCase()}
                      </span>
                      {g.name}
                    </button>
                  );
                })}
              </div>
              {isGroup && <p className="mt-1.5 text-2xs text-muted">Everyone in {groups.find((g) => g.id === target)?.name ?? "the group"} sees it and can change it.</p>}
            </div>
          )}
        </Group>

        <Group>
          {scheduled ? (
            <div className="ss-card space-y-3 p-3">
              {!forAgent && (
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">All day</span>
                  <Toggle
                    checked={allDay}
                    onChange={(v) => {
                      if (!v) return makeTimed();
                      setAllDay(true);
                      const s = startOfDay(start);
                      jumpTo(s);
                      setEnd(addDays(s, Math.max(1, Math.round((startOfDay(end).getTime() - s.getTime()) / 86_400_000) || 1)));
                    }}
                    label="All day"
                  />
                </div>
              )}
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
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-11 shrink-0 text-sm text-muted">Starts</span>
                      <input
                        type="date"
                        className="ss-input min-w-0 flex-1 px-2.5!"
                        aria-label="Start day"
                        value={toDateInput(start)}
                        onChange={(e) => {
                          const d = fromDateInput(e.target.value);
                          if (d) setWhen("start", d, minutesOfDay(start));
                        }}
                      />
                      <TimeInput className="w-[92px]" label="Start time" value={minutesOfDay(start)} onChange={(m) => setWhen("start", startOfDay(start), m)} />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-11 shrink-0 text-sm text-muted">Ends</span>
                      <input
                        type="date"
                        className={`ss-input min-w-0 flex-1 px-2.5! ${invalid ? "!border-danger" : ""}`}
                        aria-label="End day"
                        value={toDateInput(end)}
                        onChange={(e) => {
                          const d = fromDateInput(e.target.value);
                          if (d) setWhen("end", d, minutesOfDay(end));
                        }}
                      />
                      <TimeInput className="w-[92px]" label="End time" invalid={invalid} value={minutesOfDay(end)} onChange={(m) => setWhen("end", startOfDay(end), m)} />
                    </div>
                  </div>
                  {invalid && <p className="text-xs font-semibold text-danger">The end needs to be after the start.</p>}
                  <Field label="Time zone">
                    <select className="ss-input" value={tz} onChange={(e) => setTz(e.target.value)} aria-label="Time zone">
                      {zones.map((z) => (
                        <option key={z} value={z}>
                          {z === local ? `${z.replace(/_/g, " ")} (your time zone)` : z.replace(/_/g, " ")}
                        </option>
                      ))}
                    </select>
                    {tz !== local && (
                      <p className="mt-1 text-2xs text-muted">
                        {tzShortName(tz, instantFromWall(start, tz))} time. That is {fmtLocal(instantFromWall(start, tz))} for you.
                      </p>
                    )}
                  </Field>
                </div>
              )}
              {!forAgent && <RepeatEditor value={rrule} onChange={setRrule} start={start} />}
            </div>
          ) : null}
        </Group>

        <Group>
          {!(forAgent && scheduled) && (
            <div className="ss-card divide-y divide-[var(--rule)]">
              {!scheduled && (
                <Prop label="Takes">
                  <select className="ss-prop" value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} aria-label="Estimated time">
                    {[15, 30, 45, 60, 90, 120, 180, 240].map((m) => (
                      <option key={m} value={m}>
                        {m < 60 ? `${m} min` : `${m / 60} h`}
                      </option>
                    ))}
                  </select>
                </Prop>
              )}
              {!forAgent && (
                <>
                  {checkbox === "self" && dueDate && (
                    <Prop label="Due">
                      <input type="date" className="ss-prop" value={toDateInput(dueDate)} onChange={(e) => setDueDate(fromDateInput(e.target.value))} />
                    </Prop>
                  )}
                  <Prop label="Priority">
                    <select className="ss-prop" value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
                      {PRIORITY_LABELS.map((label, i) => (
                        <option key={label} value={i}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Prop>
                  <Prop label="Location">
                    <input className="ss-prop w-full" placeholder="Add a place" value={location} onChange={(e) => setLocation(e.target.value)} />
                  </Prop>
                  {scheduled && (
                    <Prop label="Reminder">
                      <select className="ss-prop" value={reminder} onChange={(e) => setReminder(e.target.value)}>
                        {REMINDER_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.value === "default" ? `Default (${profile.defaultReminderMin} min)` : o.label}
                          </option>
                        ))}
                      </select>
                    </Prop>
                  )}
                  <Prop label="Show as">
                    <select className="ss-prop" value={showAs} onChange={(e) => setShowAs(e.target.value as ShowAsChoice)} title="Free events never block time in the busy view or group heatmap">
                      <option value="">
                        {isGroup
                          ? "Busy (default)"
                          : `Follow type (${(typeId && eventTypes.find((t) => t.id === typeId)?.countsAsBusy === false) ? "free" : "busy"})`}
                      </option>
                      <option value="busy">Busy</option>
                      <option value="free">Free</option>
                    </select>
                  </Prop>
                </>
              )}
            </div>
          )}
          {!forAgent && <SubtasksField value={subtasks} onChange={setSubtasks} start={start} end={end} allDay={allDay} timed={scheduled} shared={othersInIt} />}
          <div>
            <span className="ss-label">{forAgent ? "Brief: what the assistant should do" : "Notes"}</span>
            <RichTextEditor key={forAgent ? "brief" : "notes"} value={description} onChange={setDescription} placeholder={forAgent ? "What to do, why, where to look, and what done means" : "Add details, an agenda, links…"} />
          </div>
        </Group>

        {canShare && (
          <Group title="Share with a friend">
            <div className="flex flex-wrap gap-1.5">
              {friends.map((f) => {
                const on = sharedWith.includes(f.uid);
                const name = firstName(friendNames[f.uid]?.displayName) || "…";
                return (
                  <button
                    key={f.uid}
                    type="button"
                    aria-pressed={on}
                    // One friend an event: picking another swaps them.
                    onClick={() => setSharedWith(on ? [] : [f.uid])}
                    className={`ss-chip pl-1.5 ${on ? "ss-chip-on" : ""}`}
                  >
                    <Avatar name={name} photoURL={friendNames[f.uid]?.photoURL} size={20} />
                    {name}
                    {on && <Icon name="check" size={12} strokeWidth={3} />}
                  </button>
                );
              })}
            </div>
            <p className="text-2xs text-muted">One friend can be in an event. They see it in full and can edit it; for more people, use a group. A shared event has no type; it takes the colour you give that friend (Friends tab).</p>
          </Group>
        )}

        {wasShared && !iOwnIt && (
          <Group title="Shared event">
            <p className="text-xs text-muted">
              Shared by {occ?.series.sharedOwnerName ?? "a friend"}. You can edit it. Only they can change who it is shared with.
            </p>
          </Group>
        )}

      </div>
      <div className="flex gap-2 p-4">
        <Button type="button" variant="ghost" onClick={() => onDone(occ)} title="Cancel (Esc)">
          Cancel
        </Button>
        <Button type="submit" className="flex-1" loading={saving} disabled={!title.trim() || invalid} title="Save (Ctrl+Enter)">
          {isNew ? "Create" : forAgent === agentItem ? "Save changes" : forAgent ? "Move to assistant" : "Move to my calendar"}
        </Button>
      </div>
    </form>
  );
}

const fmtLocal = (d: Date) => `${fmtDate(d, { weekday: "short" })} ${fmtTime(d)}`;

/** "Fri, Dec 18, 3:00 PM – 4:00 PM", as short as it can be. */
function whenLabel(start: Date, end: Date, allDay: boolean) {
  const day = (d: Date) => fmtDate(d, { weekday: "short", month: "short", day: "numeric" });
  const last = allDay ? addDays(end, -1) : end;
  const oneDay = toDateInput(start) === toDateInput(last);
  if (allDay) return oneDay ? day(start) : `${day(start)} – ${day(last)}`;
  return `${day(start)}, ${fmtTime(start)} – ${oneDay ? "" : `${day(end)}, `}${fmtTime(end)}`;
}

const nineOn = (day: Date) => new Date(startOfDay(day).getTime() + 9 * 3600_000);

function nextHalfHour() {
  const d = new Date();
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d;
}

/** One choice under the title. With `onRemove` it shows a set value and a ✕; without `onClick` it is fixed. */
function FormChip({ icon, label, title, on = false, onClick, onRemove, removeLabel }: { icon: IconName; label: string; title?: string; on?: boolean; onClick?: () => void; onRemove?: () => void; removeLabel?: string }) {
  const look = `ss-chip ${on ? "ss-chip-on" : ""}`;
  const body = (
    <>
      <Icon name={icon} size={13} className="shrink-0" />
      {label}
    </>
  );
  if (onClick)
    return (
      <button type="button" title={title} onClick={onClick} className={look}>
        {body}
      </button>
    );
  return (
    <span title={title} className={look}>
      {body}
      {onRemove && (
        <button type="button" aria-label={removeLabel} title={removeLabel} onClick={onRemove} className="-mr-1.5 rounded-tile p-1 hover:bg-current/20">
          <Icon name="close" size={11} strokeWidth={3} />
        </button>
      )}
    </span>
  );
}

function TypeChip({ active, color, label, onClick }: { active: boolean; color: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`ss-chip ${active ? "ss-chip-on" : ""}`}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {label}
    </button>
  );
}

const NTH_CHOICES = [1, 2, 3, 4, -1];
const chip = (on: boolean) => `ss-chip ${on ? "ss-chip-on" : ""}`;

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
        <p className="rounded-sm bg-raised px-3 py-2 text-xs text-muted">
          This repeat came from another calendar and uses options SyncSpace can&apos;t edit. It keeps working as it is; pick another option above to replace it.
        </p>
      )}
      {(custom || presetIdx < 0) && value && showable && (
        <div className="space-y-3 rounded-sm bg-text/5 p-3">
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
          {unit && <p className="text-xs font-semibold text-muted">{describeRRule(value, start)}</p>}
        </div>
      )}
    </div>
  );
}
