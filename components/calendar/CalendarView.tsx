"use client";
import { useEffect, useMemo, useState } from "react";
import { DayStepper } from "./DayStepper";
import { firstName } from "@/lib/names";
import { useCalendar, viewLabel, VIEWS, type View } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { addDays, fmtDate } from "@/lib/dates";
import { useOccurrences } from "./useOccurrences";
import { TimeGrid, type HeatProps } from "./TimeGrid";
import { MonthGrid } from "./MonthGrid";
import { useMemberBusy } from "./useHeatmap";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useMe } from "@/components/providers/AuthProvider";
import { levelForViewer, subscribeLevelsFrom } from "@/lib/firestore/sharing";
import { previewOccurrences } from "./preview";
import { SearchDialog } from "./SearchDialog";
import type { Visibility } from "@/lib/types";

const PREVIEW_TEXT: Record<Visibility, string> = {
  none: "they see nothing.",
  busy: "they see busy blocks only. Free events are hidden.",
  titles: "they see times, titles and colours.",
  full: "they see times, titles, colours, descriptions and locations.",
};
import { IconButton, Segmented, useUsers } from "@/components/ui/ui";
import type { Occurrence } from "@/lib/types";

const KEYS: Record<View, string> = { days: "D", month: "M" };

/** The dates on screen, and their year on its own so it can sit back. */
function title(view: View, anchor: Date, days: Date[]): { heading: string; year?: string } {
  const year = String(days[days.length - 1].getFullYear());
  if (view === "month") return { heading: fmtDate(anchor, { month: "long" }), year: String(anchor.getFullYear()) };
  if (days.length === 1) return { heading: fmtDate(anchor, { weekday: "long", month: "long", day: "numeric" }) };
  const a = days[0];
  const b = days[days.length - 1];
  if (a.getMonth() === b.getMonth()) return { heading: `${fmtDate(a, { month: "short", day: "numeric" })} – ${b.getDate()}`, year };
  return { heading: `${fmtDate(a, { month: "short", day: "numeric" })} – ${fmtDate(b, { month: "short", day: "numeric" })}`, year };
}

/** What each friend shares with me, known before their name is tapped. `uids` is comma-separated. */
function useFriendLevels(uids: string, me: string): Record<string, Visibility> {
  const [levels, setLevels] = useState<Record<string, Visibility>>({});
  useEffect(() => subscribeLevelsFrom(uids ? uids.split(",") : [], me, (uid, level) => setLevels((s) => ({ ...s, [uid]: level }))), [uids, me]);
  return levels;
}

