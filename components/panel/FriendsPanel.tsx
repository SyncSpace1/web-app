"use client";
import { useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { acceptFriendRequest, removeFriend, respondFriendRequest, sendFriendRequest, setFriendVisibility } from "@/lib/firestore/friends";
import { findUserByEmail, isEmail } from "@/lib/firestore/users";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { useFriendStatus } from "@/components/calendar/useFriendStatus";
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
  const [email, setEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** The friend whose settings are open. */
  const [openId, setOpenId] = useState<string | null>(null);
  const status = useFriendStatus(friends.map((f) => f.uid));
  const people = useUsers([...friends.map((f) => f.uid), ...incoming.map((r) => r.from), ...outgoing.map((r) => r.to)]);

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

  /** Sends a request to whoever has exactly this email. Nobody is suggested or listed. */
  const addByEmail = async () => {
    if (!isEmail(email) || adding) return;
    setAdding(true);
    setNotFound(false);
    try {
      const r = await findUserByEmail(email);
      if (!r || r.uid === user.uid) return setNotFound(true);
      if (friendIds.has(r.uid)) return toast(`You're already friends with ${firstName(r.displayName)}`);
      if (pendingTo.has(r.uid)) return toast("Already requested");
      const res = await sendFriendRequest({ uid: user.uid, displayName: profile.displayName, email: profile.email }, { uid: r.uid, displayName: r.displayName, email: r.email });
      toast(res === "accepted" ? `You and ${r.displayName} are now friends!` : res === "exists" ? "Already requested" : `Request sent to ${r.displayName}`, { tone: "success" });
      setEmail("");
    } catch (e) {
      toast("That didn't work", { body: errorMessage(e), tone: "error" });
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Friends" onClose={() => setPanelOpen(false)} />
      <form
        className="px-5 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          addByEmail();
        }}
      >
        <div className="flex gap-2">
          <input
            className="ss-input min-w-0 flex-1"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="Their full email address"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setNotFound(false);
            }}
            aria-label="Friend's email address"
            data-quick="friend"
          />
          <Button type="submit" loading={adding} disabled={!isEmail(email)}>
            Add friend
          </Button>
        </div>
        <p className="mt-1.5 text-2xs text-muted" aria-live="polite">
          {notFound ? "No SyncSpace account uses that email. Check it, or ask them to sign up first." : "Type their whole email address, exactly. You can't search for people."}
        </p>
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {incoming.length > 0 && (
          <Section title="Wants to be friends">
            <ul className="space-y-1.5">
              {incoming.map((r) => {
                const p = people[r.from];
                return (
                  <li key={r.id} className="ss-card ss-fade-in flex items-center gap-2 p-3">
                    <Avatar name={p?.displayName ?? r.fromName ?? "?"} photoURL={p?.photoURL} uid={r.from} />
                    <div className="min-w-0 flex-1 text-sm">
                      <b>{p?.displayName ?? r.fromName ?? "Someone"}</b>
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

        <Section title="Your friends">
          {!loaded.friends ? (
            <div className="space-y-2">
              <div className="ss-skeleton h-14" />
              <div className="ss-skeleton h-14" />
            </div>
          ) : friends.length === 0 ? (
            <Empty icon="friends" title="No friends yet" action={<Button size="sm" onClick={() => focusQuick("friend")}>Add a friend</Button>}>Add someone by their full email address.</Empty>
          ) : (
            <ul className="-mx-2">
              {friends.map((f) => {
                const p = people[f.uid];
                const name = p?.displayName ?? "this friend";
                const open = openId === f.uid;
                return (
                  <li key={f.uid} className={open ? "ss-card my-1" : ""}>
                    <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : f.uid)} className="ss-row flex w-full items-center gap-3 px-2 py-2 text-left">
                      <Avatar name={p?.displayName ?? "…"} photoURL={p?.photoURL} uid={f.uid} size={38} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold" title={p?.displayName}>{firstName(p?.displayName) || "…"}</span>
                        <span className="block truncate text-xs text-muted">{open ? p?.email : status[f.uid]?.text || p?.email}</span>
                      </span>
                      <Icon name="down" size={16} className={`shrink-0 text-muted transition ${open ? "rotate-180" : ""}`} />
                    </button>
                    {open && (
                      <div className="ss-fade-in space-y-3 px-3 pb-3 pt-1 text-sm">
                        <label className="flex items-center justify-between gap-3">
                          <span>Show on my calendar</span>
                          <Toggle checked={friendOverlays.has(f.uid)} onChange={() => toggleFriendOverlay(f.uid)} label={`Show ${name} on my calendar`} />
                        </label>
                        <label className="flex items-center justify-between gap-3">
                          <span>They can see</span>
                          <select
                            className="ss-input !w-auto max-w-[190px] !py-1.5"
                            value={f.visibility ?? ""}
                            onChange={(e) => run(f.uid, () => setFriendVisibility(user.uid, f.uid, (e.target.value || null) as Visibility | null))}
                            aria-label={`What ${name} can see`}
                          >
                            <option value="">Default ({VISIBILITY_LABELS[profile.defaultVisibility]})</option>
                            {VISIBILITY_LEVELS.map((v) => (
                              <option key={v} value={v}>
                                {VISIBILITY_LABELS[v]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="flex items-center justify-between gap-3">
                          <span>Colour of events you share</span>
                          <ColorPicker
                            label={`Colour for events shared with ${name}`}
                            colors={TYPE_PALETTE}
                            value={profile.friendColors?.[f.uid] ?? SHARED_COLOR}
                            onChange={(col) => updateProfile(user.uid, { friendColors: { ...(profile.friendColors ?? {}), [f.uid]: col } })}
                            size={22}
                          />
                        </div>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            if (await confirm(`Remove ${name}?`, { body: "You'll stop sharing calendars with each other.", confirmLabel: "Remove", danger: true }))
                              run(f.uid, () => removeFriend(user.uid, f.uid));
                          }}
                        >
                          Remove friend
                        </Button>
                      </div>
                    )}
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
                  <button className="text-xs font-semibold text-muted hover:text-text" onClick={() => run(r.id, () => respondFriendRequest(r, "cancelled"))}>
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
