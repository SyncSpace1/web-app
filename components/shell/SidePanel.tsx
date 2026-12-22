"use client";
// The one panel, on the left: tabs along the top, and under them whatever you opened. Home has
// the month and the people whose time you're lining up with yours; lists, an event, the form and
// settings all take the same place. Folded, it is a strip of icons and faces.
import { useMemo } from "react";
import { myPhotoURL } from "@/lib/firestore/users";
import { firstName } from "@/lib/names";
import { useCalendar, type Panel } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useBooking } from "@/components/providers/BookingProvider";
import { useDrag } from "@/components/providers/DragProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { useFriendLevels } from "@/components/calendar/useFriendLevels";
import { useFriendStatus } from "@/components/calendar/useFriendStatus";
import { Logo } from "@/components/brand/Logo";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Avatar, IconButton, useUsers } from "@/components/ui/ui";
import { TaskPanel } from "@/components/panel/TaskPanel";
import { EventEditor } from "@/components/panel/EventEditor";
import { EventDetails } from "@/components/panel/EventDetails";
import { AgentDetails } from "@/components/panel/AgentDetails";
import { FriendsPanel } from "@/components/panel/FriendsPanel";
import { GroupsPanel } from "@/components/panel/GroupsPanel";
import { GroupPanel } from "@/components/panel/GroupPanel";
import { BookingsPanel } from "@/components/panel/BookingsPanel";
import { SettingsPanel } from "@/components/panel/SettingsPanel";
import { HabitsPanel } from "@/components/panel/HabitsPanel";
import { MiniMonth } from "./MiniMonth";
import { QuickAdd } from "./QuickAdd";
import { PANEL_MAX, PANEL_MIN, usePanelWidth } from "./usePanelWidth";

type Tab = "home" | "tasks" | "habits" | "bookings" | "insights";
const TABS: { tab: Tab; icon: IconName; label: string; name?: string; hint?: string }[] = [
  { tab: "home", icon: "home", label: "Home" },
  { tab: "tasks", icon: "tasks", label: "To-dos", hint: "K" },
  { tab: "habits", icon: "heat", label: "Habits", hint: "H" },
  { tab: "bookings", icon: "link", label: "Booking", name: "Booking page", hint: "B" },
  { tab: "insights", icon: "chart", label: "Insights", hint: "I" },
];

/** The tab a page belongs to; an event or a form belongs to none. */
function tabOf(p: Panel): Tab | null {
  if (p.mode === "tasks" || p.mode === "habits" || p.mode === "bookings") return p.mode;
  return p.mode === "new" || p.mode === "details" || p.mode === "settings" ? null : "home";
}

/** One friend or group, ready to draw as a row or as just a face. */
interface Person {
  key: string;
  name: string;
  line: string;
  /** What a click does next. */
  title: string;
  /** What the calendar shows of them now. */
  on: "only" | "both" | "group" | null;
  free: boolean | null;
  photoURL?: string;
  fullName: string;
  /** Groups are square, in their colour. */
  color?: string;
  onClick: () => void;
}

function usePeople(): { friends: Person[]; groups: Person[] } {
  const cal = useCalendar();
  const { friends, groups } = useData();
  const { user } = useMe();
  const uids = useMemo(() => friends.map((f) => f.uid), [friends]);
  const users = useUsers(uids);
  const status = useFriendStatus(uids);
  const levels = useFriendLevels(uids.join(","), user.uid);
  return {
    friends: friends.map((f) => {
      const busyOnly = levels[f.uid] === "busy";
      const s = status[f.uid];
      const denied = !!s && s.free === null;
      const picked = !cal.preview && !cal.heatGroupId && cal.friendOverlays.has(f.uid);
      const on = !picked ? null : busyOnly ? "both" : cal.friendView;
      const name = firstName(users[f.uid]?.displayName) || "…";
      return {
        key: f.uid,
        name,
        fullName: users[f.uid]?.displayName ?? "?",
        photoURL: users[f.uid]?.photoURL,
        on,
        free: s?.free ?? null,
        line: denied || !on ? (s?.text ?? "") : on === "only" ? "Showing their calendar" : "Showing when you're both free",
        title: on === "both" || (on && denied) ? "Back to just my calendar" : on === "only" || busyOnly ? "Show when we're both free" : `Show ${name}'s calendar`,
        onClick: () => cal.cycleFriend(f.uid, busyOnly || denied),
      };
    }),
    groups: groups.map((g) => {
      const on = cal.heatGroupId === g.id;
      return {
        key: g.id,
        name: g.name,
        fullName: g.name,
        color: g.color,
        on: on ? "group" : null,
        free: null,
        line: on ? "Showing when everyone's free" : `${g.memberIds.length} member${g.memberIds.length === 1 ? "" : "s"}`,
        title: on ? "Back to just my calendar" : `Show when ${g.name} is free`,
        onClick: () => cal.setPanel(on ? { mode: "home" } : { mode: "group", gid: g.id }),
      };
    }),
  };
}

