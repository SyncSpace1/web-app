"use client";
// Subtasks of an event: the editable list in the form and the checklist in the details.
import { useEffect, useRef, useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { Icon } from "@/components/ui/Icon";
import { RichText, RichTextEditor } from "@/components/ui/RichText";
import { Button } from "@/components/ui/ui";
import { TimeInput } from "@/components/ui/TimeInput";
import { addDays, fmtDate, fmtTime, minutesOfDay, startOfDay } from "@/lib/dates";
import { canTickSubtasks, clockAfter, clockMinutes, isTicked, newSubtaskId, progressOf, sortSubtasks, subtaskTimes, withTick } from "@/lib/subtasks";
import type { Occurrence, Subtask } from "@/lib/types";

const LENGTH = 30;

/** Ticks a subtask, and shows it at once if this event is open in the panel. */
export function useSubtaskTick(occ: Occurrence) {
  const { refreshOpen } = useCalendar();
  const actions = useItemActions();
  return async (id: string, done: boolean) => {
    refreshOpen(withTick(occ, id, done));
    if (!(await actions.toggleSubtask(occ, id, done))) refreshOpen(occ);
  };
}

export function SubtaskTick({ done, title, onToggle, small = false, mark }: { done: boolean; title: string; onToggle?: () => void; small?: boolean; /** Colour behind the box, for its check; the page's own unless given. */ mark?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={title}
      title={onToggle ? (done ? "Mark as not done" : "Mark as done") : undefined}
      disabled={!onToggle}
      onPointerDown={(e) => e.stopPropagation()} // on a tile: don't start dragging it
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className={`inline-flex shrink-0 items-center justify-center border-current ${small ? "h-3.5 w-3.5 rounded-[3px] border-[1.5px]" : "h-5 w-5 rounded-[5px] border-2"} ${done ? "bg-current" : ""} ${onToggle ? "cursor-pointer hover:scale-110" : ""}`}
    >
      {done && (
        <span className="flex text-bg" style={mark ? { color: mark } : undefined}>
          <Icon name="check" size={small ? 9 : 13} strokeWidth={4} />
        </span>
      )}
    </button>
  );
}

// ---------- details ----------

export function SubtaskChecklist({ occ, onFinish }: { occ: Occurrence; /** Offered once everything is ticked. */ onFinish?: () => void }) {
  const tick = useSubtaskTick(occ);
  const [open, setOpen] = useState<string | null>(null);
  const list = sortSubtasks(occ.item.subtasks ?? []);
  if (!list.length) return null;
  const { done, total } = progressOf(occ);
  const canToggle = canTickSubtasks(occ);

  return (
    <section aria-label="Subtasks" className="ss-card p-4">
      <div className="flex items-baseline justify-between text-sm">
        <h4 className="font-bold">Subtasks</h4>
        <span className="tabular-nums text-muted" aria-live="polite">
          {done} of {total} done
        </span>
      </div>
      <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-text/10">
        <div className="h-full rounded-full transition-[width] duration-200 ease-out" style={{ width: `${(done / total) * 100}%`, background: occ.color }} />
      </div>
      <ul className="mt-2">
        {list.map((s) => {
          const ticked = isTicked(occ, s.id);
          const t = subtaskTimes(occ, s);
          const shown = open === s.id;
          return (
            <li key={s.id} className="py-1.5">
              <div className="flex items-start gap-2.5">
                <SubtaskTick done={ticked} title={s.title} onToggle={canToggle ? () => tick(s.id, !ticked) : undefined} />
                <div className={`min-w-0 flex-1 text-sm leading-5 ${ticked ? "text-muted" : ""}`}>
                  <span className={`break-words font-semibold ${ticked ? "line-through" : ""}`}>{s.title}</span>
                  {t && <div className="text-xs tabular-nums text-muted">{timeLabel(occ.start, t)}</div>}
                </div>
                {s.note && (
                  <button type="button" aria-label={`Note on ${s.title}`} aria-expanded={shown} title={shown ? "Hide the note" : "Show the note"} onClick={() => setOpen(shown ? null : s.id)} className={`-m-1 rounded-tile p-1.5 hover:bg-text/10 ${shown ? "" : "text-muted"}`}>
                    <Icon name="note" size={15} />
                  </button>
                )}
              </div>
              {shown && <RichText text={s.note!} className="ss-fade-in ml-[30px] mt-1 text-sm text-muted" />}
            </li>
          );
        })}
      </ul>
      {onFinish && done === total && (
        <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--rule)] pt-3 text-sm">
          <span>All done. Is the event done too?</span>
          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={onFinish}>
            Mark it done
          </Button>
        </div>
      )}
    </section>
  );
}