/** What the calendar is showing besides my own week, with the way back. */
function Strip({ icon, children, controls, onClose, closeLabel }: { icon: IconName | null; children: React.ReactNode; controls?: React.ReactNode; onClose: () => void; closeLabel: string }) {
  return (
    <div className="ss-fade-in mx-3 mb-2 flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-accent/20 py-1 pl-4 pr-1.5 text-sm">
      {icon ? <Icon name={icon} size={16} className="shrink-0" /> : <span className="ss-spinner !h-3.5 !w-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 truncate font-semibold">{children}</span>
      {controls}
      <IconButton label={closeLabel} className="rounded-full!" onClick={onClose}>
        <Icon name="close" size={16} />
      </IconButton>
    </div>
  );
}

export function CalendarView() {
  const cal = useCalendar();
  const { groupMap, friends, groups, groupLevels } = useData();
  const { profile, user } = useMe();
  const { range, view, anchor, excludedMembers, friendOverlays, preview } = cal;
  // Previewing hides the heatmap and friend overlays: only my calendar, as they see it.
  const heatGroupId = preview ? null : cal.heatGroupId;
  const previewLevel: Visibility | null = !preview
    ? null
    : preview.kind === "group"
      ? (groupLevels[preview.id] ?? profile.defaultVisibility)
      : levelForViewer(user.uid, preview.id, { defaultLevel: profile.defaultVisibility, friends, groups, groupLevels });
  const overlayIds = useMemo(() => friends.map((f) => f.uid).filter((u) => friendOverlays.has(u)), [friends, friendOverlays]);
  const win = useLoadWindow(view, range.start, range.end);
  const { occurrences, loading } = useOccurrences(win.start, win.end, { friends: overlayIds, notifyGroupChanges: true, agent: true });

  const group = heatGroupId ? groupMap.get(heatGroupId) ?? null : null;
  const heatGroup = group;
  const friendLevels = useFriendLevels(friends.map((f) => f.uid).join(","), user.uid);
  // One friend picked in the bar: theirs alone, or mine with shading for when they're free.
  const friendId = !preview && !group && overlayIds.length === 1 ? overlayIds[0] : null;
  const busyOnly = !!friendId && friendLevels[friendId] === "busy";
  const friendView = !friendId ? null : busyOnly ? "both" : cal.friendView;
  const heatPeople = useMemo(() => (friendId ? { memberIds: [friendId] } : view === "month" ? null : heatGroup), [friendId, view, heatGroup]);
  const busy = useMemberBusy(heatPeople, win.start, win.end);
  const friendBusy = friendId ? busy[friendId] : undefined;
  const friendNames = useUsers(friends.map((f) => f.uid));
  const friendName = (friendId && firstName(friendNames[friendId]?.displayName)) || "Your friend";
  // Events the two of us share are on their calendar too; their published copy may leave them out.
  const together = useMemo(() => (friendId ? occurrences.filter((o) => o.owner === "shared" && o.participants?.includes(friendId)) : []), [occurrences, friendId]);
  const names = useUsers(heatGroup?.memberIds ?? []);
  const heat: HeatProps | null = useMemo(() => {
    if (view === "month") return null;
    if (friendId) {
      if (friendView !== "both" || !friendBusy?.loaded || friendBusy.denied) return null;
      const blocks = [...friendBusy.blocks, ...together.filter((o) => !o.free).map((o) => ({ s: o.start, e: o.end }))];
      return { busy: { [friendId]: { ...friendBusy, blocks } }, included: [friendId], names: { [friendId]: friendName } };
    }
    if (!heatGroup) return null;
    // Wait for every member's calendar, so the shading appears once instead of one member at a time
    // (a member who hasn't loaded yet would count as free).
    if (heatGroup.memberIds.some((m) => !busy[m]?.loaded)) return null;
    return {
      busy,
      // Members who don't share free/busy with me are left out of the heatmap.
      included: heatGroup.memberIds.filter((m) => !excludedMembers.has(m) && !busy[m]?.denied),
      names: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v.displayName])),
    };
  }, [heatGroup, busy, excludedMembers, names, view, friendId, friendView, friendBusy, friendName, together]);

  const open = (occ: Occurrence) => cal.setPanel({ mode: "details", occ });
  const { heading, year } = title(view, anchor, range.days);
  const agentOn = profile.agentCalendar?.enabled === true;
  const agentView = agentOn ? cal.agentView : "mine";

  // In group mode, show the group's events plus mine; hide other groups' events to reduce noise.
  const shown = useMemo(() => {
    if (previewLevel) return previewOccurrences(occurrences, previewLevel);
    // Mine, the assistant's, or both. Friends' events follow the friend buttons, not this one.
    const picked = agentView === "both" ? occurrences : occurrences.filter((o) => o.owner === "friend" || (o.owner === "agent") === (agentView === "assistant"));
    if (group) return picked.filter((o) => o.owner !== "group" || o.ownerId === group.id);
    if (!friendId) return picked;
    const same = (a: Occurrence, b: Occurrence) => a.item.title === b.item.title && +a.start === +b.start && +a.end === +b.end;
    // With mine, only their free time shows: two calendars of tiles at once is too much to read.
    if (friendView === "both") return picked.filter((o) => o.owner !== "friend");
    const theirs = occurrences.filter((o) => o.owner === "friend" && !together.some((t) => same(t, o))).map((o) => ({ ...o, alone: true }));
    return [...theirs, ...together].sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime());
  }, [occurrences, agentView, group, previewLevel, friendId, friendView, together]);

  return (
    <section className="ss-sheet flex h-full min-w-0 flex-1 flex-col" aria-label="Calendar">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 pb-2 pl-5 pr-3 pt-3">
        <h1 className="min-w-0 max-w-full flex-[1_0_auto] truncate text-display font-bold tracking-tight">
          {heading}
          {year && <span className="font-normal text-muted"> {year}</span>}
        </h1>
        <div className="flex items-center rounded-full bg-text/[0.07] p-0.5">
          <IconButton label="Previous (←)" className="rounded-full!" onClick={() => cal.page(-1)}>
            <Icon name="left" size={17} />
          </IconButton>
          <button onClick={cal.today} className="rounded-full px-2.5 py-1.5 text-sm font-semibold transition hover:bg-text/10" title="Today (T)">
            Today
          </button>
          <IconButton label="Next (→)" className="rounded-full!" onClick={() => cal.page(1)}>
            <Icon name="right" size={17} />
          </IconButton>
        </div>
        {agentOn && !preview && (
          <Segmented
            value={agentView}
            onChange={cal.setAgentView}
            options={[
              { value: "mine", label: "Mine", title: "Only your calendar" },
              { value: "assistant", label: "Assistant", title: "Only your assistant's tasks" },
              { value: "both", label: "Both", title: "Yours and your assistant's" },
            ]}
          />
        )}
        <div className="flex items-center gap-1.5">
          <Segmented
            value={view}
            onChange={cal.setView}
            options={VIEWS.map((v) => ({ value: v, label: viewLabel(v, cal.dayCount), title: `${viewLabel(v, cal.dayCount)} (${KEYS[v]})` }))}
          />
          {view === "days" && <DayStepper value={cal.dayCount} onChange={cal.setDayCount} />}
        </div>
        <div className="flex">
          <IconButton label="Search (/)" onClick={() => cal.setSearchOpen(true)}>
            <Icon name="search" />
          </IconButton>
          <IconButton label={cal.panelOpen ? "Hide side panel (P)" : "Show side panel (P)"} active={cal.panelOpen} onClick={() => cal.setPanelOpen(!cal.panelOpen)}>
            <Icon name="panel" />
          </IconButton>
        </div>
      </header>
      {friendId && (
        <Strip
          icon={friendBusy?.loaded ? (heat ? "heat" : "eye") : null}
          onClose={() => cal.pickFriend(null)}
          closeLabel="Back to just my calendar"
          controls={
            friendBusy?.loaded &&
            !friendBusy.denied &&
            !busyOnly && (
              <Segmented
                size="sm"
                value={friendView ?? "only"}
                onChange={cal.setFriendView}
                options={[
                  { value: "only", label: "Their calendar", title: `Only ${friendName}'s calendar` },
                  { value: "both", label: "When you're both free", title: `Your calendar, shaded where ${friendName} is free` },
                ]}
              />
            )
          }
        >
          {!friendBusy?.loaded
            ? `Loading ${friendName}'s calendar…`
            : friendBusy.denied
              ? `${friendName} isn't sharing their calendar with you.`
              : friendView === "only"
                ? `${friendName}'s calendar`
                : heat
                  ? `Your calendar, shaded where ${friendName} is free${busyOnly ? ". They share only free and busy times" : ""}`
                  : `Switch to the days view to see when ${friendName} is free.`}
        </Strip>
      )}
      {group && (
        <Strip icon={view === "month" || heat ? "heat" : null} onClose={() => cal.setPanel({ mode: "tasks" })} closeLabel="Back to just my calendar">
          {view === "month" ? `Switch to the days view to see when ${group.name} is free.` : heat ? `The darker it is, the more of ${group.name} is free. Drag to plan something.` : `Checking when ${group.name} is free…`}
        </Strip>
      )}
      {cal.searchOpen && <SearchDialog />}
      {preview && previewLevel && (
        <Strip icon="eye" onClose={() => cal.setPreview(null)} closeLabel="Exit preview">
          Previewing as <b>{preview.name}</b>: {PREVIEW_TEXT[previewLevel]}
        </Strip>
      )}
      <div className="min-h-0 flex-1">
        {view === "month" ? (
          <MonthGrid days={range.days} anchor={anchor} occurrences={shown} onOpen={open} />
        ) : (
          <TimeGrid
            key={view}
            count={cal.dayCount}
            anchor={anchor}
            onAnchorChange={cal.setAnchor}
            occurrences={shown}
            heat={heat}
            onOpen={open}
            loading={loading}
          />
        )}
      </div>
    </section>
  );
}

/**
 * Days whose data is streamed. Timed views load the visible days plus a week on each side and
 * only move the window once you've scrolled about half a week past the loaded area, so
 * scrolling doesn't restart the Firestore listeners on every day.
 */
function useLoadWindow(view: View, start: Date, end: Date) {
  const pad = 7;
  const [win, setWin] = useState(() => ({ start: addDays(start, -pad), end: addDays(end, pad) }));
  const next =
    view === "month"
      ? { start, end }
      : start < addDays(win.start, pad / 2) || end > addDays(win.end, -pad / 2)
        ? { start: addDays(start, -pad), end: addDays(end, pad) }
        : win;
  if (next.start.getTime() !== win.start.getTime() || next.end.getTime() !== win.end.getTime()) {
    // Adjusting state during render (React's documented pattern for derived state).
    setWin(next);
  }
  return next;
}
