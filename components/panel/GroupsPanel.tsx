"use client";
import { useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { acceptInvite, createGroup, respondInvite } from "@/lib/firestore/groups";
import { DEFAULT_TYPE_COLOR, TYPE_PALETTE } from "@/lib/firestore/eventTypes";
import { Avatar, Button, Empty, PanelHeader, Section, useUsers } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";

export function GroupsPanel() {
  const { user } = useMe();
  const { groups, invites, loaded } = useData();
  const { setPanel, setPanelOpen } = useCalendar();
  const people = useUsers([...new Set(groups.flatMap((g) => g.memberIds.slice(0, 3)))]);
  const toast = useToast();
  const [name, setName] = useState("");
  const [color, setColor] = useState(DEFAULT_TYPE_COLOR);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const create = async () => {
    if (!name.trim() || creating) return; // disabled while saving: no double-tap duplicates
    setCreating(true);
    try {
      const gid = await createGroup(user.uid, name, color);
      setName("");
      toast("Group created", { tone: "success", body: "Invite people from the group panel." });
      setPanel({ mode: "group", gid });
    } catch (e) {
      toast("Couldn't create the group", { body: errorMessage(e), tone: "error" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Groups" subtitle="See when everyone's free" onClose={() => setPanelOpen(false)} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {invites.length > 0 && (
          <Section title="Invites">
            <ul className="space-y-1.5">
              {invites.map((inv) => (
                <li key={inv.id} className="ss-card ss-fade-in p-3">
                  <div className="text-sm">
                    You&apos;re invited to <b>{inv.groupName ?? "a group"}</b>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      loading={busy === inv.id}
                      onClick={async () => {
                        setBusy(inv.id);
                        try {
                          await acceptInvite(inv, user.uid);
                          toast(`You joined ${inv.groupName ?? "the group"} 🎉`, { tone: "success" });
                        } catch (e) {
                          toast("Couldn't join", { body: errorMessage(e), tone: "error" });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      Join
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => respondInvite(inv, "declined").catch((e) => toast("Couldn't decline", { body: errorMessage(e), tone: "error" }))}>
                      Decline
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Your groups">
          {!loaded.groups ? (
            <div className="space-y-2">
              <div className="ss-skeleton h-12" />
              <div className="ss-skeleton h-12" />
            </div>
          ) : groups.length === 0 ? (
            <Empty icon="groups" title="No groups yet">Make a group below to see when everyone is free.</Empty>
          ) : (
            <ul className="-mx-2">
              {groups.map((g) => (
                <li key={g.id}>
                  <button
                    onClick={() => setPanel({ mode: "group", gid: g.id })}
                    className="ss-row flex w-full items-center gap-3 px-2 py-2 text-left"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm text-sm font-semibold text-[#111]" style={{ background: g.color }}>
                      {g.name.charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{g.name}</div>
                      <div className="text-xs text-muted">
                        {g.memberIds.length} member{g.memberIds.length === 1 ? "" : "s"}
                        {g.adminIds.includes(user.uid) ? ", you run it" : ""}
                      </div>
                    </div>
                    <div className="flex -space-x-2">
                      {g.memberIds.slice(0, 3).map((m) => (
                        <span key={m} className="flex rounded-full ring-2 ring-bg">
                          <Avatar name={people[m]?.displayName ?? "…"} photoURL={people[m]?.photoURL} uid={m} size={24} />
                        </span>
                      ))}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="New group">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
            className="space-y-2"
          >
            <input className="ss-input" placeholder="Group name, e.g. Climbing crew" value={name} onChange={(e) => setName(e.target.value)} aria-label="Group name" maxLength={60} data-quick="group" />
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Group color">
              {TYPE_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={c}
                  onClick={() => setColor(c)}
                  className={`h-6 w-6 rounded-full transition ${color === c ? "scale-110 ring-2 ring-text ring-offset-2 ring-offset-rail" : ""}`}
                  style={{ background: c }}
                />
              ))}
            </div>
            <Button type="submit" className="w-full" loading={creating} disabled={!name.trim()}>
              <Icon name="plus" size={16} /> Create group
            </Button>
          </form>
        </Section>
      </div>
    </div>
  );
}
