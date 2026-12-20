"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { subscribeRange, type RangeData } from "@/lib/firestore/items";
import { countsAsBusy, subscribeBusy, subscribeSharedEvents, withoutStaleShared } from "@/lib/firestore/shared";
import { subscribeAccessFrom } from "@/lib/firestore/sharing";
import { subscribeShared } from "@/lib/firestore/sharedEvents";
import { subscribeAgentRange } from "@/lib/firestore/agent";
import { expandItems } from "@/lib/expand";
import { normalizeColor } from "@/lib/firestore/eventTypes";
import { monthsBetween } from "@/lib/dates";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useToast } from "@/components/providers/ToastProvider";
import type { BusyBlock, Item, Occurrence, SharedEvent, Visibility } from "@/lib/types";

export const DEFAULT_EVENT_COLOR = "#90A4AE";
/** A friend's busy blocks, which have no colour of their own. */
const FRIEND_COLOR = "#7d8a93";
/** Shared events when I haven't picked a colour for the friend. */
export const SHARED_COLOR = "#4DB6AC";
const EMPTY: RangeData = { items: [], exceptions: new Map() };

type FriendView = { level: Visibility; events?: SharedEvent[]; busy?: BusyBlock[] };

/**
 * Live occurrences for [start, end): my items, my groups' events and any friend overlays.
 * Only the visible window (+ look-back) is streamed, never the whole collection.
 * Friends are read from their pre-built shared copy for the level they granted me (SPEC §3.3),
 * never from their items.
 */
