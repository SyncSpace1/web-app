"use client";
import { TimeInput } from "@/components/ui/TimeInput";
import { useEffect, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useBooking } from "@/components/providers/BookingProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { bookingUrl, cleanSlug, DAY_LABELS, defaultPage, embedSnippet, removeRequest, saveBookingPage, setRequestStatus, slugTaken, type BookingPage, type BookingRequest } from "@/lib/booking";
import { createItem } from "@/lib/firestore/items";
import { fmtDate, fmtTime, localTimeZone, timeZoneList } from "@/lib/dates";
import { Button, Empty, Field, PanelHeader, Section, Toggle } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";

export function BookingsPanel() {
  const { user, profile } = useMe();
  const { page, loaded, setPage, requests } = useBooking();
  const { setPanelOpen, setPanel } = useCalendar();
  const toast = useToast();
  const { confirm } = useDialog();
  const [draft, setDraft] = useState<BookingPage | null>(null);
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- origin only exists in the browser
    setOrigin(location.origin);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- copy the saved page into the form
    setDraft(page);
  }, [page]);

  const fail = (e: unknown) => toast("That didn't work", { body: errorMessage(e), tone: "error" });
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`, { tone: "success" }));

  const create = async () => {
    const s = cleanSlug(slug);
    if (s.length < 3) return toast("Pick a link name with at least 3 letters or numbers", { tone: "error" });
    setBusy(true);
    try {
      if (await slugTaken(s, user.uid)) return toast("That link name is taken", { body: "Try another one.", tone: "error" });
      const p = defaultPage(user.uid, profile.displayName, s);
      await saveBookingPage(p);
      setPage(p);
      toast("Booking page is live", { tone: "success" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await saveBookingPage(draft);
      setPage(draft);
      toast("Saved", { tone: "success" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const confirmReq = async (r: BookingRequest) => {
    setBusy(true);
    try {
      await createItem(
        { type: "user", uid: user.uid },
        {
          kind: "event",
          title: `${r.name}: booking`,
          description: `Booked through your booking page.\n\n**Email:** ${r.email}${r.message ? `\n\n${r.message}` : ""}`,
          start: r.start,
          end: r.end,
          allDay: false,
          timeZone: localTimeZone(),
          exdates: [],
          createdBy: user.uid,
        },
      );
      await setRequestStatus(r, "confirmed");
      toast("Booked", { body: `${r.name} is on your calendar. Email them to confirm.`, tone: "success" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const decline = async (r: BookingRequest) => {
    if (!(await confirm(`Decline ${r.name}?`, { body: "The time becomes available again. Let them know by email.", confirmLabel: "Decline", danger: true }))) return;
    setBusy(true);
    try {
      await setRequestStatus(r, "declined");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const pending = requests.filter((r) => r.status === "pending");
  const upcoming = requests.filter((r) => r.status === "confirmed" && r.end > new Date());
  const upd = (patch: Partial<BookingPage>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const url = page ? bookingUrl(page.slug, origin) : "";
  const dirty = !!draft && !!page && JSON.stringify({ ...draft, busy: [] }) !== JSON.stringify({ ...page, busy: [] });

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Booking page" subtitle="Let anyone book time with you" onClose={() => setPanelOpen(false)} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {!loaded ? (
          <div className="space-y-2 p-4">
            <div className="ss-skeleton h-14" />
            <div className="ss-skeleton h-40" />
          </div>
        ) : !page || !draft ? (
          <Section title="Set up">
            <p className="mb-3 text-sm text-muted">
              Create a public page where visitors pick a free time and send you their name and email. It only ever shows when you&apos;re free, never what you&apos;re doing.
            </p>
            <Field label="Your link">
              <div className="flex items-center gap-1 rounded-sm bg-text/[0.07] focus-within:shadow-[0_0_0_2px_var(--accent)]">
                <span className="pl-3 text-xs text-muted">{origin.replace(/^https?:\/\//, "")}/book/</span>
                <input className="min-w-0 flex-1 bg-transparent py-2 pr-3 text-sm outline-none" placeholder="your-name" value={slug} onChange={(e) => setSlug(cleanSlug(e.target.value))} />
              </div>
            </Field>
            <Button className="mt-3 w-full" loading={busy} onClick={create}>
              Create my booking page
            </Button>
          </Section>
        ) : (
          <>
            <Section title={`Requests${pending.length ? ` · ${pending.length}` : ""}`}>
              {pending.length === 0 ? (
                <Empty icon="link" title="No new requests">Requests from your booking page show up here.</Empty>
              ) : (
                <ul className="space-y-2">
                  {pending.map((r) => (
                    <li key={r.id} className="ss-card ss-fade-in p-3">
                      <div className="text-sm font-semibold">{r.name}</div>
                      <div className="text-xs text-muted">
                        {fmtDate(r.start, { weekday: "short", month: "short", day: "numeric" })} · {fmtTime(r.start)} – {fmtTime(r.end)}
                      </div>
                      <a href={`mailto:${r.email}`} className="text-xs text-muted underline">
                        {r.email}
                      </a>
                      {r.message && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{r.message}</p>}
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" loading={busy} onClick={() => confirmReq(r)}>
                          <Icon name="check" size={13} /> Confirm
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => decline(r)}>
                          Decline
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {upcoming.length > 0 && (
                <div className="mt-3 space-y-1">
                  <div className="text-xs font-semibold text-muted">Confirmed</div>
                  {upcoming.map((r) => (
                    <div key={r.id} className="flex items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">
                        <b>{r.name}</b> · {fmtDate(r.start, { month: "short", day: "numeric" })} {fmtTime(r.start)}
                      </span>
                      <button className="text-xs font-semibold text-muted hover:text-danger" onClick={() => removeRequest(r).catch(fail)} aria-label={`Remove ${r.name}'s request`}>
                        Clear
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Share">
              <label className="mb-3 flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold">Accepting bookings</span>
                <Toggle checked={draft.enabled} onChange={(v) => upd({ enabled: v })} label="Accepting bookings" />
              </label>
              <div className="flex gap-2">
                <input readOnly className="ss-input !text-xs" value={url} aria-label="Booking link" onFocus={(e) => e.target.select()} />
                <Button variant="outline" size="sm" onClick={() => copy(url, "Link")}>
                  <Icon name="copy" size={13} /> Copy
                </Button>
              </div>
              <p className="mb-1 mt-3 text-xs text-muted">
                For your website, add this where your contact form is. The button opens the booking page in a pop-up:
              </p>
              <pre className="overflow-x-auto rounded-sm bg-bg p-2 text-2xs leading-relaxed">{embedSnippet(page.slug, origin)}</pre>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => copy(embedSnippet(page.slug, origin), "Code")}>
                <Icon name="copy" size={13} /> Copy code
              </Button>
            </Section>

            <Section title="Page">
              <div className="space-y-3">
                <Field label="Title">
                  <input className="ss-input" maxLength={80} value={draft.title} onChange={(e) => upd({ title: e.target.value })} />
                </Field>
                <Field label="Message to visitors">
                  <textarea className="ss-input min-h-[64px] resize-y" maxLength={400} value={draft.intro} onChange={(e) => upd({ intro: e.target.value })} />
                </Field>
              </div>
            </Section>

            <Section title="Availability">
              <div className="space-y-1.5">
                {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                  const h = draft.weekly[d];
                  const set = (patch: Partial<typeof h>) => upd({ weekly: draft.weekly.map((x, i) => (i === d ? { ...x, ...patch } : x)) });
                  return (
                    <div key={d} className="flex items-center gap-2 text-sm">
                      <Toggle checked={h.on} onChange={(v) => set({ on: v })} label={`${DAY_LABELS[d]} available`} />
                      <span className="w-12 font-semibold">{DAY_LABELS[d].slice(0, 3)}</span>
                      {h.on ? (
                        <>
                          <TimeInput className="w-24" value={hmToMin(h.start)} onChange={(m) => set({ start: minToHm(m) })} label={`${DAY_LABELS[d]} from`} />
                          <span className="text-muted">to</span>
                          <TimeInput className="w-24" value={hmToMin(h.end)} onChange={(m) => set({ end: minToHm(m) })} label={`${DAY_LABELS[d]} until`} />
                        </>
                      ) : (
                        <span className="text-xs text-muted">Unavailable</span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Field label="Length">
                  <select className="ss-input" value={draft.durationMin} onChange={(e) => upd({ durationMin: Number(e.target.value) })}>
                    {[15, 20, 30, 45, 60, 90, 120].map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Gap between">
                  <select className="ss-input" value={draft.bufferMin} onChange={(e) => upd({ bufferMin: Number(e.target.value) })}>
                    {[0, 5, 10, 15, 30, 60].map((m) => (
                      <option key={m} value={m}>
                        {m ? `${m} min` : "None"}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Notice needed">
                  <select className="ss-input" value={draft.minNoticeHours} onChange={(e) => upd({ minNoticeHours: Number(e.target.value) })}>
                    {[0, 1, 4, 12, 24, 48, 72].map((h) => (
                      <option key={h} value={h}>
                        {h ? `${h} h` : "None"}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Bookable up to">
                  <select className="ss-input" value={draft.maxDaysAhead} onChange={(e) => upd({ maxDaysAhead: Number(e.target.value) })}>
                    {[7, 14, 30, 60, 90].map((d) => (
                      <option key={d} value={d}>
                        {d} days ahead
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Your time zone" className="mt-3">
                <select className="ss-input" value={draft.timeZone} onChange={(e) => upd({ timeZone: e.target.value })}>
                  {timeZoneList(draft.timeZone).map((z) => (
                    <option key={z} value={z}>
                      {z.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="mt-2 text-xs text-muted">Times you&apos;re already busy are hidden automatically. Free events don&apos;t block booking.</p>
              <Button className="mt-3 w-full" loading={busy} disabled={!dirty} onClick={save}>
                Save changes
              </Button>
              <button className="mt-3 w-full text-center text-xs text-muted underline" onClick={() => setPanel({ mode: "tasks" })}>
                Back to to-dos
              </button>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}

const hmToMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const minToHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
