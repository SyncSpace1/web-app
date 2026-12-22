"use client";
// Friends and groups as buttons: a click on a friend shows their calendar, another shades mine
// where we're both free, a third goes back. The strip and the Friends page draw the same ones.
import { useMemo } from "react";
import { firstName } from "@/lib/names";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { useFriendLevels } from "@/components/calendar/useFriendLevels";
import { useFriendStatus } from "@/components/calendar/useFriendStatus";
import { Avatar, useUsers } from "@/components/ui/ui";

/** How a row or a picture looks while the calendar shows that person. */
export const SHOWING = "bg-accent/20! shadow-[inset_0_0_0_1.5px_var(--accent)]";

/** One friend or group, ready to draw as a row or as just a picture. */
export interface Person {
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

export function usePeople(): { friends: Person[]; groups: Person[] } {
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
        onClick: () => (on ? cal.leaveGroup() : cal.setPanel({ mode: "group", gid: g.id })),
      };
    }),
  };
}

export function Picture({ p, size }: { p: Pick<Person, "name" | "fullName" | "photoURL" | "color" | "free">; size: number }) {
  if (p.color)
    return (
      <span aria-hidden className="flex shrink-0 items-center justify-center rounded-sm text-sm font-bold text-[#111]" style={{ background: p.color, width: size, height: size }}>
        {p.name.charAt(0).toUpperCase()}
      </span>
    );
  return (
    <span className="relative flex shrink-0">
      <Avatar name={p.fullName} photoURL={p.photoURL} size={size} />
      {p.free !== null && <span aria-hidden className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-bg ${p.free ? "bg-[#46c98a]" : "bg-muted"}`} />}
    </span>
  );
}
