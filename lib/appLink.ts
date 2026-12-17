// The syncspace:// links push notifications carry (the phone's DeepLinks in
// flutter_app/lib/services/deep_links.dart reads the same ones).

export type AppLink =
  | { to: "event"; /** Group id, or "@shared" for an event shared between friends. */ scope: string; docId: string; day: Date }
  | { to: "group"; gid: string }
  | { to: "friends" }
  | { to: "invites" };

export function parseAppLink(link: string): AppLink | null {
  // Not `new URL`: browsers disagree on how to split unknown schemes.
  const m = /^syncspace:\/\/([a-z-]+)(?:\/([^?]*))?(?:\?(.*))?$/.exec(link);
  if (!m) return null;
  let id: string;
  try {
    id = decodeURIComponent(m[2] ?? "");
  } catch {
    return null;
  }
  switch (m[1]) {
    case "friends":
      return { to: "friends" };
    case "invites":
      return { to: "invites" };
    case "group":
      return id ? { to: "group", gid: id } : null;
    case "event": {
      // "<scope>_<doc id>"; imported events can have underscores in their own ids.
      const cut = id.indexOf("_");
      const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(new URLSearchParams(m[3] ?? "").get("day") ?? "");
      if (cut < 1 || cut === id.length - 1 || !day) return null;
      return { to: "event", scope: id.slice(0, cut), docId: id.slice(cut + 1), day: new Date(+day[1], +day[2] - 1, +day[3]) };
    }
    default:
      return null;
  }
}
