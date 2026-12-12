"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { subscribeRange, type RangeData } from "@/lib/firestore/items";
import { countsAsBusy, subscribeBusy, subscribeSharedEvents } from "@/lib/firestore/shared";
import { subscribeAccessFrom } from "@/lib/firestore/sharing";
import { subscribeSharedWithMe } from "@/lib/firestore/sharedEvents";
import { expandItems } from "@/lib/expand";
import { normalizeColor } from "@/lib/firestore/eventTypes";
import { monthsBetween } from "@/lib/dates";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useToast } from "@/components/providers/ToastProvider";
import type { BusyBlock, Item, Occurrence, SharedEvent, Visibility } from "@/lib/types";

export const DEFAULT_EVENT_COLOR = "#90A4AE";
const FRIEND_COLOR = "#7d8a93";
const EMPTY: RangeData = { items: [], exceptions: new Map() };
function emptyShared() {
  return { items: [] as Item[], exceptions: new Map() as RangeData["exceptions"], owners: {} as Record<string, { uid: string; name: string }> };
}

type FriendView = { level: Visibility; events?: SharedEvent[]; busy?: BusyBlock[] };

/**
 * Live occurrences for [start, end): my items, my groups' events and any friend overlays.
 * Only the visible window (+ look-back) is streamed, never the whole collection.
 * Friends are read from their pre-built shared copy for the level they granted me (SPEC §3.3),
 * never from their items.
 */
export function useOccurrences(start: Date, end: Date, opts: { friends?: string[]; notifyGroupChanges?: boolean } = {}) {
  const { user, profile } = useMe();
  const { typeMap, groups, groupMap } = useData();
  const toast = useToast();
  const [mine, setMine] = useState<RangeData>(EMPTY);
  const [mineReady, setMineReady] = useState(false);
  const [byGroup, setByGroup] = useState<Record<string, RangeData>>({});
  const [byFriend, setByFriend] = useState<Record<string, FriendView>>({});
  const [sharedMe, setSharedMe] = useState(emptyShared);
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

  // Events friends shared with me (a read-only mirror, SPEC: sharedEvents).
  useEffect(() => subscribeSharedWithMe(user.uid, setSharedMe), [user.uid]);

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
    for (const inst of expandItems(mine.items, mine.exceptions, s, e)) {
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
    for (const inst of expandItems(sharedMe.items, sharedMe.exceptions, s, e)) {
      const owner = sharedMe.owners[inst.series.id];
      out.push({
        key: `sh:${inst.series.id}:${inst.occurrenceKey ?? ""}`,
        item: inst.item,
        series: inst.series,
        start: inst.start,
        end: inst.end,
        occurrenceKey: inst.occurrenceKey,
        originalStart: inst.originalStart,
        owner: "friend",
        ownerId: owner?.uid ?? "",
        color: inst.item.color ? normalizeColor(inst.item.color) : "#4DB6AC",
        readOnly: true,
        free: false,
        sharedBy: owner?.name ?? "A friend",
      });
    }
    // Only friends that are selected right now (data for a deselected one may still be cached).
    const shown = new Set(friendIds ? friendIds.split(",") : []);
    for (const [fid, f] of Object.entries(byFriend)) {
      if (!shown.has(fid)) continue;
      const redacted = f.level === "full" ? undefined : f.level === "titles" ? "titles" : "busy";
      f.events?.forEach((ev, i) => {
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
        out.push({ key: `f:${fid}:${i}`, item, series: item, start: ev.s, end: ev.e, owner: "friend", ownerId: fid, color: FRIEND_COLOR, readOnly: true, free: ev.free, redacted });
      });
      f.busy?.forEach((b, i) => {
        if (b.e <= s || b.s >= e) return;
        const item: Item = { id: `busy-${fid}-${i}`, kind: "event", title: "Busy", start: b.s, end: b.e, allDay: false, timeZone: "", completed: false, exdates: [] };
        out.push({ key: `fb:${fid}:${i}`, item, series: item, start: b.s, end: b.e, owner: "friend", ownerId: fid, color: FRIEND_COLOR, readOnly: true, free: false, redacted: "busy" });
      });
    }
    return out.sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime());
  }, [mine, byGroup, byFriend, sharedMe, friendIds, typeMap, groupMap, startMs, endMs, user.uid]);

  return { occurrences, loading: !mineReady };
}
