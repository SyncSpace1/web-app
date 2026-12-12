"use client";
// Habit tracker panel: one card per habit with a year of squares (scroll sideways for older weeks). Click the round button to log
// today, or any square to change that day (a click adds one; once the target is reached, another
// click clears the day).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { createHabit, deleteHabit, HABIT_PALETTE, setHabitCount, subscribeHabitCounts, subscribeHabits, updateHabit } from "@/lib/firestore/habits";
import { habitBestStreak, habitCurrentStreak, habitDayKey, habitNextCount, type Habit, type HabitCounts } from "@/lib/habits";
import { Button, Empty, Field, IconButton, PanelHeader } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { textColorFor } from "@/components/calendar/TimeGrid";
import { HabitGraph, HabitLegend, HabitWeekdays } from "@/components/habits/HabitGraph";

export function HabitsPanel() {
  const { user } = useMe();
  const cal = useCalendar();
  const toast = useToast();
  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [counts, setCounts] = useState<HabitCounts>({});
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Habit | "new" | null>(null);
  const [today, setToday] = useState(() => new Date());

  // Roll over at midnight (checked once a minute).
  useEffect(() => {
    const t = setInterval(() => setToday((d) => (habitDayKey(d) === habitDayKey(new Date()) ? d : new Date())), 60_000);
    return () => clearInterval(t);
  }, []);

  const year = today.getFullYear();
  useEffect(() => {
    const fail = () => setFailed(true);
    const a = subscribeHabits(user.uid, setHabits, fail);
    const b = subscribeHabitCounts(user.uid, [year - 1, year], setCounts, fail);
    return () => {
      a();
      b();
    };
  }, [user.uid, year]);

  /** Shows the new count straight away; the subscription confirms it. */
  const setCount = useCallback(
    (h: Habit, day: Date, count: number) => {
      const key = habitDayKey(day);
      let previous: HabitCounts = {};
      setCounts((c) => {
        previous = c;
        const days = { ...(c[h.id] ?? {}) };
        if (count > 0) days[key] = count;
        else delete days[key];
        return { ...c, [h.id]: days };
      });
      setHabitCount(user.uid, h.id, day, count).catch((e) => {
        setCounts(previous);
        toast("Couldn't save", { body: errorMessage(e), tone: "error" });
      });
    },
    [toast, user.uid],
  );

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Habits" subtitle="Fill in a square each day you do it" onClose={() => cal.setPanelOpen(false)}>
        <IconButton label="New habit" data-quick="habit" onClick={() => setEditing("new")}>
          <Icon name="plus" />
        </IconButton>
      </PanelHeader>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {failed && habits === null ? (
          <Empty>Couldn&apos;t load your habits. Check your connection and reload.</Empty>
        ) : habits === null ? (
          [0, 1, 2].map((i) => <div key={i} className="ss-skeleton h-[176px] rounded-[12px]" />)
        ) : habits.length === 0 ? (
          <div className="ss-card flex flex-col items-center gap-3 px-4 py-8 text-center">
            <Icon name="heat" size={30} className="text-accent" />
            <h3 className="text-base font-extrabold">No habits yet</h3>
            <p className="text-sm text-muted">Add something you want to do every day and fill in a square each time you do it.</p>
            <Button onClick={() => setEditing("new")}>
              <Icon name="plus" size={16} /> New habit
            </Button>
          </div>
        ) : (
          habits.map((h) => <HabitCard key={h.id} habit={h} counts={counts[h.id] ?? EMPTY} today={today} onSet={setCount} onEdit={setEditing} />)
        )}
      </div>

      {editing && <HabitDialog habit={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

const EMPTY: Record<string, number> = {};

function HabitCard({ habit, counts, today, onSet, onEdit }: { habit: Habit; counts: Record<string, number>; today: Date; onSet: (h: Habit, day: Date, count: number) => void; onEdit: (h: Habit) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const todayCount = counts[habitDayKey(today)] ?? 0;
  const done = todayCount >= habit.target;
  const stats = useMemo(() => {
    const prefix = `${today.getFullYear()}-`;
    return {
      streak: habitCurrentStreak(counts, habit.target, today),
      best: habitBestStreak(counts, habit.target),
      year: Object.entries(counts).filter(([k, v]) => k.startsWith(prefix) && v >= habit.target).length,
    };
  }, [counts, habit.target, today]);

  // Narrow window: open on the newest weeks.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  const pick = useCallback((day: Date, count: number) => onSet(habit, day, habitNextCount(count, habit.target)), [habit, onSet]);

  return (
    <section className="ss-card p-3" aria-label={habit.name}>
      <div className="mb-2 flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-extrabold">{habit.name}</h3>
          <p className="truncate text-xs text-muted">
            {stats.streak > 0 ? `${stats.streak} day streak` : "No streak yet"} · best {stats.best}
            {habit.target > 1 ? ` · ${todayCount}/${habit.target} today` : ` · ${stats.year} in ${today.getFullYear()}`}
          </p>
        </div>
        <IconButton label={`Edit ${habit.name}`} onClick={() => onEdit(habit)}>
          <Icon name="edit" size={16} />
        </IconButton>
        <button
          onClick={() => onSet(habit, today, habitNextCount(todayCount, habit.target))}
          aria-label={done ? `${habit.name} is done today. Click to undo` : `Log ${habit.name} for today`}
          title={done ? "Done today. Click to undo" : "Log today"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[1.6px] transition hover:brightness-110"
          style={{ borderColor: habit.color, background: done ? habit.color : `color-mix(in srgb, ${habit.color} 16%, transparent)`, color: done ? textColorFor(habit.color) : habit.color }}
        >
          <Icon name={done ? "check" : "plus"} size={18} strokeWidth={2.6} />
        </button>
      </div>
      <div className="flex gap-1">
        <HabitWeekdays />
        <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto pb-1">
          <HabitGraph counts={counts} target={habit.target} color={habit.color} name={habit.name} today={today} onPick={pick} />
        </div>
      </div>
      <div className="mt-2 flex justify-end">
        <HabitLegend color={habit.color} />
      </div>
    </section>
  );
}

function HabitDialog({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const { user } = useMe();
  const toast = useToast();
  const { confirm } = useDialog();
  const [name, setName] = useState(habit?.name ?? "");
  const [color, setColor] = useState(habit?.color ?? HABIT_PALETTE[0]);
  const [target, setTarget] = useState(habit?.target ?? 1);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      onClose();
    } catch (e) {
      setBusy(false);
      toast("Couldn't save", { body: errorMessage(e), tone: "error" });
    }
  };

  const save = () => {
    if (!name.trim()) return;
    const data = { name, color, target };
    run(() => (habit ? updateHabit(user.uid, habit.id, data) : createHabit(user.uid, data)));
  };

  const remove = async () => {
    if (!habit) return;
    if (await confirm(`Delete “${habit.name}”?`, { body: "Its whole history is deleted too.", confirmLabel: "Delete", danger: true })) run(() => deleteHabit(user.uid, habit.id));
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onMouseDown={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={habit ? "Edit habit" : "New habit"}
        className="ss-fade-in w-full max-w-sm space-y-4 rounded-[12px] border border-line bg-rail p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2 className="text-base font-extrabold">{habit ? "Edit habit" : "New habit"}</h2>
        <Field label="Name">
          <input ref={input} className="ss-input" value={name} maxLength={40} placeholder="Read, Gym, Drink water…" onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <span className="ss-label">Colour</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
            {HABIT_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === color}
                aria-label={c}
                onClick={() => setColor(c)}
                className={`h-7 w-7 rounded-[8px] border-2 transition ${c === color ? "border-text" : "border-transparent hover:border-muted"}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
        <Field label="Times a day">
          <input type="number" min={1} max={20} className="ss-input !w-24" value={target} onChange={(e) => setTarget(Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)))} />
        </Field>
        <div className="flex gap-2 pt-1">
          <Button type="submit" className="flex-1" loading={busy} disabled={!name.trim()}>
            {habit ? "Save" : "Add habit"}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {habit && (
            <Button type="button" variant="danger" aria-label="Delete habit" title="Delete habit" disabled={busy} onClick={remove}>
              <Icon name="trash" size={15} />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
