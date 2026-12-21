"use client";
import { useEffect, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { acceptFriendRequest, removeFriend, respondFriendRequest, sendFriendRequest, setFriendVisibility } from "@/lib/firestore/friends";
import { searchUsers, type PublicUser } from "@/lib/firestore/users";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { SHARED_COLOR } from "@/components/calendar/useOccurrences";
import { updateProfile } from "@/lib/firestore/users";
import { TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { firstName } from "@/lib/names";
import { focusQuick } from "@/lib/quick";
import { Avatar, Button, Empty, PanelHeader, Section, Toggle, useUsers } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { VISIBILITY_LABELS, VISIBILITY_LEVELS, type Visibility } from "@/lib/types";

export function FriendsPanel() {
  const { user, profile } = useMe();
  const { friends, incoming, outgoing, loaded } = useData();
  const { setPanelOpen, friendOverlays, toggleFriendOverlay } = useCalendar();
  const { confirm } = useDialog();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PublicUser[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const people = useUsers([...friends.map((f) => f.uid), ...incoming.map((r) => r.from), ...outgoing.map((r) => r.to)]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
       
      setResults(null);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        setResults(await searchUsers(term, user.uid));
      } catch (e) {
        toast("Search failed", { body: errorMessage(e), tone: "error" });
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q, user.uid, toast]);

  const run = async (id: string, fn: () => Promise<unknown>, done?: string) => {
    setBusyId(id);
    try {
      await fn();
      if (done) toast(done, { tone: "success" });
    } catch (e) {
      toast("That didn't work", { body: errorMessage(e), tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const friendIds = new Set(friends.map((f) => f.uid));
  const pendingTo = new Set(outgoing.map((r) => r.to));

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Friends" subtitle="Share your availability with people you trust" onClose={() => setPanelOpen(false)} />
      <div className="border-b border-line p-3">
        <div className="relative">
          <Icon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="ss-input !pl-9" placeholder="Find people by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" data-quick="friend" />
          {searching && <span className="ss-spinner absolute right-3 top-1/2 -translate-y-1/2 text-muted" />}
        </div>
        {results && (
          <ul className="mt-2 space-y-1">
            {results.length === 0 && !searching && <li className="px-2 py-2 text-sm text-muted">No one found. Try their full email address.</li>}
            {results.map((r) => (
              <li key={r.uid} className="flex items-center gap-2 rounded-[8px] px-2 py-1.5 hover:bg-raised">
                <Avatar name={r.displayName} photoURL={r.photoURL} uid={r.uid} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{r.displayName}</div>
                  <div className="truncate text-xs text-muted">{r.email}</div>
                </div>
                {friendIds.has(r.uid) ? (
                  <span className="text-xs font-bold text-muted">Friends</span>
                ) : pendingTo.has(r.uid) ? (
                  <span className="text-xs font-bold text-muted">Requested</span>
                ) : (
                  <Button
                    size="sm"
                    loading={busyId === r.uid}
                    onClick={() =>
                      run(r.uid, async () => {
                        const res = await sendFriendRequest({ uid: user.uid, displayName: profile.displayName, email: profile.email }, { uid: r.uid, displayName: r.displayName, email: r.email });
                        toast(res === "accepted" ? `You and ${r.displayName} are now friends!` : res === "exists" ? "Already requested" : `Request sent to ${r.displayName}`, { tone: "success" });
                      })
                    }
                  >
                    Add
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {incoming.length > 0 && (
          <Section title={`Requests · ${incoming.length}`}>
            <ul className="space-y-1.5">
              {incoming.map((r) => {
                const p = people[r.from];
                return (
                  <li key={r.id} className="ss-fade-in flex items-center gap-2 rounded-[8px] bg-accent/10 px-2 py-2 ring-1 ring-accent/30">
                    <Avatar name={p?.displayName ?? r.fromName ?? "?"} photoURL={p?.photoURL} uid={r.from} />
                    <div className="min-w-0 flex-1 text-sm">
                      <b>{p?.displayName ?? r.fromName ?? "Someone"}</b> wants to be friends
                    </div>
                    <Button size="sm" loading={busyId === r.id} onClick={() => run(r.id, () => acceptFriendRequest(r, user.uid), "Friend added 🎉")}>
                      Accept
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => run(r.id, () => respondFriendRequest(r, "declined"))}>
                      Decline
                    </Button>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        <Section title={`Friends · ${friends.length}`}>
          {!loaded.friends ? (
            <div className="space-y-2">
              <div className="ss-skeleton h-14" />
              <div className="ss-skeleton h-14" />
            </div>
          ) : friends.length === 0 ? (
            <Empty action={<Button size="sm" onClick={() => focusQuick("friend")}>Find people</Button>}>No friends yet. Search by name or email to add someone.</Empty>
          ) : (
            <ul className="space-y-2">
              {friends.map((f) => {
                const p = people[f.uid];
                return (
                  <li key={f.uid} className="rounded-[8px] border border-line bg-bg p-2.5">
                    <div className="flex items-center gap-2">
                      <Avatar name={p?.displayName ?? "…"} photoURL={p?.photoURL} uid={f.uid} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold" title={p?.displayName}>{firstName(p?.displayName) || "…"}</div>
                        <div className="truncate text-xs text-muted">{p?.email}</div>
                      </div>
                      <label className="flex items-center gap-1.5 text-xs font-bold text-muted" title="Show their calendar on yours">
                        <Icon name="calendar" size={14} />
                        <Toggle checked={friendOverlays.has(f.uid)} onChange={() => toggleFriendOverlay(f.uid)} label={`Show ${p?.displayName ?? "friend"} on my calendar`} />
                      </label>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-xs text-muted">Colour of shared events</span>
                      <ColorPicker
                        label={`Colour for events shared with ${p?.displayName ?? "this friend"}`}
                        colors={TYPE_PALETTE}
                        value={profile.friendColors?.[f.uid] ?? SHARED_COLOR}
                        onChange={(c) => updateProfile(user.uid, { friendColors: { ...(profile.friendColors ?? {}), [f.uid]: c } })}
                        size={20}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">They can see</span>
                      <select
                        className="ss-input !w-auto !py-1 !text-xs"
                        value={f.visibility ?? ""}
                        onChange={(e) => run(f.uid, () => setFriendVisibility(user.uid, f.uid, (e.target.value || null) as Visibility | null))}
                        aria-label={`What ${p?.displayName ?? "this friend"} can see`}
                      >
                        <option value="">Default ({VISIBILITY_LABELS[profile.defaultVisibility]})</option>
                        {VISIBILITY_LEVELS.map((v) => (
                          <option key={v} value={v}>
                            {VISIBILITY_LABELS[v]}
                          </option>
                        ))}
                      </select>
                      <button
                        className="ml-auto text-xs font-bold text-muted hover:text-danger"
                        onClick={async () => {
                          if (await confirm(`Remove ${p?.displayName ?? "this friend"}?`, { body: "You'll stop sharing calendars with each other.", confirmLabel: "Remove", danger: true }))
                            run(f.uid, () => removeFriend(user.uid, f.uid));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {outgoing.length > 0 && (
          <Section title="Sent requests">
            <ul className="space-y-1">
              {outgoing.map((r) => (
                <li key={r.id} className="flex items-center gap-2 px-1 py-1 text-sm">
                  <Avatar name={people[r.to]?.displayName ?? r.toName ?? "?"} uid={r.to} size={24} />
                  <span className="min-w-0 flex-1 truncate">{people[r.to]?.displayName ?? r.toName}</span>
                  <button className="text-xs font-bold text-muted hover:text-text" onClick={() => run(r.id, () => respondFriendRequest(r, "cancelled"))}>
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}
