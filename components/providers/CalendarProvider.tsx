"use client";
// UI state: current view/date, what the context panel shows, the highlighted range, group heatmap.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { addDays, addMonths, startOfDay, startOfMonth, startOfWeek } from "@/lib/dates";
import { updateProfile } from "@/lib/firestore/users";
import { useMe } from "./AuthProvider";
import { errorMessage, useToast } from "./ToastProvider";
import type { Occurrence } from "@/lib/types";

/** "days" shows a number of days the user picks, starting on any day. */
export type View = "days" | "month";
export const VIEWS: View[] = ["days", "month"];
export const viewLabel = (v: View, dayCount: number) => (v === "month" ? "Month" : dayCount === 1 ? "1 day" : `${dayCount} days`);
export const DAYS_MIN = 1;
export const DAYS_MAX = 14;
const DAYS_DEFAULT = 7;

export interface Draft {
  start: Date;
  end: Date;
  allDay: boolean;
  groupId?: string | null;
  kind?: "event" | "task";
  /** A new to-do that isn't on the calendar yet: the times are only a suggestion. */
  unscheduled?: boolean;
  /** Drawn while only the assistant's tasks show: the form starts assigned to it. */
  forAgent?: boolean;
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
  /** Shows the days view starting on `d`. */
  openDay: (d: Date) => void;
  /** Days shown by the "days" view (saved on the profile; on small screens, on the device). */
  dayCount: number;
  setDayCount: (n: number) => void;
  anchor: Date;
  setAnchor: (d: Date) => void;
  today: () => void;
  page: (dir: 1 | -1) => void;
  range: { start: Date; end: Date; days: Date[] };
  panel: Panel;
  setPanel: (p: Panel) => void;
  /** The open item as it is now, after it changed elsewhere. */
  refreshOpen: (occ: Occurrence) => void;
  /** Back to the page this one was opened from, or puts the panel away. */
  closePanel: () => void;
  /** Closing goes back to a page rather than putting the panel away. */
  canGoBack: boolean;
  /** Back to just my calendar, whatever the panel shows. */
  leaveGroup: () => void;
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
  /** With one friend shown: their calendar alone, or with mine and a heatmap of when they're free. */
  friendView: FriendView;
  /**
   * A click on a friend: their calendar, then mine shaded where they're free, then back to mine.
   * Someone who shares only busy times has no calendar to show, so theirs skips the first.
   */
  cycleFriend: (uid: string, busyOnly: boolean) => void;
  /** Straight to this friend's calendar, or with null back to just mine. */
  showFriend: (uid: string | null) => void;
  /** Whose items the calendar draws while the assistant calendar is on. Starts on just mine. */
  agentView: AgentView;
  /** Only the assistant's tasks show, so what I draw on the calendar is for it. */
  drawForAgent: boolean;
  setAgentView: (v: AgentView) => void;
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
  /** "Preview as…" (SPEC §3.1): show my calendar as this friend or group sees it. */
  preview: PreviewTarget | null;
  setPreview: (p: PreviewTarget | null) => void;
  /** Opens the new-event form pre-filled with a copy of this occurrence. */
  helpOpen: boolean;
  setHelpOpen: (v: boolean) => void;
  analyticsOpen: boolean;
  setAnalyticsOpen: (v: boolean) => void;
}

export type FriendView = "only" | "both";

export type AgentView = "mine" | "assistant" | "both";

export interface PreviewTarget {
  kind: "friend" | "group";
  id: string;
  name: string;
}

const TASKS: Panel = { mode: "tasks" };

/** What the side panel shows, whether it's out, and the pages closing it goes back through. */
interface Nav {
  panel: Panel;
  open: boolean;
  under: Panel[];
}

/** An event or a form: it comes and goes over whatever page was open. */
const passing = (p: Panel) => p.mode === "new" || p.mode === "details";

/** What stays under `p` when it opens: nothing if the panel was away, so closing puts it away again. */
function pagesUnder({ panel, open, under }: Nav, p: Panel): Panel[] {
  if (!open) return [];
  const pages = passing(panel) ? under : [...under, panel];
  // One group replaces another.
  return p.mode === "group" ? pages.filter((u) => u.mode !== "group") : pages;
}

function back({ panel, under }: Nav): Nav {
  if (under.length > 0) return { panel: under[under.length - 1], open: true, under: under.slice(0, -1) };
  // Put away on a page that can be brought out again.
  return { panel: passing(panel) ? TASKS : panel.mode === "group" ? { mode: "groups" } : panel, open: false, under: [] };
}

const Ctx = createContext<CalendarState | null>(null);
const VIEW_KEY = "syncspace.view";
/** Small screens keep their own number of days, so a phone doesn't squeeze in a desktop's week. */
const SMALL_DAYS_KEY = "syncspace.smallDays";

const clampDays = (n: number) => Math.min(DAYS_MAX, Math.max(DAYS_MIN, Math.round(n)));

/**
 * Visible days. Timed views start at `anchor` itself (they scroll freely, one day at a time);
 * the month view shows the 6-week grid around `anchor`'s month.
 */
export function computeRange(view: View, anchor: Date, columns: number) {
  let start: Date;
  let count: number;
  if (view === "month") [start, count] = [startOfWeek(startOfMonth(anchor)), 42];
  else [start, count] = [startOfDay(anchor), columns];
  const days = Array.from({ length: count }, (_, i) => addDays(start, i));
  return { start, end: addDays(start, count), days };
}

