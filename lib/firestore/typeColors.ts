// Event type name → colour, kept current by subscribeEventTypes. The phone copies
// the type's colour onto every event it saves, so writes here do the same.
const colors = new Map<string, string>();

export function setTypeColors(types: { id: string; color: string }[]): void {
  colors.clear();
  for (const t of types) colors.set(t.id, t.color);
}

export function typeColor(name: string | null | undefined): string | undefined {
  return name ? colors.get(name) : undefined;
}