/** With the day in front when it isn't the event's first one. */
function timeLabel(eventStart: Date, t: { start: Date; end: Date }) {
  const day = startOfDay(t.start).getTime() === startOfDay(eventStart).getTime() ? "" : `${fmtDate(t.start, { weekday: "short", month: "short", day: "numeric" })}, `;
  return `${day}${fmtTime(t.start)} – ${fmtTime(t.end)}`;
}

// ---------- form ----------

interface FieldProps {
  value: Subtask[];
  onChange: (list: Subtask[]) => void;
  /** The event's own time, on the clock the form shows. */
  start: Date;
  end: Date;
  allDay: boolean;
  /** False for a to-do without a time: its subtasks can't have one either. */
  timed: boolean;
  /** Other people are in the event. */
  shared: boolean;
}

export function SubtasksField({ value, onChange, start, end, allDay, timed, shared }: FieldProps) {
  const root = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [notes, setNotes] = useState<Set<string>>(() => new Set());
  const length = clockMinutes(start, end);
  // Days to pick from: only an event that is longer than a day has a choice.
  const days = length > 1440 ? Math.min(60, Math.ceil((minutesOfDay(start) + length) / 1440)) : 1;

  useEffect(() => {
    if (!focus) return;
    root.current?.querySelector<HTMLInputElement>(`[data-subtask="${focus}"]`)?.focus();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- focus once, after the new row is there
    setFocus(null);
  }, [focus]);

  const patch = (id: string, p: Partial<Subtask>) => onChange(value.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const add = (after?: string) => {
    const s: Subtask = { id: newSubtaskId(), title: "" };
    const i = after ? value.findIndex((x) => x.id === after) + 1 : value.length;
    onChange([...value.slice(0, i), s, ...value.slice(i)]);
    setFocus(s.id);
  };
  const remove = (id: string) => {
    const i = value.findIndex((s) => s.id === id);
    onChange(value.filter((s) => s.id !== id));
    setFocus(value[i - 1]?.id ?? null);
  };
  /** Right after the last one with a time, or at the start (9 o'clock on a whole day). */
  const addTime = (id: string) => {
    const last = Math.max(allDay ? 540 : 0, ...value.map((s) => s.endMin ?? 0));
    const at = Math.max(0, Math.min(last, length - LENGTH));
    patch(id, { startMin: at, endMin: Math.min(at + LENGTH, Math.max(length, at + 5)) });
  };
  /** Moves it to `min` on day `day` of the event, keeping its length. */
  const setStart = (s: Subtask, min: number, day?: number) => {
    let at = min + (day ?? 0) * 1440 - minutesOfDay(start);
    // An evening event that runs past midnight: 1:00 is on its second day.
    if (day === undefined && at < 0 && at + 1440 < length) at += 1440;
    patch(s.id, { startMin: at, endMin: at + (s.endMin! - s.startMin!) });
  };
  const setEnd = (s: Subtask, min: number) => {
    const from = minutesOfDay(clockAfter(start, s.startMin!));
    const next = s.startMin! + ((min - from + 1440) % 1440 || 1440);
    // Before its own start: it moves earlier, unless the event does run on to that time the next day.
    if (min <= from && next > length) {
      const kept = s.endMin! - s.startMin!;
      const to = s.startMin! + min - from;
      return patch(s.id, { startMin: to - kept, endMin: to });
    }
    patch(s.id, { endMin: next });
  };

  return (
    <div ref={root} role="group" aria-label="Subtasks">
      <span className="ss-label">Subtasks</span>
      {value.length > 0 && (
        <ul className="ss-card mb-1.5 divide-y divide-[var(--rule)]">
          {value.map((s) => {
            const hasTime = timed && s.startMin !== undefined;
            const at = hasTime ? clockAfter(start, s.startMin!) : start;
            const day = Math.round((startOfDay(at).getTime() - startOfDay(start).getTime()) / 86_400_000);
            const outside = hasTime && (s.startMin! < 0 || s.endMin! > length);
            const noted = notes.has(s.id) || !!s.note;
            const name = s.title.trim() || "subtask";
            return (
              <li key={s.id} className="space-y-1.5 px-3 py-2">
                <div className="flex items-center gap-1">
                  <input
                    data-subtask={s.id}
                    className="min-w-0 flex-1 bg-transparent py-1 text-sm font-semibold outline-none placeholder:font-normal placeholder:text-muted"
                    placeholder="What needs doing?"
                    aria-label="Subtask name"
                    value={s.title}
                    onChange={(e) => patch(s.id, { title: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault(); // Enter adds the next one instead of saving the event
                        if (s.title.trim()) add(s.id);
                      } else if (e.key === "Backspace" && !s.title && !s.note) {
                        e.preventDefault();
                        remove(s.id);
                      }
                    }}
                  />
                  {timed && !hasTime && <RowButton icon="clock" label={`Add a time to ${name}`} onClick={() => addTime(s.id)} />}
                  {!noted && <RowButton icon="note" label={`Add a note to ${name}`} onClick={() => setNotes(new Set(notes).add(s.id))} />}
                  <RowButton icon="close" label={`Remove ${name}`} onClick={() => remove(s.id)} />
                </div>
                {hasTime && (
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    {days > 1 && (
                      <select className="ss-input w-auto! py-1.5!" aria-label={`Day of ${name}`} value={day} onChange={(e) => setStart(s, minutesOfDay(at), Number(e.target.value))}>
                        {Array.from({ length: Math.max(days, day + 1) }, (_, i) => (
                          <option key={i} value={i}>
                            {fmtDate(addDays(start, i), { weekday: "short", month: "short", day: "numeric" })}
                          </option>
                        ))}
                      </select>
                    )}
                    <TimeInput className="w-[92px]" label={`Start of ${name}`} value={minutesOfDay(at)} onChange={(m) => setStart(s, m, days > 1 ? day : undefined)} />
                    <span className="text-muted">–</span>
                    <TimeInput className="w-[92px]" label={`End of ${name}`} value={minutesOfDay(clockAfter(start, s.endMin!))} onChange={(m) => setEnd(s, m)} />
                    <RowButton icon="close" label={`Remove the time of ${name}`} onClick={() => patch(s.id, { startMin: undefined, endMin: undefined })} />
                  </div>
                )}
                {outside && <p className="text-2xs text-muted">Outside the event&apos;s own time.</p>}
                {noted && (
                  <RichTextEditor
                    compact
                    autoFocus={notes.has(s.id) && !s.note}
                    placeholder="Note"
                    label={`Note on ${name}`}
                    value={s.note ?? ""}
                    onChange={(note) => {
                      setNotes(new Set(notes).add(s.id)); // stays open while it's emptied
                      patch(s.id, { note });
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="ss-chip text-muted" onClick={() => add()}>
        + Add subtask
      </button>
      {shared && value.length > 0 && <p className="mt-1.5 text-2xs text-muted">Everyone in the event sees these, and a tick counts for all of you.</p>}
    </div>
  );
}

function RowButton({ icon, label, onClick }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="shrink-0 rounded-tile p-1.5 text-muted hover:bg-text/10 hover:text-text">
      <Icon name={icon} size={15} />
    </button>
  );
}
