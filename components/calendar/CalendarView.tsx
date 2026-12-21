"use client";
import { useEffect, useMemo, useState } from "react";
import { DayStepper } from "./DayStepper";
import { firstName } from "@/lib/names";
import { useCalendar, viewLabel, VIEWS, type AgentView, type View } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { addDays, fmtDate } from "@/lib/dates";
import { useOccurrences } from "./useOccurrences";
import { TimeGrid, type HeatProps } from "./TimeGrid";
import { MonthGrid } from "./MonthGrid";
import { useMemberBusy } from "./useHeatmap";
import { Icon } from "@/components/ui/Icon";
import { Logo } from "@/components/brand/Logo";
import { useMe } from "@/components/providers/AuthProvider";
import { levelForViewer, subscribeLevelsFrom } from "@/lib/firestore/sharing";
import { previewOccurrences } from "./preview";
import { SearchDialog } from "./SearchDialog";
import { QuickAdd } from "@/components/shell/QuickAdd";
import type { Visibility } from "@/lib/types";

const PREVIEW_TEXT: Record<Visibility, string> = {
  none: "they see nothing.",
  busy: "they see busy blocks only. Free events are hidden.",
  titles: "they see times, titles and colours.",
  full: "they see times, titles, colours, descriptions and locations.",
};
import { Avatar, IconButton, Segmented, useUsers } from "@/components/ui/ui";
import type { Occurrence } from "@/lib/types";

const KEYS: Record<View, string> = { days: "D", month: "M" };

