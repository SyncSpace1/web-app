"use client";
// What each friend is up to right now, in a few words, from the busy times they already share
// with me. Nothing is read that the heatmap wouldn't read for them.
import { useEffect, useMemo, useState } from "react";
import { addDays, fmtTime, startOfDay } from "@/lib/dates";
import type { BusyBlock } from "@/lib/types";
import { useMemberBusy } from "./useHeatmap";

export interface FriendStatus {
  text: string;
  /** Null when they don't share it. */
  free: boolean | null;
}

/** Shorter gaps than this between two events don't count as free. */
const GAP_MS = 5 * 60_000;

export function statusAt(blocks: BusyBlock[], now: Date): FriendStatus {
  const dayEnd = addDays(startOfDay(now), 1);
  const ahead = blocks.filter((b) => b.e > now && b.s < dayEnd).sort((a, b) => a.s.getTime() - b.s.getTime());
  if (!ahead.length || ahead[0].s > now) {
    return { free: true, text: ahead.length ? `Free until ${fmtTime(ahead[0].s)}` : "Free for the rest of today" };
  }
  let end = ahead[0].e;
  for (const b of ahead) if (b.s.getTime() - end.getTime() <= GAP_MS && b.e > end) end = b.e;
  return { free: false, text: end >= dayEnd ? "Busy for the rest of today" : `Busy until ${fmtTime(end)}` };
}

export function useFriendStatus(uids: string[]): Record<string, FriendStatus> {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const today = startOfDay(now).getTime();
  const key = uids.join(",");
  const people = useMemo(() => (key ? { memberIds: key.split(",") } : null), [key]);
  const busy = useMemberBusy(people, new Date(today), addDays(new Date(today), 1));
  return useMemo(
    () =>
      Object.fromEntries(
        Object.values(busy)
          .filter((b) => b.loaded)
          .map((b) => [b.uid, b.denied ? { free: null, text: "Not sharing with you" } : statusAt(b.blocks, now)]),
      ),
    [busy, now],
  );
}
