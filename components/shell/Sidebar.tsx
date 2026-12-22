"use client";
// Everything you get around with, in one place on the left: what to add, your lists, the month,
// and the people whose time you're lining up with yours. Lists open in the panel on the right;
// a person or a group changes what the calendar itself shows. On a narrow window it folds down
// to icons and faces.
import { useMemo } from "react";
import { myPhotoURL } from "@/lib/firestore/users";
import { firstName } from "@/lib/names";
import { useCalendar, type Panel } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useBooking } from "@/components/providers/BookingProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { useFriendStatus } from "@/components/calendar/useFriendStatus";
import { Logo } from "@/components/brand/Logo";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Avatar, useUsers } from "@/components/ui/ui";
import { MiniMonth } from "./MiniMonth";
import { QuickAdd } from "./QuickAdd";

type ListMode = "tasks" | "habits" | "insights" | "bookings";
const LISTS: { mode: ListMode; icon: IconName; label: string; key: string }[] = [
  { mode: "tasks", icon: "tasks", label: "To-dos", key: "K" },
  { mode: "habits", icon: "heat", label: "Habits", key: "H" },
  { mode: "insights", icon: "chart", label: "Insights", key: "I" },
  { mode: "bookings", icon: "link", label: "Booking page", key: "B" },
];

/** Shown only while the sidebar is at its full width. */
const WIDE = "max-[1100px]:hidden";