function title(view: View, anchor: Date, days: Date[]) {
  if (view === "month") return fmtDate(anchor, { month: "long", year: "numeric" });
  if (days.length === 1) return fmtDate(anchor, { weekday: "long", month: "long", day: "numeric" });
  const a = days[0];
  const b = days[days.length - 1];
  if (a.getMonth() === b.getMonth()) return `${fmtDate(a, { month: "long" })} ${a.getDate()} – ${b.getDate()}, ${b.getFullYear()}`;
  return `${fmtDate(a, { month: "short", day: "numeric" })} – ${fmtDate(b, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** What each friend shares with me, known before their name is tapped. `uids` is comma-separated. */
function useFriendLevels(uids: string, me: string): Record<string, Visibility> {
  const [levels, setLevels] = useState<Record<string, Visibility>>({});
  useEffect(() => subscribeLevelsFrom(uids ? uids.split(",") : [], me, (uid, level) => setLevels((s) => ({ ...s, [uid]: level }))), [uids, me]);
  return levels;
}

/** The assistant button, by what the calendar shows now. Filled = only the assistant's, tinted = both. */
const AGENT_VIEW_TEXT: Record<AgentView, string> = {
  mine: "Showing your calendar. Show only your assistant's tasks",
  assistant: "Showing only your assistant's tasks. Show yours and your assistant's",
  both: "Showing yours and your assistant's. Show only your calendar",
};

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
    <section className="flex h-full min-w-0 flex-1 flex-col" aria-label="Calendar">
      <header className="flex shrink-0 flex-wrap items-center gap-2 bg-appbar px-3 py-2 text-on-appbar">
        <span className="mr-1" title="SyncSpace">
          <Logo size={30} />
        </span>
        <QuickAdd />
        <button onClick={cal.today} className="rounded-[8px] border border-current/40 px-3 py-1.5 text-sm font-bold hover:border-current" title="Today (T)">
          Today
        </button>
        <div className="flex">
          <IconButton label="Previous (←)" className="!text-on-appbar" onClick={() => cal.page(-1)}>
            <Icon name="left" />
          </IconButton>
          <IconButton label="Next (→)" className="!text-on-appbar" onClick={() => cal.page(1)}>
            <Icon name="right" />
          </IconButton>
        </div>
        <h1 className="min-w-0 flex-1 truncate text-lg font-black">{title(view, anchor, range.days)}</h1>
        <Segmented
          value={view}
          onChange={cal.setView}
          options={VIEWS.map((v) => ({ value: v, label: viewLabel(v, cal.dayCount), title: `${viewLabel(v, cal.dayCount)} (${KEYS[v]})` }))}
        />
        {view === "days" && <DayStepper value={cal.dayCount} onChange={cal.setDayCount} />}
        <IconButton label="Search (/)" className="!text-on-appbar" onClick={() => cal.setSearchOpen(true)}>
          <Icon name="search" />
        </IconButton>
        <IconButton label={cal.panelOpen ? "Hide side panel (P)" : "Show side panel (P)"} className="!text-on-appbar" active={cal.panelOpen} onClick={() => cal.setPanelOpen(!cal.panelOpen)}>
          <Icon name="panel" />
        </IconButton>
      </header>
      {/* Friends and Groups: pick a friend to see their calendar alone, again for yours with their free time, again to go back; or a group for its heatmap, as on the phone. */}
      {!preview && (friends.length > 0 || groups.length > 0 || agentOn) && (
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto bg-appbar px-3 pb-2.5 text-on-appbar" role="toolbar" aria-label="Friends and groups">
          {agentOn && (
            <>
              <button
                aria-label={AGENT_VIEW_TEXT[agentView]}
                title={AGENT_VIEW_TEXT[agentView]}
                onClick={cal.cycleAgent}
                className={`flex h-8 w-9 shrink-0 items-center justify-center rounded-[8px] border transition ${
                  agentView === "assistant" ? "border-accent bg-accent text-on-accent" : agentView === "both" ? "border-accent bg-accent/15 text-accent" : "border-current/50 hover:border-current"
                }`}
              >
                <Icon name="bot" size={18} />
              </button>
              {(friends.length > 0 || groups.length > 0) && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-current/30" />}
            </>
          )}
          {friends.length > 0 && <span className="shrink-0 text-sm font-bold">Friends</span>}
          {friends.map((f) => {
            const mode = friendId === f.uid ? friendView : null;
            return (
              <button
                key={f.uid}
                aria-pressed={!!mode}
                title={mode === "only" ? "Show my calendar with when they're free" : mode === "both" ? "Back to just my calendar" : friendLevels[f.uid] === "busy" ? "Show when they're free" : "Show only their calendar"}
                onClick={() => cal.cycleFriend(f.uid, friendLevels[f.uid] === "busy")}
                className={`flex shrink-0 items-center gap-1.5 rounded-[8px] border py-1.5 pl-1.5 pr-3 text-sm font-bold transition ${
                  mode === "only" ? "border-accent bg-accent text-on-accent" : mode === "both" ? "border-accent bg-accent/15 text-accent" : "border-current/50 hover:border-current"
                }`}
              >
                <Avatar name={friendNames[f.uid]?.displayName ?? "?"} photoURL={friendNames[f.uid]?.photoURL} size={18} />
                {firstName(friendNames[f.uid]?.displayName) || "…"}
                {mode === "both" && <Icon name="heat" size={13} />}
              </button>
            );
          })}
          {friends.length > 0 && groups.length > 0 && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-current/30" />}
          {groups.length > 0 && <span className="shrink-0 text-sm font-bold">Groups</span>}
          {groups.map((g) => {
            const on = group?.id === g.id;
            return (
              <button
                key={g.id}
                aria-pressed={on}
                onClick={() => cal.setPanel(on ? { mode: "tasks" } : { mode: "group", gid: g.id })}
                className={`flex shrink-0 items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-sm font-bold transition ${on ? "bg-accent/15" : "hover:brightness-125"}`}
                style={{ borderColor: on ? "var(--accent)" : g.color, color: on ? "var(--accent)" : g.color }}
              >
                <Icon name="groups" size={15} />
                {g.name}
              </button>
            );
          })}
        </div>
      )}
      {friendId && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-accent/15 px-3 py-1.5 text-xs">
          {friendBusy?.loaded ? <Icon name={heat ? "heat" : "eye"} size={13} className="shrink-0 text-accent" /> : <span className="ss-spinner !h-3 !w-3 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">
            {!friendBusy?.loaded
              ? `Loading ${friendName}'s calendar…`
              : friendBusy.denied
                ? `${friendName} isn't sharing their calendar with you.`
                : friendView === "only"
                  ? `Only ${friendName}'s calendar. Yours is hidden.`
                  : heat
                    ? `Your calendar. Shaded = ${friendName} is free.${busyOnly ? " They share only free/busy times." : ""}`
                    : `Your calendar. Switch to the days view to see when ${friendName} is free.`}
          </span>
        </div>
      )}
      {group && view !== "month" && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-accent/15 px-3 py-1.5 text-xs">
          {heat ? <Icon name="heat" size={13} className="shrink-0 text-accent" /> : <span className="ss-spinner !h-3 !w-3 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{heat ? `Darker = more of ${group.name} is free.` : `Checking when ${group.name} is free…`}</span>
        </div>
      )}
      {cal.searchOpen && <SearchDialog />}
      {preview && previewLevel && (
        <div className="flex items-center gap-2 border-b border-accent/40 bg-accent/15 px-3 py-1.5 text-sm">
          <Icon name="eye" size={15} className="text-accent" />
          <span className="min-w-0 flex-1 truncate">
            Previewing as <b>{preview.name}</b>: {PREVIEW_TEXT[previewLevel]}
          </span>
          <button className="rounded-[6px] px-2 py-0.5 text-xs font-extrabold text-accent hover:bg-accent/20" onClick={() => cal.setPreview(null)}>
            Exit preview
          </button>
        </div>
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
      {group && view === "month" && (
        <div className="border-t border-line px-3 py-1.5 text-xs text-muted">The availability heatmap shows in every view but this one.</div>
      )}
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
