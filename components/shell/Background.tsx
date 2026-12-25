"use client";
// Background services while signed in: event reminders, in-app alerts for social events,
// FCM foreground messages, and keeping my shared copies and access list (SPEC §3.3) current.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useOccurrences } from "@/components/calendar/useOccurrences";
import { scheduleSharedRebuild, watchSharedForRebuild } from "@/lib/firestore/shared";
import { syncAccess } from "@/lib/firestore/sharing";
import { addMonths, fmtTime, monthKey } from "@/lib/dates";
import type { Occurrence } from "@/lib/types";
import { useOpenLink } from "./OpenLink";
import { isTicked, subtaskTimes } from "@/lib/subtasks";
import { onForegroundMessage, showLocalNotification, touchDevice } from "@/lib/notifications";

const HORIZON_MS = 36 * 3600_000;

export function Background() {
  const { user, profile } = useMe();
  const { incoming, invites, friends, groups, groupLevels, eventTypes, loaded } = useData();
  const { setPanel } = useCalendar();
  const toast = useToast();

  // Window for reminders: now → +36h, re-anchored every hour.
  const [anchor, setAnchor] = useState(() => Math.floor(Date.now() / 3600_000) * 3600_000);
  useEffect(() => {
    const t = setInterval(() => setAnchor(Math.floor(Date.now() / 3600_000) * 3600_000), 10 * 60_000);
    return () => clearInterval(t);
  }, []);
  const start = useMemo(() => new Date(anchor), [anchor]);
  const end = useMemo(() => new Date(anchor + HORIZON_MS), [anchor]);
  const { occurrences } = useOccurrences(start, end);
  const fired = useRef(new Set<string>());

  useEffect(() => {
    const { reminders, subtasks } = profile.notificationPrefs;
    if (!reminders && !subtasks) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const now = Date.now();
    const remind = (id: string, at: number, title: string, body: string, o: Occurrence) => {
      if (at < now - 60_000 || at > now + HORIZON_MS || fired.current.has(id)) return;
      timers.push(
        setTimeout(() => {
          fired.current.add(id);
          toast(title, { body, action: { label: "Open", run: () => setPanel({ mode: "details", occ: o }) }, ms: 12000 });
          showLocalNotification(title, body);
        }, Math.max(0, at - now)),
      );
    };
    for (const o of occurrences) {
      if (o.owner === "friend" || o.item.completed) continue;
      for (const s of (subtasks && o.item.subtasks) || []) {
        const at = subtaskTimes(o, s)?.start;
        if (at && !isTicked(o, s.id)) remind(`${o.key}/${s.id}@${at.getTime()}`, at.getTime(), s.title, `Starting now · ${fmtTime(at)} · ${o.item.title}`, o);
      }
      if (!reminders || o.item.allDay) continue;
      const mins = o.item.reminders ?? [profile.defaultReminderMin];
      for (const m of mins) {
        const at = o.start.getTime() - m * 60_000;
        remind(`${o.key}@${at}`, at, o.item.title, m === 0 ? `Starting now · ${fmtTime(o.start)}` : `In ${m} min · ${fmtTime(o.start)}`, o);
      }
    }
    return () => timers.forEach(clearTimeout);
  }, [occurrences, profile.notificationPrefs, profile.defaultReminderMin, toast, setPanel]);

  // New friend requests / group invites while the tab is open.
  const seenReq = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(incoming.map((r) => r.id));
    if (seenReq.current && profile.notificationPrefs.friendRequests) {
      for (const r of incoming)
        if (!seenReq.current.has(r.id)) {
          toast("New friend request", { body: `${r.fromName ?? "Someone"} wants to be friends`, action: { label: "View", run: () => setPanel({ mode: "friends" }) } });
          showLocalNotification("New friend request", `${r.fromName ?? "Someone"} wants to be friends`);
        }
    }
    seenReq.current = ids;
  }, [incoming, profile.notificationPrefs.friendRequests, toast, setPanel]);

  const seenInv = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(invites.map((r) => r.id));
    if (seenInv.current && profile.notificationPrefs.groupInvites) {
      for (const i of invites)
        if (!seenInv.current.has(i.id)) {
          toast("Group invite", { body: `You're invited to ${i.groupName ?? "a group"}`, action: { label: "View", run: () => setPanel({ mode: "groups" }) } });
          showLocalNotification("Group invite", `You're invited to ${i.groupName ?? "a group"}`);
        }
    }
    seenInv.current = ids;
  }, [invites, profile.notificationPrefs.groupInvites, toast, setPanel]);

  const { open, waiting } = useOpenLink();
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // Push messages that arrive while the tab is focused.
  useEffect(() => {
    let off = () => {};
    onForegroundMessage((title, body, link) =>
      toast(title, { body, action: link ? { label: "Open", run: () => openRef.current(link) } : undefined }),
    ).then((u) => (off = u));
    touchDevice(user.uid);
    return () => off();
  }, [user.uid, toast]);

  // Tapped notifications: handed over by the service worker, or in the address of a new tab.
  useEffect(() => {
    const link = new URLSearchParams(location.search).get("open");
    if (link) {
      history.replaceState(null, "", location.pathname);
      openRef.current(link);
    }
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "syncspace-open" && typeof e.data.link === "string") openRef.current(e.data.link);
    };
    sw.addEventListener("message", onMessage);
    sw.startMessages();
    return () => sw.removeEventListener("message", onMessage);
  }, []);

  // Keep my shared copies fresh (picks up group events and imports made elsewhere).
  useEffect(() => {
    const now = new Date();
    scheduleSharedRebuild(user.uid, [monthKey(now), monthKey(addMonths(now, 1)), monthKey(addMonths(now, 2))]);
  }, [user.uid]);

  // A friend added, moved or deleted an event I'm in: my copy lists it too, so rebuild it.
  useEffect(() => watchSharedForRebuild(user.uid), [user.uid]);

  // "Counts as busy" changed on an event type: every busy copy in reach may change.
  const busySig = eventTypes.map((t) => `${t.id}:${t.countsAsBusy ? 1 : 0}`).sort().join(",");
  const lastBusySig = useRef<string | null>(null);
  useEffect(() => {
    if (!eventTypes.length) return;
    const prev = lastBusySig.current;
    lastBusySig.current = busySig;
    if (prev === null || prev === busySig) return;
    const now = new Date();
    scheduleSharedRebuild(user.uid, Array.from({ length: 14 }, (_, i) => monthKey(addMonths(now, i - 1))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busySig, user.uid]);

  // Recompute who can see what whenever sharing settings, friendships or group memberships change.
  const accessSig = JSON.stringify([
    profile.defaultVisibility,
    friends.map((f) => [f.uid, f.visibility ?? ""]).sort(),
    groups.map((g) => [g.id, [...g.memberIds].sort()]).sort(),
    Object.entries(groupLevels).sort(),
  ]);
  useEffect(() => {
    if (!loaded.friends || !loaded.groups) return;
    const t = setTimeout(() => {
      syncAccess(user.uid, { defaultLevel: profile.defaultVisibility, friends, groups, groupLevels }).catch((e) =>
        console.warn("[SyncSpace] access list sync failed", e),
      );
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- accessSig captures the inputs
  }, [accessSig, loaded.friends, loaded.groups, user.uid]);

  return waiting;
}
