// "Preview as…" (SPEC §3.1): my calendar exactly as a friend or group sees it. Mirrors what
// rebuildSharedMonth puts in each level's shared copy, so the preview matches what they read.
import type { Item, Occurrence, Visibility } from "@/lib/types";

const PREVIEW_COLOR = "#7d8a93";

export function previewOccurrences(all: Occurrence[], level: Visibility): Occurrence[] {
  if (level === "none") return [];
  const out: Occurrence[] = [];
  for (const { item: full, ...o } of all) {
    // Subtasks aren't in any shared copy.
    const mine: Item = { ...full, subtasks: undefined, subtaskTicks: undefined };
    // Nobody else ever sees the assistant calendar.
    if (o.owner === "friend" || o.owner === "agent") continue;
    if (mine.kind === "task" && mine.completed) continue;
    // At the busy level, everything is a plain "Busy" block, and only if it counts as busy.
    if (level === "busy") {
      if (o.free) continue;
      const item: Item = { ...mine, title: "Busy", description: undefined, location: undefined, rrule: null, typeId: null };
      out.push({ ...o, key: `pv:${o.key}`, item, series: item, color: PREVIEW_COLOR, readOnly: true, owner: "friend", redacted: "busy" });
      continue;
    }
    const item: Item = level === "titles" ? { ...mine, description: undefined, location: undefined } : mine;
    out.push({ ...o, key: `pv:${o.key}`, item, series: { ...item, rrule: null }, readOnly: true, owner: "friend", alone: true, redacted: level === "titles" ? "titles" : undefined });
  }
  return out;
}
