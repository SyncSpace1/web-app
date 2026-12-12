"use client";
// UI state: current view/date, what the context panel shows, the highlighted range, group heatmap.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { addDays, addMonths, startOfDay, startOfMonth, startOfWeek } from "@/lib/dates";
import type { Item, Occurrence } from "@/lib/types";

export type View = "day" | "3day" | "week" | "month";
export const VIEW_LABELS: Record<View, string> = { day: "Day", "3day": "3 days", week: "Week", month: "Month" };

export interface Draft {
  start: Date;
  end: Date;
  allDay: boolean;
  groupId?: string | null;
  kind?: "event" | "task";
  /** Pre-fills the new-event form from this item (Duplicate). */
  from?: Partial<Item>;
}

export type Panel =
  | { mode: "tasks" }
  | { mode: "habits" }
  | { mode: "new"; draft: Draft }
  | { mode: "details"; occ: Occurrence; editing?: boolean }
  | { mode: "group"; gid: string }
  | { mode: "friends" }
  | { mode: "groups" }
  | { mode: "bookings" }
  | { mode: "settings" };

interface CalendarState {
  view: View;
  setView: (v: View) => void;
  anchor: Date;
  setAnchor: (d: Date) => void;
  today: () => void;
  page: (dir: 1 | -1) => void;
  range: { start: Date; end: Date; days: Date[] };
  panel: Panel;
  setPanel: (p: Panel) => void;
  panelOpen: boolean;
  setPanelOpen: (v: boolean) => void;
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  /** Group whose heatmap is drawn on the calendar. */
  heatGroupId: string | null;
  setHeatGroupId: (gid: string | null) => void;
  excludedMembers: Set<string>;
  toggleMember: (uid: string) => void;
  friendOverlays: Set<string>;
  toggleFriendOverlay: (uid: string) => void;
  /** Show only this friend's calendar over mine (null clears), like the phone's selector. */
  selectFriend: (uid: string | null) => void;
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
  /** "Preview as…" (SPEC §3.1): show my calendar as this friend or group sees it. */
  preview: PreviewTarget | null;
  setPreview: (p: PreviewTarget | null) => void;
  /** Opens the new-event form pre-filled with a copy of this occurrence. */
  duplicate: (occ: Occurrence) => void;
  helpOpen: boolean;
  setHelpOpen: (v: boolean) => void;
  analyticsOpen: boolean;
  setAnalyticsOpen: (v: boolean) => void;
}

export interface PreviewTarget {
  kind: "friend" | "group";
  id: string;
  name: string;
}

const Ctx = createContext<CalendarState | null>(null);
const VIEW_KEY = "syncspace.view";

export const DAY_COUNT: Record<Exclude<View, "month">, number> = { day: 1, "3day": 3, week: 7 };

/**
 * Visible days. Timed views start at `anchor` itself (they scroll freely, one day at a time);
 * the month view shows the 6-week grid around `anchor`'s month.
 */
export function computeRange(view: View, anchor: Date) {
  let start: Date;
  let count: number;
  if (view === "month") [start, count] = [startOfWeek(startOfMonth(anchor)), 42];
  else [start, count] = [startOfDay(anchor), DAY_COUNT[view]];
  const days = Array.from({ length: count }, (_, i) => addDays(start, i));
  return { start, end: addDays(start, count), days };
}

export function CalendarProvider({ children }: { children: React.ReactNode }) {
  const [view, setViewState] = useState<View>("week");
  const [anchor, setAnchor] = useState(() => startOfWeek(new Date()));
  const [panel, setPanelState] = useState<Panel>({ mode: "tasks" });
  const [panelOpen, setPanelOpen] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [heatGroupId, setHeatGroupId] = useState<string | null>(null);
  const [excludedMembers, setExcluded] = useState<Set<string>>(new Set());
  const [friendOverlays, setFriendOverlays] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const viewRef = useRef<View>("week");
  useEffect(() => {
    const saved = localStorage.getItem(VIEW_KEY) as View | null;
    const initial: View = saved && saved in VIEW_LABELS ? saved : window.innerWidth < 900 ? "3day" : "week";
    viewRef.current = initial;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore last view after hydration
    setViewState(initial);
    const today = new Date();
    setAnchor(initial === "week" ? startOfWeek(today) : startOfDay(today));
  }, []);

  const setView = useCallback((v: View) => {
    // Entering the week view lines up on Monday; other views keep the current first day.
    if (v === "week" && viewRef.current !== "week") setAnchor((a) => startOfWeek(a));
    viewRef.current = v;
    setViewState(v);
    localStorage.setItem(VIEW_KEY, v);
  }, []);

  const setPanel = useCallback((p: Panel) => {
    setPanelState(p);
    setPanelOpen(true);
    setDraft(p.mode === "new" ? p.draft : null);
    if (p.mode === "group") {
      setHeatGroupId(p.gid);
      setFriendOverlays(new Set());
    }
    else if (p.mode !== "new" && p.mode !== "details") setHeatGroupId(null);
  }, []);

  const page = useCallback(
    (dir: 1 | -1) => {
      setAnchor((a) => (view === "month" ? startOfMonth(addMonths(a, dir)) : addDays(a, dir * DAY_COUNT[view])));
    },
    [view],
  );

  const range = useMemo(() => computeRange(view, anchor), [view, anchor]);

  const duplicate = useCallback(
    (occ: Occurrence) => {
      if (occ.owner === "friend") return;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, createdAt, updatedAt, exdates, completed, completedAt, source, sharedWith, rrule, recurrenceEnd, ...copy } = occ.item;
      setPanel({
        mode: "new",
        draft: {
          start: occ.start,
          end: occ.end,
          allDay: occ.item.allDay,
          groupId: occ.owner === "group" ? occ.ownerId : null,
          kind: occ.item.kind,
          from: { ...copy, rrule: occ.occurrenceKey ? null : occ.series.rrule },
        },
      });
    },
    [setPanel],
  );

  const value: CalendarState = {
    view,
    setView,
    anchor,
    setAnchor,
    today: () => setAnchor(view === "week" ? startOfWeek(new Date()) : startOfDay(new Date())),
    page,
    range,
    panel,
    setPanel,
    panelOpen,
    setPanelOpen,
    draft,
    setDraft,
    heatGroupId,
    setHeatGroupId: (gid) => {
      setHeatGroupId(gid);
      setExcluded(new Set());
    },
    excludedMembers,
    toggleMember: (uid) =>
      setExcluded((s) => {
        const n = new Set(s);
        if (n.has(uid)) n.delete(uid);
        else n.add(uid);
        return n;
      }),
    preview,
    setPreview,
    searchOpen,
    setSearchOpen,
    duplicate,
    helpOpen,
    setHelpOpen,
    analyticsOpen,
    setAnalyticsOpen,
    selectFriend: (uid) => {
      setFriendOverlays(uid ? new Set([uid]) : new Set());
      if (uid) {
        // One selection at a time: a friend replaces a group's heatmap.
        setHeatGroupId(null);
        setPanelState((p) => (p.mode === "group" ? { mode: "tasks" } : p));
      }
    },
    friendOverlays,
    toggleFriendOverlay: (uid) =>
      setFriendOverlays((s) => {
        const n = new Set(s);
        if (n.has(uid)) n.delete(uid);
        else n.add(uid);
        return n;
      }),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCalendar(): CalendarState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useCalendar outside CalendarProvider");
  return v;
}
