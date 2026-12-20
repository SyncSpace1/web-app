"use client";
// Signed-in data shared across the app: event types, friends, requests, groups, invites, tasks.
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useMe } from "./AuthProvider";
import { subscribeEventTypes } from "@/lib/firestore/eventTypes";
import { subscribeFriends, subscribeRequests } from "@/lib/firestore/friends";
import { subscribeMyGroups, subscribeMyInvites } from "@/lib/firestore/groups";
import { subscribeTasks, type RangeData } from "@/lib/firestore/items";
import { subscribeGroupSharing } from "@/lib/firestore/sharing";
import { subscribeAgentDone } from "@/lib/firestore/agent";
import type { EventType, Friend, FriendRequest, Group, GroupInvite, Item, Visibility } from "@/lib/types";

interface Data {
  eventTypes: EventType[];
  typeMap: Map<string, EventType>;
  friends: Friend[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  groups: Group[];
  groupMap: Map<string, Group>;
  invites: GroupInvite[];
  /** My sharing level per group (users/{uid}/groupSharing); missing = default. */
  groupLevels: Record<string, Visibility>;
  /** Items that wait for a tick (auto-complete off), and the changed days of the repeating ones. */
  tasks: Item[];
  taskExceptions: RangeData["exceptions"];
  /** Finished items of the assistant calendar, while it's on: they join my completed to-dos. */
  agentDone: Item[];
  loaded: { tasks: boolean; groups: boolean; friends: boolean };
}

const Ctx = createContext<Data | null>(null);
const NONE: Item[] = [];

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useMe();
  const uid = user.uid;
  const agentEnabled = profile.agentCalendar?.enabled === true;
  const [agentDone, setAgentDone] = useState<Item[]>([]);
  useEffect(() => {
    if (!agentEnabled) return;
    return subscribeAgentDone(uid, setAgentDone, (e) => console.warn("[SyncSpace] assistant to-dos query failed", e));
  }, [uid, agentEnabled]);
  const email = user.email ?? "";
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [incoming, setIncoming] = useState<FriendRequest[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequest[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [tasks, setTasks] = useState<Item[]>([]);
  const [taskExceptions, setTaskExceptions] = useState<RangeData["exceptions"]>(new Map());
  const [groupLevels, setGroupLevels] = useState<Record<string, Visibility>>({});
  const [loaded, setLoaded] = useState({ tasks: false, groups: false, friends: false });

  useEffect(() => {
    const subs = [
      subscribeEventTypes(uid, setEventTypes),
      subscribeFriends(uid, (f) => {
        setFriends(f);
        setLoaded((l) => ({ ...l, friends: true }));
      }),
      subscribeRequests(uid, (i, o) => {
        setIncoming(i);
        setOutgoing(o);
      }),
      subscribeMyGroups(
        uid,
        (g) => {
          setGroups(g);
          setLoaded((l) => ({ ...l, groups: true }));
        },
        () => setLoaded((l) => ({ ...l, groups: true })),
      ),
      subscribeMyInvites(uid, email, setInvites),
      subscribeGroupSharing(uid, setGroupLevels),
      subscribeTasks(
        uid,
        (t) => {
          setTasks(t.items);
          setTaskExceptions(t.exceptions);
          setLoaded((l) => ({ ...l, tasks: true }));
        },
        () => setLoaded((l) => ({ ...l, tasks: true })),
      ),
    ];
    return () => subs.forEach((u) => u());
  }, [uid, email]);

  const value = useMemo<Data>(
    () => ({
      eventTypes,
      typeMap: new Map(eventTypes.map((t) => [t.id, t])),
      friends,
      incoming,
      outgoing,
      groups,
      groupMap: new Map(groups.map((g) => [g.id, g])),
      invites,
      groupLevels,
      tasks,
      taskExceptions,
      agentDone: agentEnabled ? agentDone : NONE,
      loaded,
    }),
    [eventTypes, friends, incoming, outgoing, groups, invites, groupLevels, tasks, taskExceptions, agentDone, agentEnabled, loaded],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): Data {
  const v = useContext(Ctx);
  if (!v) throw new Error("useData outside DataProvider");
  return v;
}
