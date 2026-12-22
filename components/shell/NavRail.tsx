"use client";
// The strip of icons on the right edge. Each one opens its page in the panel right beside it, and
// closes it again; the open one takes the panel's colour and joins it. Friends and groups sit
// under the icons, one click away whatever is open.
import { myPhotoURL } from "@/lib/firestore/users";
import { useCalendar, type Panel } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useBooking } from "@/components/providers/BookingProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { Logo } from "@/components/brand/Logo";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Avatar, IconButton } from "@/components/ui/ui";
import { Picture, SHOWING, usePeople, type Person } from "@/components/panel/people";
import { QuickAdd } from "./QuickAdd";

type Tab = "tasks" | "habits" | "insights" | "friends" | "groups" | "bookings" | "settings";
const TABS: { tab: Tab; icon: IconName; label: string; hint: string }[] = [
  { tab: "tasks", icon: "tasks", label: "To-dos", hint: "K" },
  { tab: "habits", icon: "heat", label: "Habits", hint: "H" },
  { tab: "insights", icon: "chart", label: "Insights", hint: "I" },
  { tab: "bookings", icon: "link", label: "Booking page", hint: "B" },
  { tab: "friends", icon: "friends", label: "Friends", hint: "F" },
  { tab: "groups", icon: "groups", label: "Groups", hint: "G" },
];

/** The icon a page belongs to; an event or a form belongs to none. */
function tabOf(p: Panel): Tab | null {
  if (p.mode === "group") return "groups";
  return p.mode === "new" || p.mode === "details" ? null : p.mode;
}

export function NavRail() {
  const cal = useCalendar();
  const { incoming, invites } = useData();
  const { pending } = useBooking();
  const { user, profile } = useMe();
  const people = usePeople();
  const current = cal.panelOpen ? tabOf(cal.panel) : null;
  const waiting: Partial<Record<Tab, number>> = { friends: incoming.length, groups: invites.length, bookings: pending };

  const go = (t: Tab) => {
    // Insights is a dashboard over everything rather than a page in the panel.
    if (t === "insights") cal.setAnalyticsOpen(true);
    else if (t === current) cal.setPanelOpen(false);
    else cal.setPanel({ mode: t });
  };
  /** Reaches over to the panel's edge while its page is open. */
  const joined = (on: boolean) => `ss-row relative flex h-10 w-full items-center justify-center ${on ? "rounded-l-none! bg-bg! text-text" : "text-muted hover:text-text"}`;

  return (
    <div className="flex w-[56px] shrink-0 flex-col items-center gap-3 py-3 pr-2">
      <Logo size={28} />
      <QuickAdd />
      <nav aria-label="Main" className="flex w-full flex-col gap-0.5">
        {TABS.map((t) => {
          const on = t.tab === "insights" ? cal.analyticsOpen : current === t.tab;
          const n = waiting[t.tab] ?? 0;
          return (
            <button
              key={t.tab}
              {...(t.tab === "tasks" ? { "data-drop-tasks": true } : {})}
              onClick={() => go(t.tab)}
              title={`${on ? `Close ${t.label.toLowerCase()}` : t.label} (${t.hint})`}
              aria-label={t.label}
              aria-pressed={on}
              className={joined(on && t.tab !== "insights")}
            >
              <Icon name={t.icon} size={20} />
              {n > 0 && (
                <span aria-label={`${n} waiting`} className="absolute right-1 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-on-accent">
                  {n}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div role="group" aria-label="Friends and groups" className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto border-t border-[var(--rule)] pt-2.5 [scrollbar-width:none]">
        {[...people.friends, ...people.groups].map((p) => (
          <Face key={p.key} p={p} />
        ))}
      </div>
      <div className="flex w-full flex-col items-center gap-1">
        <IconButton label="Keyboard shortcuts" title="Keyboard shortcuts (?)" className="text-muted hover:text-text" onClick={() => cal.setHelpOpen(true)}>
          <Icon name="keyboard" />
        </IconButton>
        <button onClick={() => go("settings")} aria-pressed={current === "settings"} aria-label="Settings" title="Profile and settings (,)" className={joined(current === "settings")}>
          <Avatar name={profile.displayName} photoURL={myPhotoURL(profile, user)} uid={user.uid} size={30} />
        </button>
      </div>
    </div>
  );
}

/** A friend or group, down to their picture. */
function Face({ p }: { p: Person }) {
  return (
    <button
      aria-pressed={!!p.on}
      aria-label={p.name}
      title={`${p.name}${p.line ? `: ${p.line}` : ""}. ${p.title}`}
      onClick={p.onClick}
      className={`ss-row relative shrink-0 p-1 ${p.on ? SHOWING : ""}`}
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