export function SidePanel() {
  const cal = useCalendar();
  const { incoming, invites } = useData();
  const { pending } = useBooking();
  const { user, profile } = useMe();
  const people = usePeople();
  const { width, dragging, handle } = usePanelWidth();
  const { panel, panelOpen: open } = cal;
  const home = open && panel.mode === "home";
  const current = open ? tabOf(panel) : null;
  const waiting: Partial<Record<Tab, number>> = { home: incoming.length + invites.length, bookings: pending };

  const go = (t: Tab) => (t === "insights" ? cal.setAnalyticsOpen(true) : cal.setPanel({ mode: t }));
  const settingsOn = open && panel.mode === "settings";

  const tabs = (
    <nav aria-label="Main" className={open ? "grid grid-cols-5 gap-0.5 px-3" : "flex flex-col gap-0.5"}>
      {TABS.map((t) => {
        const on = t.tab === "insights" ? cal.analyticsOpen : current === t.tab;
        return (
          <button
            key={t.tab}
            {...(t.tab === "tasks" ? { "data-drop-tasks": true } : {})}
            onClick={() => go(t.tab)}
            title={`${t.name ?? t.label}${t.hint ? ` (${t.hint})` : ""}`}
            aria-label={t.name ?? t.label}
            aria-pressed={on}
            className={`ss-row relative flex flex-col items-center justify-center gap-1 text-2xs font-semibold ${open ? "py-1.5" : "h-10 w-10"} ${on ? "ss-row-on" : "text-muted hover:text-text"}`}
          >
            <Icon name={t.icon} size={19} />
            {open && t.label}
            <Count n={waiting[t.tab] ?? 0} />
          </button>
        );
      })}
    </nav>
  );

  const me = (
    <button
      onClick={() => cal.setPanel({ mode: settingsOn ? "home" : "settings" })}
      aria-pressed={settingsOn}
      aria-label="Settings"
      title="Profile and settings (,)"
      className={`ss-row flex min-w-0 items-center gap-2.5 p-1.5 text-left ${home ? "flex-1" : "shrink-0"} ${settingsOn ? "ss-row-on" : ""}`}
    >
      <Avatar name={profile.displayName} photoURL={myPhotoURL(profile, user)} uid={user.uid} size={30} />
      {home && (
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold leading-tight">{profile.displayName}</span>
          <span className="block text-xs text-muted">Settings</span>
        </span>
      )}
    </button>
  );
  const faces = [...people.friends, ...people.groups];

  if (!open)
    return (
      <aside aria-label="Side panel" className="flex w-[60px] shrink-0 flex-col items-center gap-3 pb-3 pt-3.5">
        <Logo size={28} />
        <QuickAdd slim />
        {tabs}
        <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-1 [scrollbar-width:none]">
          {faces.map((p) => (
            <Face key={p.key} p={p} />
          ))}
        </div>
        {me}
      </aside>
    );

  return (
    <>
      {/* On a small screen the panel lies over the calendar, which keeps its place. */}
      <div aria-hidden className="w-[60px] shrink-0 md:hidden" />
      <aside
        aria-label="Side panel"
        style={{ ["--panel-w" as string]: `${width}px` }}
        className="relative flex w-[var(--panel-w)] shrink-0 flex-col bg-rail max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[340px] max-md:max-w-[92vw] max-md:shadow-pop"
      >
        <div className="flex items-center gap-2 px-4 pb-3 pt-3.5">
          <Logo size={28} />
          <span className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight">SyncSpace</span>
          <QuickAdd />
          <IconButton label="Hide side panel" className="md:hidden" onClick={() => cal.setPanelOpen(false)}>
            <Icon name="close" size={16} />
          </IconButton>
        </div>
        {tabs}
        <div className="relative mt-1 flex min-h-0 flex-1 flex-col">
          {home ? <Home friends={people.friends} groups={people.groups} /> : <Body />}
          <DropToUnschedule />
        </div>
        <div className="mx-3 flex items-center gap-1 border-t border-[var(--rule)] py-2">
          {me}
          {home ? (
            <IconButton label="Keyboard shortcuts" title="Keyboard shortcuts (?)" className="text-muted hover:text-text" onClick={() => cal.setHelpOpen(true)}>
              <Icon name="keyboard" />
            </IconButton>
          ) : (
            // The people stay one click away whatever is open above.
            <div role="group" aria-label="Friends and groups" className="ml-1 flex min-w-0 flex-1 gap-1 overflow-x-auto border-l border-[var(--rule)] pl-2 [scrollbar-width:none]">
              {faces.map((p) => (
                <Face key={p.key} p={p} />
              ))}
            </div>
          )}
        </div>
        {/* Drag to resize, double-click for the original width. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize side panel"
          aria-valuemin={PANEL_MIN}
          aria-valuemax={PANEL_MAX}
          aria-valuenow={width}
          tabIndex={0}
          title="Drag to resize, double-click to reset"
          {...handle}
          className="group absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize touch-none outline-none max-md:hidden"
        >
          <span className={`absolute inset-y-6 left-[3px] w-0.5 transition-colors group-hover:bg-accent group-focus-visible:bg-accent ${dragging ? "bg-accent" : ""}`} />
        </div>
      </aside>
    </>
  );
}

/** What the open page shows. */
function Body() {
  const { panel, closePanel } = useCalendar();
  switch (panel.mode) {
    case "tasks":
      return <TaskPanel />;
    case "new":
      return <EventEditor key={`${panel.draft.start.getTime()}-${panel.draft.allDay}-${panel.draft.kind ?? "event"}-${!!panel.draft.forAgent}`} occ={null} draft={panel.draft} onDone={closePanel} />;
    case "details":
      return panel.occ.owner === "agent" ? (
        <AgentDetails key={panel.occ.key} occ={panel.occ} />
      ) : (
        <EventDetails key={`${panel.occ.key}-${panel.editing}`} occ={panel.occ} editing={panel.editing} />
      );
    case "habits":
      return <HabitsPanel />;
    case "friends":
      return <FriendsPanel />;
    case "groups":
      return <GroupsPanel />;
    case "group":
      return <GroupPanel key={panel.gid} gid={panel.gid} />;
    case "bookings":
      return <BookingsPanel />;
    case "settings":
      return <SettingsPanel />;
    case "home":
      return null;
  }
}

function Home({ friends, groups }: { friends: Person[]; groups: Person[] }) {
  const { setPanel } = useCalendar();
  const { incoming, invites } = useData();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3">
      <MiniMonth />
      <PeopleSection
        title="Friends"
        keyHint="F"
        count={incoming.length}
        countLabel="friend requests"
        onOpen={() => setPanel({ mode: "friends" })}
        empty="Add a friend to see when you're both free."
        people={friends}
      />
      <PeopleSection
        title="Groups"
        keyHint="G"
        count={invites.length}
        countLabel="group invites"
        onOpen={() => setPanel({ mode: "groups" })}
        empty="Make a group to find a time for everyone."
        people={groups}
      />
    </div>
  );
}

/** While one of my events is dragged, the whole panel takes it back as a to-do. */
function DropToUnschedule() {
  const { panel } = useCalendar();
  const { drag } = useDrag();
  const mine = drag && drag.payload.type !== "task" && drag.payload.occ.owner === "me" && !drag.payload.occ.series.rrule;
  if (!mine || panel.mode === "tasks") return null;
  const over = drag?.hover?.type === "tasks";
  return (
    <div data-drop-tasks className={`absolute inset-0 z-20 flex items-center justify-center bg-rail/90 p-6 text-center text-sm font-semibold transition ${over ? "text-accent" : "text-muted"}`}>
      <div className={`w-full rounded-md border-2 border-dashed px-4 py-10 ${over ? "border-accent bg-accent/15" : "border-line"}`}>Drop here to move it back to your task list</div>
    </div>
  );
}

function Count({ n, label = "waiting", inline = false }: { n: number; label?: string; inline?: boolean }) {
  if (n <= 0) return null;
  return (
    <span
      aria-label={`${n} ${label}`}
      className={`flex items-center justify-center rounded-full bg-accent font-bold text-on-accent ${inline ? "h-5 min-w-5 px-1.5 text-2xs" : "absolute right-1 top-0.5 h-4 min-w-4 px-1 text-[10px] leading-none"}`}
    >
      {n}
    </span>
  );
}

function PeopleSection({ title, keyHint, count, countLabel, onOpen, empty, people }: { title: string; keyHint: string; count: number; countLabel: string; onOpen: () => void; empty: string; people: Person[] }) {
  return (
    <section aria-label={title}>
      {/* The heading opens the page where people are added and managed. */}
      <button onClick={onOpen} aria-label={title} title={`Add and manage ${title.toLowerCase()} (${keyHint})`} className="ss-row group flex w-full items-center gap-2 px-2 py-1.5 text-sm font-bold">
        <span className="flex-1 text-left">{title}</span>
        <Count n={count} label={countLabel} inline />
        <Icon name="plus" size={16} className="text-muted group-hover:text-text" />
      </button>
      {people.length === 0 && <p className="px-2 pt-0.5 text-xs text-muted">{empty}</p>}
      <ul>
        {people.map((p) => (
          <li key={p.key}>
            <button
              aria-pressed={!!p.on}
              title={p.title}
              aria-label={p.name}
              onClick={p.onClick}
              className={`ss-row flex w-full items-center gap-2.5 px-2 py-1.5 text-left ${p.on ? "bg-accent/20! shadow-[inset_0_0_0_1.5px_var(--accent)]" : ""}`}
            >
              <Picture p={p} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold leading-tight">{p.name}</span>
                <span className={`block truncate text-xs ${p.on || p.free ? "" : "text-muted"}`}>{p.line || "\u00a0"}</span>
              </span>
              {p.on && <Icon name={p.on === "only" ? "eye" : "heat"} size={16} className="shrink-0" />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The same button as a row on Home, down to the face. */
function Face({ p }: { p: Person }) {
  return (
    <button
      aria-pressed={!!p.on}
      aria-label={p.name}
      title={`${p.name}${p.line ? `: ${p.line}` : ""}. ${p.title}`}
      onClick={p.onClick}
      className={`ss-row relative shrink-0 p-1 ${p.on ? "bg-accent/20! shadow-[inset_0_0_0_1.5px_var(--accent)]" : ""}`}
    >
      <Picture p={p} size={30} />
      {p.on && (
        <span aria-hidden className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-tile bg-accent text-on-accent">
          <Icon name={p.on === "only" ? "eye" : "heat"} size={11} />
        </span>
      )}
    </button>
  );
}

function Picture({ p, size }: { p: Person; size: number }) {
  if (p.color)
    return (
      <span aria-hidden className="flex shrink-0 items-center justify-center rounded-sm text-sm font-bold text-[#111]" style={{ background: p.color, width: size, height: size }}>
        {p.name.charAt(0).toUpperCase()}
      </span>
    );
  return (
    <span className="relative flex shrink-0">
      <Avatar name={p.fullName} photoURL={p.photoURL} size={size} />
      {p.free !== null && <span aria-hidden className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-rail ${p.free ? "bg-[#46c98a]" : "bg-muted"}`} />}
    </span>
  );
}
