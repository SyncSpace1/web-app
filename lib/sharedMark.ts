// Links between someone's published copy (users/{uid}/shared) and the events shared between
// friends it lists. No Firebase imports: used by the client and the MCP server alike.

/**
 * Marks who is in an event shared between friends, inside someone's published copy, without
 * writing their ids out: FNV-1a (32-bit, hex) of "sharedId:uid". The phone (sharedMark in
 * share_level.dart) and the MCP server compute the same value.
 */
export function sharedMark(sharedId: string, uid: string): string {
  let h = 0x811c9dc5;
  const s = `${sharedId}:${uid}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Drops, from a friend's published copy, events shared between friends that I was in but that
 * no longer exist for me (deleted, or I was taken out). Their copy is only rebuilt by their own
 * apps, so it can lag behind; [live] is every sharedEvents id I'm in right now.
 */
export function withoutStaleShared<T extends { sharedId?: string; with?: string[] }>(events: T[], me: string, live: Set<string>): T[] {
  return events.filter((e) => !e.sharedId || live.has(e.sharedId) || !e.with?.includes(sharedMark(e.sharedId, me)));
}