export function Sidebar() {
  const cal = useCalendar();
  const { incoming, invites, friends, groups } = useData();
  const { pending } = useBooking();
  const { user, profile } = useMe();
  const uids = useMemo(() => friends.map((f) => f.uid), [friends]);
  const people = useUsers(uids);
  const status = useFriendStatus(uids);
  const mode = cal.panelOpen ? cal.panel.mode : null;
  const toggle = (p: Panel, on: boolean) => (on ? cal.setPanelOpen(false) : cal.setPanel(p));

  return (
    <nav aria-label="Main" className="flex w-[256px] shrink-0 flex-col gap-4 px-3 pb-3 pt-4 max-[1100px]:w-[68px] max-[1100px]:items-center max-[1100px]:px-2">
      <div className="flex items-center gap-2 px-2 max-[1100px]:px-0">
        <Logo size={30} />
        <span className={`text-xl font-bold tracking-tight ${WIDE}`}>SyncSpace</span>
      </div>
      <QuickAdd />

      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overflow-x-hidden px-1 max-[1100px]:items-center [scrollbar-width:none]">
        <ul className="w-full">
          {LISTS.map((t) => {
            // Insights is a full-screen dashboard rather than a panel, but sits in the same list.
            const on = t.mode === "insights" ? cal.analyticsOpen : mode === t.mode;
            return (
              <li key={t.mode}>
                <button
                  {...(t.mode === "tasks" ? { "data-drop-tasks": true } : {})}
                  onClick={() => (t.mode === "insights" ? cal.setAnalyticsOpen(true) : toggle({ mode: t.mode }, on))}
                  title={`${t.label} (${t.key})`}
                  aria-label={t.label}
                  aria-pressed={on}
                  className={`ss-row relative flex w-full items-center gap-3 px-2.5 py-[7px] text-sm font-semibold max-[1100px]:justify-center ${on ? "ss-row-on" : ""}`}
                >
                  <Icon name={t.icon} size={19} className={on ? "" : "text-muted"} />
                  <span className={`flex-1 text-left ${WIDE}`}>{t.label}</span>
                  {t.mode === "bookings" && <Count n={pending} label="waiting" />}
                </button>
              </li>
            );
          })}
        </ul>

        <div className={WIDE}>
          <MiniMonth />
        </div>

        <PeopleSection
          title="Friends"
          keyHint="F"
          icon="friends"
          on={mode === "friends"}
          count={incoming.length}
          countLabel="friend requests"
          onOpen={() => toggle({ mode: "friends" }, mode === "friends")}
          empty={friends.length === 0 ? "Add a friend to see when you're both free." : null}
        >
          {friends.map((f) => {
            const on = !cal.preview && !cal.heatGroupId && cal.friendOverlays.has(f.uid);
            const name = firstName(people[f.uid]?.displayName) || "…";
            const s = status[f.uid];
            return (
              <Person
                key={f.uid}
                on={on}
                title={on ? "Back to just my calendar" : `${name}${s ? `: ${s.text}` : ""}. Show their calendar`}
                onClick={() => cal.pickFriend(on ? null : f.uid)}
                name={name}
                line={s?.text ?? ""}
                quiet={s?.free !== true}
                face={
                  <span className="relative flex">
                    <Avatar name={people[f.uid]?.displayName ?? "?"} photoURL={people[f.uid]?.photoURL} size={34} />
                    {/* A filled dot is free, a hollow one is busy: told apart without the colour too. */}
                    {s && s.free !== null && <span aria-hidden className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-rail ${s.free ? "bg-[#46c98a]" : "bg-muted"}`} />}
                  </span>
                }
              />
            );
          })}
        </PeopleSection>

        <PeopleSection
          title="Groups"
          keyHint="G"
          icon="groups"
          on={mode === "groups"}
          count={invites.length}
          countLabel="group invites"
          onOpen={() => toggle({ mode: "groups" }, mode === "groups")}
          empty={groups.length === 0 ? "Make a group to find a time for everyone." : null}
        >
          {groups.map((g) => {
            const on = cal.heatGroupId === g.id;
            return (
              <Person
                key={g.id}
                on={on}
                title={on ? "Back to just my calendar" : `See when ${g.name} is free`}
                onClick={() => cal.setPanel(on ? { mode: "tasks" } : { mode: "group", gid: g.id })}
                name={g.name}
                line={`${g.memberIds.length} member${g.memberIds.length === 1 ? "" : "s"}`}
                quiet
                face={
                  <span aria-hidden className="flex h-[34px] w-[34px] items-center justify-center rounded-sm text-sm font-bold text-[#111]" style={{ background: g.color }}>
                    {g.name.charAt(0).toUpperCase()}
                  </span>
                }
              />
            );
          })}
        </PeopleSection>
      </div>

      <div className="flex items-center gap-1 max-[1100px]:flex-col">
        <button
          onClick={() => toggle({ mode: "settings" }, mode === "settings")}
          aria-pressed={mode === "settings"}
          aria-label="Settings"
          title="Profile and settings (,)"
          className={`ss-row flex min-w-0 flex-1 items-center gap-2.5 p-1.5 text-left ${mode === "settings" ? "ss-row-on" : ""}`}
        >
          <Avatar name={profile.displayName} photoURL={myPhotoURL(profile, user)} uid={user.uid} size={34} />
          <span className={`min-w-0 flex-1 ${WIDE}`}>
            <span className="block truncate text-sm font-semibold">{profile.displayName}</span>
            <span className="block text-xs text-muted">Settings</span>
          </span>
        </button>
        <button onClick={() => cal.setHelpOpen(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" className="ss-row flex h-9 w-9 shrink-0 items-center justify-center text-muted hover:text-text">
          <Icon name="keyboard" size={18} />
        </button>
      </div>
    </nav>
  );
}

function Count({ n, label }: { n: number; label: string }) {
  if (n <= 0) return null;
  return (
    <span aria-label={`${n} ${label}`} className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-2xs font-bold text-on-accent max-[1100px]:absolute max-[1100px]:right-0.5 max-[1100px]:top-0.5 max-[1100px]:h-4 max-[1100px]:min-w-4 max-[1100px]:px-1">
      {n}
    </span>
  );
}

function PeopleSection({ title, keyHint, icon, on, count, countLabel, onOpen, empty, children }: { title: string; keyHint: string; icon: IconName; on: boolean; count: number; countLabel: string; onOpen: () => void; empty: string | null; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="w-full">
      {/* The heading opens the list where people are added and managed. */}
      <button
        onClick={onOpen}
        aria-pressed={on}
        aria-label={title}
        title={`Manage ${title.toLowerCase()} (${keyHint})`}
        className={`ss-row group relative flex w-full items-center gap-2 px-2.5 py-1.5 text-sm font-bold max-[1100px]:justify-center max-[1100px]:py-2 ${on ? "ss-row-on" : ""}`}
      >
        <Icon name={icon} size={19} className="hidden text-muted max-[1100px]:block" />
        <span className={`flex-1 text-left ${WIDE}`}>{title}</span>
        <Count n={count} label={countLabel} />
        <Icon name="plus" size={16} className={`text-muted group-hover:text-text ${WIDE}`} />
      </button>
      {empty && <p className={`px-2.5 pt-0.5 text-xs text-muted ${WIDE}`}>{empty}</p>}
      <ul className="mt-0.5">{children}</ul>
    </section>
  );
}

function Person({ on, title, onClick, name, line, quiet, face }: { on: boolean; title: string; onClick: () => void; name: string; line: string; quiet: boolean; face: React.ReactNode }) {
  return (
    <li>
      <button aria-pressed={on} title={title} aria-label={name} onClick={onClick} className={`ss-row flex w-full items-center gap-2.5 px-2 py-1 text-left max-[1100px]:justify-center max-[1100px]:px-1 ${on ? "bg-accent/25! shadow-[inset_0_0_0_1.5px_var(--accent)]" : ""}`}>
        {face}
        <span className={`min-w-0 flex-1 ${WIDE}`}>
          <span className="block truncate text-sm font-semibold leading-tight">{name}</span>
          <span className={`block truncate text-xs ${quiet ? "text-muted" : ""}`}>{line || "\u00a0"}</span>
        </span>
      </button>
    </li>
  );
}
