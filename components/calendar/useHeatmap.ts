"use client";
// Group availability from members' busy copies: one doc per member per month (SPEC §3.3).
// Only events that count as busy are in those copies, so free events never darken the heatmap.
import { useEffect, useMemo, useState } from "react";
import { subscribeBusy } from "@/lib/firestore/shared";
import { subscribeAccessFrom } from "@/lib/firestore/sharing";
import { useMe } from "@/components/providers/AuthProvider";
import { monthsBetween } from "@/lib/dates";
import type { BusyBlock, Group } from "@/lib/types";

export interface MemberBusy {
  uid: string;
  blocks: BusyBlock[];
  /** Doesn't share free/busy with me (their access list gives me "none", or the read failed). */
  denied: boolean;
  loaded: boolean;
}

export const HEAT_SLOT_MIN = 30;

export function useMemberBusy(group: Pick<Group, "memberIds"> | null, start: Date, end: Date): Record<string, MemberBusy> {
  const { user } = useMe();
  const [state, setState] = useState<Record<string, MemberBusy>>({});
  const members = group?.memberIds.join(",") ?? "";
  const months = monthsBetween(start, end).join(",");

  useEffect(() => {
    const ids = members ? members.split(",") : [];
    const ms = months.split(",");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the group or window changes
    setState(Object.fromEntries(ids.map((uid) => [uid, { uid, blocks: [], denied: false, loaded: false }])));
    const unsubs = ids.map((uid) => {
      const read = () => subscribeBusy(uid, ms, (b) => setState((s) => ({ ...s, [uid]: { uid, blocks: b.blocks, denied: b.denied, loaded: true } })));
      if (uid === user.uid) return read();
      // Read a member's busy copy only while their access list lets me (SPEC §3.3).
      let inner: (() => void) | null = null;
      const off = subscribeAccessFrom(uid, user.uid, (level) => {
        inner?.();
        inner = null;
        if (level === "none") setState((s) => ({ ...s, [uid]: { uid, blocks: [], denied: true, loaded: true } }));
        else inner = read();
      });
      return () => {
        off();
        inner?.();
      };
    });
    return () => unsubs.forEach((u) => u());
  }, [members, months, user.uid]);

  return state;
}

export interface HeatSlot {
  start: Date;
  free: string[];
  total: number;
}

/** Free-member counts per 30-minute slot for one day. All members count equally. */
export function useHeatSlots(day: Date, busy: Record<string, MemberBusy>, included: string[]): HeatSlot[] {
  return useMemo(() => heatSlotsFor(day, busy, included), [day, busy, included]);
}

export function heatSlotsFor(day: Date, busy: Record<string, MemberBusy>, included: string[]): HeatSlot[] {
  const out: HeatSlot[] = [];
  const base = day.getTime();
  const perMember = included.map((uid) => ({ uid, blocks: (busy[uid]?.blocks ?? []).filter((b) => b.e.getTime() > base && b.s.getTime() < base + 86_400_000) }));
  for (let m = 0; m < 1440; m += HEAT_SLOT_MIN) {
    const s = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m);
    const e = new Date(s.getTime() + HEAT_SLOT_MIN * 60_000);
    const free = perMember.filter((pm) => !pm.blocks.some((b) => b.s < e && b.e > s)).map((pm) => pm.uid);
    out.push({ start: s, free, total: included.length });
  }
  return out;
}

export interface HeatSegment {
  /** Minutes from the day's midnight, as the grid draws them. */
  startMin: number;
  endMin: number;
  start: Date;
  free: string[];
  total: number;
}

/**
 * Who is free across one day, cut exactly at everyone's busy times: a block from 6:15 to 6:45
 * leaves 6:00–6:15 and 6:45–7:00 free (half-hour slots would have marked the whole hour busy).
 */
export function heatSegmentsFor(day: Date, busy: Record<string, MemberBusy>, included: string[]): HeatSegment[] {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  const wallMin = (t: number) => {
    if (t <= dayStart.getTime()) return 0;
    if (t >= dayEnd.getTime()) return 1440;
    const d = new Date(t);
    return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  };
  const perMember = included.map((uid) => ({
    uid,
    blocks: (busy[uid]?.blocks ?? []).filter((b) => b.e > dayStart && b.s < dayEnd).map((b) => ({ s: wallMin(b.s.getTime()), e: wallMin(b.e.getTime()) })),
  }));
  const cuts = [...new Set([0, 1440, ...perMember.flatMap((m) => m.blocks.flatMap((b) => [b.s, b.e]))])].sort((a, b) => a - b);
  const out: HeatSegment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s = cuts[i];
    const e = cuts[i + 1];
    if (e <= s) continue;
    const free = perMember.filter((m) => !m.blocks.some((b) => b.s < e && b.e > s)).map((m) => m.uid);
    const last = out[out.length - 1];
    // Neighbours with the same people free are one band.
    if (last && last.endMin === s && last.free.join() === free.join()) last.endMin = e;
    else out.push({ startMin: s, endMin: e, start: new Date(dayStart.getTime() + s * 60_000), free, total: included.length });
  }
  return out;
}

/** Best upcoming slots of `durationMin` within waking hours, ranked by how many members are free. */
export function bestSlots(days: Date[], busy: Record<string, MemberBusy>, included: string[], durationMin = 60, max = 5) {
  const need = Math.ceil(durationMin / HEAT_SLOT_MIN);
  const now = Date.now();
  const cands: { start: Date; end: Date; free: number; total: number }[] = [];
  for (const day of days) {
    const slots = heatSlotsFor(day, busy, included);
    for (let i = 16; i + need <= 44; i++) {
      // 08:00 – 22:00
      const start = slots[i].start;
      if (start.getTime() < now) continue;
      const end = new Date(start.getTime() + durationMin * 60_000);
      // Free for the whole window, by the exact busy times (as the shading shows them).
      const free = included.filter((uid) => !(busy[uid]?.blocks ?? []).some((b) => b.s < end && b.e > start)).length;
      cands.push({ start, end, free, total: included.length });
    }
  }
  cands.sort((a, b) => b.free - a.free || a.start.getTime() - b.start.getTime());
  const picked: typeof cands = [];
  for (const c of cands) {
    if (picked.length >= max) break;
    if (picked.some((p) => p.start < c.end && c.start < p.end)) continue;
    picked.push(c);
  }
  return picked.sort((a, b) => a.start.getTime() - b.start.getTime());
}
