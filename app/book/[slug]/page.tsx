"use client";
// Public booking page: no account needed. Linked from (or embedded in) the owner's website.
import { use, useEffect, useMemo, useState } from "react";
import { getBookingPage, openSlots, requestSlot, SlotTakenError, subscribeTakenSlots, type BookingPage, type Slot } from "@/lib/booking";
import { dayKey, fmtDate, fmtTime, localTimeZone, parseDayKey, tzShortName } from "@/lib/dates";
import { Logo } from "@/components/brand/Logo";
import { Button, Field } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";

export default function BookPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [embed, setEmbed] = useState(false);
  const [page, setPage] = useState<BookingPage | null | undefined>(undefined);
  const [taken, setTaken] = useState<{ s: Date; e: Date }[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [form, setForm] = useState({ name: "", email: "", message: "" });
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount
    setEmbed(new URLSearchParams(location.search).get("embed") === "1");
    let alive = true;
    getBookingPage(slug)
      .then((p) => alive && setPage(p))
      .catch(() => alive && setPage(null));
    const off = subscribeTakenSlots(slug, setTaken);
    return () => {
      alive = false;
      off();
    };
  }, [slug]);

  const slots = useMemo(() => (page && page.enabled ? openSlots(page, taken) : []), [page, taken]);
  const byDay = useMemo(() => {
    const m = new Map<string, Slot[]>();
    for (const s of slots) {
      const k = dayKey(s.start);
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return m;
  }, [slots]);
  const days = [...byDay.keys()];
  const activeDay = day && byDay.has(day) ? day : (days[0] ?? null);
  // Keep a picked time only while it is still free.
  const pickedStillFree = slot && slots.some((s) => s.start.getTime() === slot.start.getTime());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!page || !slot) return;
    if (!form.name.trim() || !/^\S+@\S+\.\S+$/.test(form.email.trim())) return setError("Please enter your name and a valid email.");
    setError("");
    setState("sending");
    try {
      await requestSlot(page, slot, form);
      setState("done");
    } catch (err) {
      setState("idle");
      setSlot(null);
      setError(err instanceof SlotTakenError ? err.message : "Couldn't send that. Please try again.");
    }
  };

  const shell = (children: React.ReactNode) => (
    <main className={`mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 ${embed ? "py-4" : "py-10"}`}>
      {!embed && (
        <div className="flex items-center gap-2 text-sm font-bold text-muted">
          <Logo size={26} /> SyncSpace
        </div>
      )}
      {children}
    </main>
  );

  if (page === undefined)
    return shell(
      <div className="space-y-3">
        <div className="ss-skeleton h-8 w-2/3" />
        <div className="ss-skeleton h-40" />
      </div>,
    );
  if (!page || !page.enabled)
    return shell(
      <div className="ss-card p-6 text-center">
        <h1 className="text-xl font-black">Booking isn&apos;t available</h1>
        <p className="mt-1 text-sm text-muted">This booking page doesn&apos;t exist or has been switched off.</p>
      </div>,
    );

  if (state === "done" && slot)
    return shell(
      <div className="ss-card space-y-3 p-6 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent/20 text-accent">
          <Icon name="check" size={26} strokeWidth={3} />
        </span>
        <h1 className="text-xl font-black">Request sent</h1>
        <p className="text-sm">
          {fmtDate(slot.start, { weekday: "long", month: "long", day: "numeric" })} · {fmtTime(slot.start)} – {fmtTime(slot.end)}
        </p>
        <p className="text-sm text-muted">
          {page.ownerName || "The host"} will confirm by email at <b>{form.email}</b>. The time is held for you until then.
        </p>
      </div>,
    );

  const tz = localTimeZone();
  return shell(
    <>
      <header>
        <h1 className="text-2xl font-black">{page.title}</h1>
        {page.ownerName && <p className="text-sm text-muted">with {page.ownerName}</p>}
        {page.intro && <p className="mt-2 text-sm">{page.intro}</p>}
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
          <Icon name="clock" size={13} /> {page.durationMin} min · times shown in {tz.replace(/_/g, " ")} ({tzShortName(tz, new Date())})
        </p>
      </header>

      {days.length === 0 ? (
        <div className="ss-card p-6 text-center text-sm text-muted">No times are available right now. Please check back soon.</div>
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Pick a day">
            {days.map((k) => {
              const d = parseDayKey(k);
              const on = k === activeDay;
              return (
                <button
                  key={k}
                  role="tab"
                  aria-selected={on}
                  onClick={() => {
                    setDay(k);
                    setSlot(null);
                  }}
                  className={`flex w-16 shrink-0 flex-col items-center rounded-[10px] border px-2 py-2 transition ${on ? "border-accent bg-accent/15 text-accent" : "border-line hover:border-accent"}`}
                >
                  <span className="text-[11px] font-bold uppercase text-muted">{fmtDate(d, { weekday: "short" })}</span>
                  <span className="text-xl font-black leading-tight">{d.getDate()}</span>
                  <span className="text-[11px] text-muted">{fmtDate(d, { month: "short" })}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Pick a time">
            {(activeDay ? byDay.get(activeDay)! : []).map((s) => {
              const on = pickedStillFree && slot!.start.getTime() === s.start.getTime();
              return (
                <button
                  key={s.start.getTime()}
                  aria-pressed={!!on}
                  onClick={() => setSlot(s)}
                  className={`rounded-[8px] border px-2 py-2 text-sm font-bold transition ${on ? "border-accent bg-accent text-on-accent" : "border-line hover:border-accent hover:text-accent"}`}
                >
                  {fmtTime(s.start)}
                </button>
              );
            })}
          </div>

          {pickedStillFree && slot && (
            <form onSubmit={submit} className="ss-card space-y-3 p-4">
              <p className="text-sm font-bold">
                {fmtDate(slot.start, { weekday: "long", month: "long", day: "numeric" })} · {fmtTime(slot.start)} – {fmtTime(slot.end)}
              </p>
              <Field label="Your name">
                <input className="ss-input" required maxLength={100} autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label="Email">
                <input className="ss-input" type="email" required maxLength={200} autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="What would you like to talk about?">
                <textarea className="ss-input min-h-[88px] resize-y" maxLength={1000} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
              </Field>
              <Button type="submit" className="w-full" loading={state === "sending"}>
                Request this time
              </Button>
            </form>
          )}
        </>
      )}
      {error && <p className="rounded-[8px] bg-danger/15 p-3 text-sm font-bold text-danger">{error}</p>}
    </>,
  );
}
