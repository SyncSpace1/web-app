// Shared by the drag preview and the drop handler, so what you see is what you get.
import { addDays, atMinutes, snapMinutes, startOfDay, minutesOfDay } from "@/lib/dates";
import { lengthMin } from "@/lib/completion";
import type { DragPayload, Hover } from "@/components/providers/DragProvider";

export interface DropRange {
  start: Date;
  end: Date;
  allDay: boolean;
}

export function dropRange(p: DragPayload, h: Hover): DropRange | null {
  if (!h || h.type === "tasks") return null;
  if (p.type === "resize") {
    if (h.type !== "slot") return null;
    const s = p.occ.start;
    const endMin = Math.max(snapMinutes(h.minutes), 15);
    let end = atMinutes(h.day, endMin);
    if (end.getTime() - s.getTime() < 15 * 60_000) end = new Date(s.getTime() + 15 * 60_000);
    return { start: s, end, allDay: false };
  }
  if (h.type === "allday") {
    if (p.type === "task") return { start: startOfDay(h.day), end: addDays(startOfDay(h.day), 1), allDay: true };
    const occ = p.occ;
    if (occ.item.allDay) {
      const days = Math.max(1, Math.round((occ.end.getTime() - occ.start.getTime()) / 86_400_000));
      const s = addDays(startOfDay(h.day), p.type === "month-move" ? -p.grabDayOffset : 0);
      return { start: s, end: addDays(s, days), allDay: true };
    }
    // The assistant's items always have a time of day.
    if (p.type === "month-move" || occ.owner === "agent") {
      // Keep the time of day, change the date.
      const s = atMinutes(addDays(h.day, p.type === "month-move" ? -p.grabDayOffset : 0), minutesOfDay(occ.start));
      return { start: s, end: new Date(s.getTime() + (occ.end.getTime() - occ.start.getTime())), allDay: false };
    }
    return { start: startOfDay(h.day), end: addDays(startOfDay(h.day), 1), allDay: true };
  }
  // Timed slot.
  if (p.type === "task") {
    const dur = lengthMin(p.task);
    const s = atMinutes(h.day, Math.min(snapMinutes(h.minutes - 7), 1440 - 15));
    return { start: s, end: new Date(s.getTime() + dur * 60_000), allDay: false };
  }
  const occ = p.occ;
  const durMs = occ.item.allDay ? 60 * 60_000 : occ.end.getTime() - occ.start.getTime();
  const grab = p.type === "move" ? p.grabOffsetMin : 0;
  const s = atMinutes(h.day, Math.max(0, Math.min(snapMinutes(h.minutes - grab), 1440 - 15)));
  return { start: s, end: new Date(s.getTime() + durMs), allDay: false };
}
