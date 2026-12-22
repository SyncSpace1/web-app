"use client";
import { firstName } from "@/lib/names";
import { useMemo, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import {
  demoteAdmin,
  inviteToGroup,
  promoteToAdmin,
  removeMember,
  respondInvite,
  groupInvites,
  updateGroup,
} from "@/lib/firestore/groups";
import { TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { bestSlots, useMemberBusy } from "@/components/calendar/useHeatmap";
import { fmtDate, fmtTime } from "@/lib/dates";
import { Avatar, Button, Empty, PanelHeader, Section, Toggle, useUsers } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import type { GroupInvite } from "@/lib/types";

export function GroupPanel({ gid }: { gid: string }) {
  const { user } = useMe();
  const { groupMap, friends } = useData();
  const cal = useCalendar();
  const { confirm } = useDialog();
  const toast = useToast();
  const group = groupMap.get(gid);
  const [invite, setInvite] = useState("");
  const [inviting, setInviting] = useState(false);
  const [duration, setDuration] = useState(60);
  const [renaming, setRenaming] = useState<string | null>(null);
  const people = useUsers([...(group?.memberIds ?? []), ...friends.map((f) => f.uid)]);
  const busy = useMemberBusy(group ?? null, cal.range.start, cal.range.end);

  const pending: GroupInvite[] = useMemo(() => (group ? groupInvites(group) : []), [group]);

  const isAdmin = !!group?.adminIds.includes(user.uid);
  const included = useMemo(() => (group ? group.memberIds.filter((m) => !cal.excludedMembers.has(m) && !busy[m]?.denied) : []), [group, cal.excludedMembers, busy]);
  // Suggestions wait for every member's calendar, so they don't reshuffle as members load.
  const ready = !!group && group.memberIds.every((m) => busy[m]?.loaded);
  const suggestions = useMemo(() => (group && ready ? bestSlots(cal.range.days, busy, included, duration) : []), [group, ready, cal.range.days, busy, included, duration]);

  // Opened from the list of groups it goes back there; from its picture on the strip it just closes.
  const leave = cal.canGoBack ? { onBack: cal.closePanel } : { onClose: cal.closePanel };

  if (!group) {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader title="Group" {...leave} />
        <div className="p-4">
          <Empty icon="groups" title="Group not found">This group no longer exists or you left it.</Empty>
        </div>
      </div>
    );
  }

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast(ok, { tone: "success" });
    } catch (e) {
      toast("That didn't work", { body: errorMessage(e), tone: "error" });
    }
  };

  const sendInvite = async (target: { uid?: string; email?: string }, label: string) => {
    setInviting(true);
    try {
      const r = await inviteToGroup(group, target);
      toast(r === "member" ? `${label} is already in the group` : r === "exists" ? `${label} already has an invite` : `Invite sent to ${label}`, { tone: r === "invited" ? "success" : "info" });
      setInvite("");
    } catch (e) {
      toast("Couldn't send the invite", { body: errorMessage(e), tone: "error" });
    } finally {
      setInviting(false);
    }
  };

  const invitableFriends = friends.filter((f) => !group.memberIds.includes(f.uid) && !pending.some((p) => p.invitedEmail === people[f.uid]?.email?.toLowerCase()));
  const viewIsMonth = cal.view === "month";

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title={group.name} subtitle={`${group.memberIds.length} members`} {...leave}>
        <span className="mt-1 h-3 w-3 rounded-full" style={{ background: group.color }} />
      </PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section>
          {viewIsMonth ? (
            <p className="text-sm text-muted">
              Switch to{" "}
              <button className="font-semibold underline underline-offset-2" onClick={() => cal.setView("days")}>
                the days view
              </button>{" "}
              to see when everyone&apos;s free.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-2 text-xs text-muted">
                <span>Nobody free</span>
                <div className="h-2.5 flex-1 rounded-tile" style={{ background: "linear-gradient(90deg, rgb(var(--heat) / 0), rgb(var(--heat) / .62))" }} />
                <span>Everyone free</span>
              </div>
              <p className="mt-2 text-xs text-muted">The stronger the colour, the more people are free. Drag across the calendar to plan something together.</p>
            </>
          )}
        </Section>

        {!viewIsMonth && (
          <Section
            title="Best times this view"
            action={
              <select className="ss-input !w-auto !py-0.5 !text-xs" value={duration} onChange={(e) => setDuration(Number(e.target.value))} aria-label="Duration">
                {[30, 60, 90, 120, 180].map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} min` : `${m / 60} h`}
                  </option>
                ))}
              </select>
            }
          >
            {!ready ? (
              <div className="space-y-1.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="ss-skeleton h-7" />
                ))}
              </div>
            ) : suggestions.length === 0 ? (
              <Empty icon="clock" title="No upcoming slots">Nothing left in the days shown.</Empty>
            ) : (
              <ul className="space-y-1">
                {suggestions.map((s) => (
                  <li key={s.start.toISOString()}>
                    <button
                      onClick={() => cal.setPanel({ mode: "new", draft: { start: s.start, end: s.end, allDay: false, groupId: gid } })}
                      className="flex w-full items-center gap-2 ss-row px-2 py-2 text-left text-sm"
                    >
                      <span className="w-14 shrink-0 font-semibold">{fmtDate(s.start, { weekday: "short", day: "numeric" })}</span>
                      <span className="flex-1 whitespace-nowrap text-muted">
                        {fmtTime(s.start)} – {fmtTime(s.end)}
                      </span>
                      <span className={`rounded-tile px-2 py-0.5 text-xs font-semibold ${s.free === s.total ? "bg-accent text-on-accent" : "bg-container"}`}>
                        {s.free}/{s.total}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        <Section title="Members">
          <ul className="space-y-1">
            {group.memberIds.map((m) => {
              const p = people[m];
              const admin = group.adminIds.includes(m);
              const b = busy[m];
              return (
                <li key={m} className="group/m flex items-center ss-row gap-2 px-1.5 py-1.5">
                  <Toggle checked={!cal.excludedMembers.has(m)} onChange={() => cal.toggleMember(m)} label={`Include ${p?.displayName ?? "member"} in heatmap`} />
                  <Avatar name={p?.displayName ?? "…"} photoURL={p?.photoURL} uid={m} size={26} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 truncate text-sm font-semibold">
                      {p?.displayName ?? "…"}
                      {m === user.uid && <span className="text-xs font-semibold text-muted">(you)</span>}
                      {admin && <Icon name="crown" size={12} className="text-muted" />}
                    </div>
                    {b?.denied && <div className="text-2xs text-muted">Not sharing availability</div>}
                  </div>
                  {isAdmin && m !== user.uid && (
                    <div className="flex gap-1 opacity-0 transition group-hover/m:opacity-100 focus-within:opacity-100">
                      <button
                        className="rounded-sm px-1.5 py-0.5 text-2xs font-semibold text-muted hover:bg-container hover:text-text"
                        onClick={() => run(() => (admin ? demoteAdmin(group, m) : promoteToAdmin(gid, m)), admin ? "Admin removed" : "Made admin")}
                      >
                        {admin ? "Demote" : "Make admin"}
                      </button>
                      <button
                        className="rounded-sm px-1.5 py-0.5 text-2xs font-semibold text-muted hover:bg-danger/20 hover:text-danger"
                        onClick={async () => {
                          if (await confirm(`Remove ${p?.displayName ?? "member"} from ${group.name}?`, { confirmLabel: "Remove", danger: true })) run(() => removeMember(group, m));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>

        <Section title="Invite">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = invite.trim();
              if (v.includes("@")) sendInvite({ email: v }, v);
              else toast("Enter an email address, or pick a friend below.");
            }}
          >
            <input className="ss-input" type="email" placeholder="friend@example.com" value={invite} onChange={(e) => setInvite(e.target.value)} aria-label="Invite by email" />
            <Button type="submit" loading={inviting} disabled={!invite.trim()}>
              Invite
            </Button>
          </form>
          {invitableFriends.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {invitableFriends.map((f) => (
                <button
                  key={f.uid}
                  onClick={() => sendInvite({ uid: f.uid, email: people[f.uid]?.email }, people[f.uid]?.displayName ?? "friend")}
                  className="ss-chip pl-1.5"
                >
                  <Avatar name={people[f.uid]?.displayName ?? "?"} photoURL={people[f.uid]?.photoURL} uid={f.uid} size={20} />+ {firstName(people[f.uid]?.displayName) || "…"}
                </button>
              ))}
            </div>
          )}
          {pending.length > 0 && (
            <ul className="mt-3 space-y-1">
              {pending.map((p) => (
                <li key={p.id} className="flex items-center gap-2 text-xs text-muted">
                  <Icon name="clock" size={12} />
                  <span className="min-w-0 flex-1 truncate">Invited {p.invitedEmail}</span>
                  {(
                    <button className="font-semibold hover:text-text" onClick={() => run(() => respondInvite(p, "cancelled"))}>
                      Cancel
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        {isAdmin && (
          <Section title="Settings">
            {renaming === null ? (
              <button className="text-sm font-semibold underline decoration-current/40 underline-offset-2" onClick={() => setRenaming(group.name)}>
                Rename group
              </button>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (renaming.trim()) run(() => updateGroup(gid, { name: renaming.trim() }));
                  setRenaming(null);
                }}
              >
                <input className="ss-input" value={renaming} onChange={(e) => setRenaming(e.target.value)} autoFocus aria-label="Group name" />
                <Button type="submit" size="sm">
                  Save
                </Button>
              </form>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Group color">
              {TYPE_PALETTE.map((c) => (
                <button
                  key={c}
                  role="radio"
                  aria-checked={group.color === c}
                  aria-label={c}
                  onClick={() => run(() => updateGroup(gid, { color: c }))}
                  className={`h-5 w-5 rounded-full ${group.color.toUpperCase() === c.toUpperCase() ? "ring-2 ring-text ring-offset-2 ring-offset-bg" : ""}`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </Section>
        )}
      </div>
      <div className="flex gap-2 p-3">
        <Button className="flex-1" onClick={() => cal.setPanel({ mode: "new", draft: { start: nextHour(), end: new Date(nextHour().getTime() + 3600_000), allDay: false, groupId: gid } })}>
          <Icon name="plus" size={16} /> Group event
        </Button>
        <Button
          variant="danger"
          onClick={async () => {
            const last = group.memberIds.length === 1;
            if (
              await confirm(last ? `Leave and delete ${group.name}?` : `Leave ${group.name}?`, {
                body: last ? "You're the last member, so the group and its events will be deleted." : undefined,
                confirmLabel: "Leave",
                danger: true,
              })
            ) {
              await run(() => removeMember(group, user.uid), last ? "Group deleted" : "You left the group");
              cal.closePanel();
            }
          }}
        >
          Leave
        </Button>
      </div>
    </div>
  );
}

function nextHour() {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return d;
}