export function useOccurrences(start: Date, end: Date, opts: { friends?: string[]; notifyGroupChanges?: boolean; agent?: boolean } = {}) {
  const { user, profile } = useMe();
  const { typeMap, groups, groupMap } = useData();
  const toast = useToast();
  const [mine, setMine] = useState<RangeData>(EMPTY);
  const [mineReady, setMineReady] = useState(false);
  const [byGroup, setByGroup] = useState<Record<string, RangeData>>({});
  const [byFriend, setByFriend] = useState<Record<string, FriendView>>({});
  const [shared, setShared] = useState<RangeData>(EMPTY);
  const [sharedReady, setSharedReady] = useState(false);
  const [agent, setAgent] = useState<Item[]>([]);
  // The assistant calendar, when it's on and shown (Settings, or its chip above the calendar). Only
  // the calendar view asks for it: it never reaches reminders or anything else built on this hook.
  const showAgent = !!opts.agent && !!profile.agentCalendar?.enabled && profile.agentCalendar.visible;
  const startMs = start.getTime();
  const endMs = end.getTime();
  const groupIds = groups.map((g) => g.id).join(",");
  const friendIds = (opts.friends ?? []).join(",");
  const seenGroupItems = useRef<Map<string, Set<string>>>(new Map());

  useEffect(() => {
     
    setMineReady(false);
    return subscribeRange(
      { type: "user", uid: user.uid },
      new Date(startMs),
      new Date(endMs),
      (d) => {
        setMine(d);
        setMineReady(true);
      },
      (e) => console.warn("[SyncSpace] items query failed", e),
    );
  }, [user.uid, startMs, endMs]);

  useEffect(() => {
    if (!showAgent) return;
    return subscribeAgentRange(user.uid, new Date(startMs), new Date(endMs), setAgent, (e) => console.warn("[SyncSpace] assistant calendar query failed", e));
  }, [showAgent, user.uid, startMs, endMs]);

  // Events shared between friends: I can edit them, like a group's events.
  useEffect(
    () =>
      subscribeShared(user.uid, (d) => {
        setShared(d);
        setSharedReady(true);
      }),
    [user.uid],
  );

  useEffect(() => {
    const ids = groupIds ? groupIds.split(",") : [];
    const unsubs = ids.map((gid) =>
      subscribeRange({ type: "group", gid }, new Date(startMs), new Date(endMs), (d) => {
        setByGroup((m) => ({ ...m, [gid]: d }));
        if (!opts.notifyGroupChanges) return;
        // In-app toast for new events other members add while the tab is open.
        const prev = seenGroupItems.current.get(gid);
        const ids = new Set(d.items.map((i) => i.id));
        if (prev && profile.notificationPrefs.groupEvents) {
          for (const it of d.items) {
            if (!prev.has(it.id) && it.createdBy && it.createdBy !== user.uid) {
              toast(`New event in ${groupMap.get(gid)?.name ?? "a group"}`, { body: it.title });
            }
          }
        }
        seenGroupItems.current.set(gid, ids);
      }),
    );
    return () => {
      unsubs.forEach((u) => u());
      setByGroup((m) => Object.fromEntries(Object.entries(m).filter(([k]) => ids.includes(k))));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupIds, startMs, endMs]);

  useEffect(() => {
    const ids = friendIds ? friendIds.split(",") : [];
    const months = monthsBetween(new Date(startMs), new Date(endMs));
    const unsubs: (() => void)[] = [];
    for (const fid of ids) {
      let inner: (() => void) | null = null;
      // The access doc says which copy I may read; follow it live so level changes apply at once.
      const offAccess = subscribeAccessFrom(fid, user.uid, (level) => {
        inner?.();
        inner = null;
        if (level === "titles" || level === "full") {
          inner = subscribeSharedEvents(fid, level, months, (events) => setByFriend((m) => ({ ...m, [fid]: { level, events } })));
        } else if (level === "busy") {
          inner = subscribeBusy(fid, months, (b) => setByFriend((m) => ({ ...m, [fid]: { level, busy: b.blocks } })));
        } else {
          setByFriend((m) => ({ ...m, [fid]: { level: "none" } }));
        }
      });
      unsubs.push(() => {
        offAccess();
        inner?.();
      });
    }
    return () => {
      unsubs.forEach((u) => u());
      setByFriend((m) => Object.fromEntries(Object.entries(m).filter(([k]) => ids.includes(k))));
    };
  }, [friendIds, user.uid, startMs, endMs]);

  const occurrences = useMemo(() => {
    const s = new Date(startMs);
    const e = new Date(endMs);
    const out: Occurrence[] = [];
    const typeBusy = new Map([...typeMap.values()].map((t) => [t.id, t.countsAsBusy]));
    // Events once "shared" by copying (sharedWith on my own event) now live in sharedEvents only.
    const personal = mine.items.filter((i) => !i.sharedWith?.length);
    for (const inst of expandItems(personal, mine.exceptions, s, e)) {
      out.push({
        key: `me:${inst.item.id}:${inst.occurrenceKey ?? ""}`,
        item: inst.item,
        series: inst.series,
        start: inst.start,
        end: inst.end,
        occurrenceKey: inst.occurrenceKey,
        originalStart: inst.originalStart,
        owner: "me",
        ownerId: user.uid,
        color: (inst.item.typeId && typeMap.get(inst.item.typeId)?.color) || (inst.item.color ? normalizeColor(inst.item.color) : DEFAULT_EVENT_COLOR),
        readOnly: inst.item.source?.provider === "google",
        free: !countsAsBusy(inst.item, typeBusy),
      });
    }
    for (const [gid, data] of Object.entries(byGroup)) {
      const g = groupMap.get(gid);
      if (!g) continue;
      for (const inst of expandItems(data.items, data.exceptions, s, e)) {
        out.push({
          key: `g:${gid}:${inst.item.id}:${inst.occurrenceKey ?? ""}`,
          item: { ...inst.item, groupId: gid },
          series: { ...inst.series, groupId: gid },
          start: inst.start,
          end: inst.end,
          occurrenceKey: inst.occurrenceKey,
          originalStart: inst.originalStart,
          owner: "group",
          ownerId: gid,
          color: g.color,
          readOnly: false,
          free: inst.item.showAs === "free",
        });
      }
    }
    for (const inst of expandItems(shared.items, shared.exceptions, s, e)) {
      const it = inst.series;
      const mineOwned = it.sharedOwner === user.uid;
      // The colour is the friend I share it with: the owner, or (when it's mine) the first friend in it.
      const other = mineOwned ? (it.participants ?? []).find((p) => p !== user.uid) : it.sharedOwner;
      out.push({
        key: `sh:${it.id}:${inst.occurrenceKey ?? ""}`,
        item: inst.item,
        series: inst.series,
        start: inst.start,
        end: inst.end,
        occurrenceKey: inst.occurrenceKey,
        originalStart: inst.originalStart,
        owner: "shared",
        ownerId: it.sharedOwner ?? "",
        color: (other && profile.friendColors?.[other] && normalizeColor(profile.friendColors[other])) || SHARED_COLOR,
        readOnly: false,
        free: inst.item.showAs === "free",
        sharedBy: mineOwned ? undefined : (it.sharedOwnerName ?? "A friend"),
        participants: it.participants,
      });
    }
    // The assistant's notes: never repeating, opened in their own panel, not dragged around.
    for (const inst of showAgent ? expandItems(agent, new Map(), s, e) : []) {
      out.push({
        key: `a:${inst.item.id}`,
        item: inst.item,
        series: inst.series,
        start: inst.start,
        end: inst.end,
        owner: "agent",
        ownerId: user.uid,
        color: (inst.item.typeId && typeMap.get(inst.item.typeId)?.color) || (inst.item.color ? normalizeColor(inst.item.color) : DEFAULT_EVENT_COLOR),
        readOnly: true,
        free: false,
      });
    }
    // Only friends that are selected right now (data for a deselected one may still be cached).
    const shown = new Set(friendIds ? friendIds.split(",") : []);
    // Their copy can still list a shared event I was in that has since been deleted.
    const live = new Set(shared.items.map((i) => i.id));
    for (const [fid, f] of Object.entries(byFriend)) {
      if (!shown.has(fid)) continue;
      const redacted = f.level === "full" ? undefined : f.level === "titles" ? "titles" : "busy";
      const events = f.events && sharedReady ? withoutStaleShared(f.events, user.uid, live) : f.events;
      events?.forEach((ev, i) => {
        if (ev.e <= s || ev.s >= e) return;
        const item: Item = {
          id: `shared-${fid}-${i}`,
          kind: "event",
          title: ev.title,
          description: ev.description,
          location: ev.location,
          start: ev.s,
          end: ev.e,
          allDay: ev.allDay,
          timeZone: "",
          completed: false,
          exdates: [],
        };
        out.push({ key: `f:${fid}:${i}`, item, series: item, start: ev.s, end: ev.e, owner: "friend", ownerId: fid, color: ev.color ?? DEFAULT_EVENT_COLOR, readOnly: true, free: ev.free, redacted });
      });
      f.busy?.forEach((b, i) => {
        if (b.e <= s || b.s >= e) return;
        const item: Item = { id: `busy-${fid}-${i}`, kind: "event", title: "Busy", start: b.s, end: b.e, allDay: false, timeZone: "", completed: false, exdates: [] };
        out.push({ key: `fb:${fid}:${i}`, item, series: item, start: b.s, end: b.e, owner: "friend", ownerId: fid, color: FRIEND_COLOR, readOnly: true, free: false, redacted: "busy" });
      });
    }
    return out.sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime());
  }, [mine, byGroup, byFriend, shared, sharedReady, agent, showAgent, profile.friendColors, friendIds, typeMap, groupMap, startMs, endMs, user.uid]);

  return { occurrences, loading: !mineReady };
}
