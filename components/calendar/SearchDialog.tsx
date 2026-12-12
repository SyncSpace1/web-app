"use client";
// Search over my own events and to-dos (title, notes, location, type), like the phone's search.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { fetchAllItems } from "@/lib/firestore/items";
import { normalizeColor } from "@/lib/firestore/eventTypes";
import { itemDurationMs } from "@/lib/expand";
import { fmtDate, fmtHm, startOfDay, startOfWeek } from "@/lib/dates";
import { Icon } from "@/components/ui/Icon";
import { Avatar, Segmented, useUsers } from "@/components/ui/ui";
import { DEFAULT_EVENT_COLOR } from "./useOccurrences";
import type { Item, Occurrence } from "@/lib/types";

type Filter = "all" | "events" | "tasks" | "people";

export function SearchDialog() {
  const { user } = useMe();
  const { typeMap, friends } = useData();
  const [filter, setFilter] = useState<Filter>("all");
  const people = useUsers(friends.map((f) => f.uid));
  const cal = useCalendar();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [now] = useState(() => Date.now());
  const close = () => cal.setSearchOpen(false);

  useEffect(() => {
    input.current?.focus();
    fetchAllItems(user.uid)
      .then(setItems)
      .catch(() => setError(true));
  }, [user.uid]);

  const hits = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term || !items) return [];
    // Upcoming first (soonest on top), then to-dos without a time, then past (most recent first).
    const bucket = (i: Item) => (!i.start ? 1 : i.start.getTime() < now ? 2 : 0);
    if (filter === "people") return [];
    return items
      .filter((i) => (filter === "all" ? true : filter === "tasks" ? i.kind === "task" : i.kind !== "task"))
      .filter((i) => [i.title, i.description, i.location, i.typeId].some((v) => (v ?? "").toLowerCase().includes(term)))
      .sort((a, b) => {
        const ba = bucket(a);
        const bb = bucket(b);
        if (ba !== bb) return ba - bb;
        if (!a.start || !b.start) return 0;
        return ba === 0 ? a.start.getTime() - b.start.getTime() : b.start.getTime() - a.start.getTime();
      })
      .slice(0, 50);
  }, [q, items, now, filter]);

  const friendHits = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term || (filter !== "all" && filter !== "people")) return [];
    return friends.filter((f) => (people[f.uid]?.displayName ?? "").toLowerCase().includes(term) || (people[f.uid]?.email ?? "").toLowerCase().includes(term));
  }, [q, friends, people, filter]);

  const colorOf = (i: Item) => (i.typeId && typeMap.get(i.typeId)?.color) || (i.color ? normalizeColor(i.color) : DEFAULT_EVENT_COLOR);

  const pick = (i: Item) => {
    close();
    const start = i.start ?? new Date();
    const occ: Occurrence = {
      key: `search:${i.id}`,
      item: i,
      series: i,
      start,
      end: i.end ?? new Date(start.getTime() + itemDurationMs(i)),
      owner: "me",
      ownerId: user.uid,
      color: colorOf(i),
      readOnly: i.source?.provider === "google",
      free: false,
    };
    if (!i.start) {
      // Unscheduled to-do: open it for editing, as the task list does.
      cal.setPanel({ mode: "details", occ, editing: true });
      return;
    }
    cal.setAnchor(cal.view === "week" ? startOfWeek(i.start) : startOfDay(i.start));
    // A repeating event opens as the whole series (its first occurrence).
    cal.setPanel({ mode: "details", occ });
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/50 p-4 pt-[12vh]" onMouseDown={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="ss-fade-in flex max-h-[70vh] w-full max-w-lg flex-col overflow-hidden rounded-[12px] border border-line bg-rail shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setCursor((c) => Math.min(c + 1, hits.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setCursor((c) => Math.max(c - 1, 0));
          } else if (e.key === "Enter" && hits[cursor]) pick(hits[cursor]);
        }}
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Icon name="search" size={18} className="shrink-0 text-muted" />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor(0);
            }}
            placeholder="Search events, tasks and people"
            aria-label="Search events, tasks and people"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
          />
          <kbd className="rounded-[4px] bg-raised px-1.5 py-0.5 text-[10px] font-bold text-muted">Esc</kbd>
        </div>
        <div className="border-b border-line px-3 py-2">
          <Segmented
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "events", label: "Events" },
              { value: "tasks", label: "Tasks" },
              { value: "people", label: "People" },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {friendHits.length > 0 && (
            <ul className="mb-2 space-y-1.5">
              {friendHits.map((f) => (
                <li key={f.uid}>
                  <button
                    onClick={() => {
                      close();
                      cal.selectFriend(f.uid);
                    }}
                    className="ss-card flex w-full items-center gap-3 px-3 py-2 text-left transition hover:ring-1 hover:ring-accent"
                  >
                    <Avatar name={people[f.uid]?.displayName ?? "?"} photoURL={people[f.uid]?.photoURL} uid={f.uid} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold">{people[f.uid]?.displayName}</span>
                      <span className="block text-xs text-muted">Show their calendar</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error ? (
            <p className="p-6 text-center text-sm text-muted">Couldn&apos;t load your events. Try again.</p>
          ) : !q.trim() ? (
            <p className="p-6 text-center text-sm text-muted">Find events, tasks and friends. Filter above to narrow it down.</p>
          ) : !items ? (
            <div className="space-y-2 p-1">
              {[0, 1, 2].map((i) => (
                <div key={i} className="ss-skeleton h-12" />
              ))}
            </div>
          ) : hits.length === 0 && friendHits.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">Nothing matches “{q.trim()}”.</p>
          ) : (
            <ul className="space-y-1.5">
              {hits.map((i, n) => {
                const color = colorOf(i);
                const when = !i.start
                  ? "Unscheduled to-do"
                  : `${fmtDate(i.start, { weekday: "short", day: "numeric", month: "short", year: i.start.getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}${i.allDay ? "" : ` · ${fmtHm(i.start)}`}`;
                return (
                  <li key={i.id}>
                    <button
                      onClick={() => pick(i)}
                      onMouseEnter={() => setCursor(n)}
                      className={`ss-card flex w-full items-center gap-3 px-3 py-2 text-left transition ${n === cursor ? "ring-1 ring-accent" : ""}`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]" style={{ background: `${color}38`, color }}>
                        <Icon name={i.kind === "task" ? "check" : "calendar"} size={17} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm font-bold ${i.completed ? "line-through opacity-60" : ""}`}>{i.title}</span>
                        <span className="block truncate text-xs text-muted">
                          {when}
                          {i.typeId ? ` · ${i.typeId}` : ""}
                        </span>
                      </span>
                      {i.rrule && <Icon name="repeat" size={14} className="shrink-0 text-muted" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
