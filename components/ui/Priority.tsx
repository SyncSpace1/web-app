import { Icon } from "./Icon";

/** Priority 0–3 (none, low, medium, high), for events and to-dos alike. */
export const PRIORITY_COLORS = ["transparent", "#4CC9F0", "#FFB703", "#FF6B6B"];
export const PRIORITY_LABELS = ["None", "Low", "Medium", "High"];

/** A coloured flag with the priority's name. Nothing when there is no priority. */
export function PriorityTag({ priority }: { priority?: number }) {
  if (!priority || !PRIORITY_LABELS[priority]) return null;
  return (
    <span className="inline-flex items-center gap-0.5" style={{ color: `color-mix(in srgb, ${PRIORITY_COLORS[priority]} var(--vivid), var(--text))` }}>
      <Icon name="flag" size={10} />
      {PRIORITY_LABELS[priority]}
    </span>
  );
}

/** The flag alone, on a small dark badge so its colour reads on a tile of any colour. */
export function PriorityBadge({ priority, size = 10 }: { priority?: number; size?: number }) {
  if (!priority || !PRIORITY_LABELS[priority]) return null;
  const label = `${PRIORITY_LABELS[priority]} priority`;
  return (
    <span role="img" aria-label={label} title={label} className="flex shrink-0 rounded-[4px] bg-black/60 p-[2px]" style={{ color: PRIORITY_COLORS[priority] }}>
      <Icon name="flag" size={size} strokeWidth={3} />
    </span>
  );
}