export function CalendarProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useMe();
  const toast = useToast();
  /** Null on a normal screen, which uses the number saved on the profile. */
  const [smallDays, setSmallDays] = useState<number | null>(null);
  const dayCount = clampDays(smallDays ?? profile.calendarDays ?? DAYS_DEFAULT);
  const [view, setViewState] = useState<View>("days");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [{ panel, open: panelOpen, under }, setNav] = useState<Nav>({ panel: TASKS, open: true, under: [] });
  const setPanelOpen = useCallback((open: boolean) => setNav((n) => ({ ...n, open, under: open ? n.under : [] })), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [heatGroupId, setHeatGroupId] = useState<string | null>(null);
  const [excludedMembers, setExcluded] = useState<Set<string>>(new Set());
  const [friendOverlays, setFriendOverlays] = useState<Set<string>>(new Set());
  const [friendView, setFriendView] = useState<FriendView>("only");
  const [agentView, setAgentView] = useState<AgentView>("mine");
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    // Day, 3-day and week views became the "N days" view.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore last view after hydration
    if (localStorage.getItem(VIEW_KEY) === "month") setViewState("month");
    if (window.innerWidth < 900) setSmallDays(Number(localStorage.getItem(SMALL_DAYS_KEY)) || 1);
    // There the panel lies over the calendar, so it waits until it's asked for.
    if (window.innerWidth < 768) setPanelOpen(false);
  }, [setPanelOpen]);

  const setView = useCallback((v: View) => {
    setViewState(v);
    localStorage.setItem(VIEW_KEY, v);
  }, []);
  const openDay = useCallback(
    (d: Date) => {
      setAnchor(startOfDay(d));
      setView("days");
    },
    [setView],
  );
  /** Picking the days view (not a day in it) starts on today. */
  const pickView = useCallback(
    (v: View) => {
      if (v === "days" && view !== "days") setAnchor(startOfDay(new Date()));
      setView(v);
    },
    [view, setView],
  );

  const setPanel = useCallback((p: Panel) => {
    setNav((n) => ({ panel: p, open: true, under: passing(p) || p.mode === "group" ? pagesUnder(n, p) : [] }));
    setDraft(p.mode === "new" && !p.draft.unscheduled ? p.draft : null);
    if (p.mode === "group") {
      setHeatGroupId(p.gid);
      setFriendOverlays(new Set());
    } else if (!passing(p)) setHeatGroupId(null);
  }, []);
  const refreshOpen = useCallback((occ: Occurrence) => setNav((n) => (n.panel.mode === "details" && n.panel.occ.key === occ.key ? { ...n, panel: { ...n.panel, occ } } : n)), []);

  const closePanel = useCallback(() => {
    if (panel.mode === "group") setHeatGroupId(null);
    setDraft(null);
    setNav(back);
  }, [panel.mode]);

  const leaveGroup = useCallback(() => {
    setHeatGroupId(null);
    setNav((n) => {
      const next = { ...n, under: n.under.filter((p) => p.mode !== "group") };
      return n.panel.mode === "group" ? back(next) : next;
    });
  }, []);

  const setDayCount = useCallback(
    (n: number) => {
      if (smallDays !== null) {
        setSmallDays(clampDays(n));
        localStorage.setItem(SMALL_DAYS_KEY, String(clampDays(n)));
        return;
      }
      updateProfile(user.uid, { calendarDays: clampDays(n) }).catch((e) => toast("Couldn't save that", { body: errorMessage(e), tone: "error" }));
    },
    [user.uid, toast, smallDays],
  );

  const page = useCallback(
    (dir: 1 | -1) => {
      setAnchor((a) => (view === "month" ? startOfMonth(addMonths(a, dir)) : addDays(a, dir * dayCount)));
    },
    [view, dayCount],
  );

  const range = useMemo(() => computeRange(view, anchor, dayCount), [view, anchor, dayCount]);

  const selectFriend = (uid: string | null) => {
    setFriendOverlays(uid ? new Set([uid]) : new Set());
    setFriendView("only");
    if (uid) {
      // One selection at a time: a friend replaces a group's heatmap.
      leaveGroup();
    }
  };

  const value: CalendarState = {
    view,
    setView: pickView,
    openDay,
    dayCount,
    setDayCount,
    anchor,
    setAnchor,
    today: () => setAnchor(startOfDay(new Date())),
    page,
    range,
    panel,
    setPanel,
    refreshOpen,
    closePanel,
    canGoBack: under.length > 0,
    leaveGroup,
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
    helpOpen,
    setHelpOpen,
    analyticsOpen,
    setAnalyticsOpen,
    friendView,
    cycleFriend: (uid, busyOnly) => {
      const on = friendOverlays.size === 1 && friendOverlays.has(uid);
      // An open event of theirs is about to leave the calendar.
      if (panel.mode === "details" && panel.occ.owner === "friend") closePanel();
      if (on && friendView === "only" && !busyOnly) setFriendView("both");
      else selectFriend(on ? null : uid);
    },
    showFriend: (uid) => {
      if (panel.mode === "details" && panel.occ.owner === "friend") closePanel();
      selectFriend(uid);
    },
    agentView,
    drawForAgent: profile.agentCalendar?.enabled === true && agentView === "assistant" && !heatGroupId && !(friendOverlays.size && friendView === "only"),
    setAgentView: (v) => {
      // A friend's calendar on its own would hide the change.
      if (friendOverlays.size && friendView === "only") selectFriend(null);
      setAgentView(v);
    },
    friendOverlays,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCalendar(): CalendarState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useCalendar outside CalendarProvider");
  return v;
}
