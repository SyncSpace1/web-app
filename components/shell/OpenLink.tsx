"use client";
// Opens what a tapped notification points to: from the service worker when a tab is already
// open, or from ?open=… when the tap opened a new one.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { useOccurrences } from "@/components/calendar/useOccurrences";
import { parseAppLink, type AppLink } from "@/lib/appLink";
import { addDays, sameDay, startOfDay, startOfMonth } from "@/lib/dates";

type EventLink = Extract<AppLink, { to: "event" }>;

/** How long to wait for the event to load before saying it isn't there. */
const GIVE_UP_MS = 8000;

/** Returns `open(link)` and the element that waits for a linked event to load. */
export function useOpenLink() {
  const { setPanel, setAnchor, view } = useCalendar();
  const [pending, setPending] = useState<EventLink | null>(null);

  const open = useCallback(
    (raw: string) => {
      const link = parseAppLink(raw);
      if (!link) return;
      if (link.to === "friends") setPanel({ mode: "friends" });
      else if (link.to === "invites") setPanel({ mode: "groups" });
      else if (link.to === "group") setPanel({ mode: "group", gid: link.gid });
      else {
        setAnchor(view === "month" ? startOfMonth(link.day) : startOfDay(link.day));
        setPending(link);
      }
    },
    [setPanel, setAnchor, view],
  );
  const done = useCallback(() => setPending(null), []);

  return { open, waiting: pending && <OpenEvent key={`${pending.scope}_${pending.docId}_${pending.day.getTime()}`} link={pending} onDone={done} /> };
}

function OpenEvent({ link, onDone }: { link: EventLink; onDone: () => void }) {
  const { setPanel } = useCalendar();
  const toast = useToast();
  // A day either side: the link's day is in the event's own time zone.
  const start = useMemo(() => addDays(link.day, -1), [link]);
  const end = useMemo(() => addDays(link.day, 2), [link]);
  const { occurrences } = useOccurrences(start, end);
  const prefix = link.scope === "@shared" ? `sh:${link.docId}:` : `g:${link.scope}:${link.docId}:`;

  const hits = occurrences.filter((o) => o.key.startsWith(prefix));
  const hit = hits.find((o) => sameDay(o.start, link.day)) ?? hits[0];
  useEffect(() => {
    if (!hit) return;
    setPanel({ mode: "details", occ: hit });
    onDone();
  }, [hit, setPanel, onDone]);

  useEffect(() => {
    const t = setTimeout(() => {
      toast("Couldn't open that event", { body: "It may have been moved or deleted." });
      onDone();
    }, GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [toast, onDone]);
  return null;
}
