"use client";
// Public booking page: no account needed. Linked from (or embedded in) the owner's website.
import { use, useEffect, useMemo, useState } from "react";
import { getBookingPage, openSlots, requestSlot, SlotTakenError, subscribeTakenSlots, type BookingPage, type Slot } from "@/lib/booking";
import { dayKey, fmtDate, fmtTime, localTimeZone, parseDayKey, tzShortName } from "@/lib/dates";
import { Logo } from "@/components/brand/Logo";
import { Avatar, Button, Field } from "@/components/ui/ui";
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

  // The app locks body scrolling (the calendar scrolls its own panes), so the booking page
  // scrolls in its own full-height box, also when embedded in a pop-up on another site.
  const shell = (children: React.ReactNode) => (
    <div className="relative h-dvh overflow-y-auto overscroll-contain">
      {/* Slow-drifting glow behind the page. */}
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-24 -top-24 h-80 w-80 rounded-full bg-accent/25 blur-3xl" style={{ animation: "ss-blob 18s ease-in-out infinite" }} />
        <div className="absolute -bottom-32 -right-20 h-96 w-96 rounded-full bg-sky-400/15 blur-3xl" style={{ animation: "ss-blob 24s ease-in-out infinite reverse" }} />
      </div>
      <main className={`relative mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 ${embed ? "py-5" : "py-10"}`}>
        {!embed && (
          <div className="flex items-center gap-2 text-sm font-bold text-muted">
            <Logo size={26} /> SyncSpace
          </div>
        )}
        {children}
      </main>
    </div>
  );

  if (page === undefined)
    return shell(
      <div className="space-y-3">
        <div className="ss-skeleton h-24 rounded-[16px]" />
        <div className="ss-skeleton h-16" />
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
      <div className="ss-fade-in relative overflow-hidden rounded-[16px] border border-line bg-raised/70 p-8 text-center backdrop-blur">
        <span className="ss-pop mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-accent text-on-accent shadow-[0_0_40px_-4px_var(--accent)]">
          <Icon name="check" size={32} strokeWidth={3} />
        </span>
        <h1 className="mt-4 text-2xl font-black">Request sent</h1>
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-sm font-bold text-accent">
          <Icon name="calendar" size={14} />
          {fmtDate(slot.start, { weekday: "long", month: "long", day: "numeric" })} · {fmtTime(slot.start)} – {fmtTime(slot.end)}
        </p>
        <p className="mx-auto mt-3 max-w-sm text-sm text-muted">
          {page.ownerName || "The host"} will confirm by email at <b className="text-text">{form.email}</b>. The time is held for you until then.
        </p>
      </div>,
    );

  const tz = localTimeZone();
  const daySlots = activeDay ? byDay.get(activeDay)! : [];
  const parts: [string, Slot[]][] = (
    [
      ["Morning", daySlots.filter((s) => s.start.getHours() < 12)],
      ["Afternoon", daySlots.filter((s) => s.start.getHours() >= 12 && s.start.getHours() < 17)],
      ["Evening", daySlots.filter((s) => s.start.getHours() >= 17)],
    ] as [string, Slot[]][]
  ).filter(([, l]) => l.length);
  let n = 0; // running index for the staggered fade-in
  return shell(
    <>
      <header className="ss-fade-in relative overflow-hidden rounded-[16px] border border-line bg-raised/70 p-5 backdrop-blur">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-accent via-accent/50 to-transparent" />
        <div className="flex items-center gap-4">
          {page.ownerName && (
            <span className="shrink-0 rounded-full bg-gradient-to-br from-accent to-accent/20 p-[2px] shadow-[0_0_24px_-6px_var(--accent)]">
              <span className="flex rounded-full bg-bg p-[2px]">
                <Avatar name={page.ownerName} size={52} />
              </span>
            </span>
          )}
          <div className="min-w-0">
            <h1 className="text-2xl font-black leading-tight">{page.title}</h1>
            {page.ownerName && <p className="text-sm text-muted">with {page.ownerName}</p>}
          </div>
        </div>
        {page.intro && <p className="mt-3 text-sm">{page.intro}</p>}
        <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-2.5 py-1 text-accent">
            <Icon name="clock" size={13} /> {page.durationMin} min
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-container px-2.5 py-1 text-muted">
            <Icon name="globe" size={13} /> {tz.replace(/_/g, " ")} ({tzShortName(tz, new Date())})
          </span>
        </div>
      </header>

      {days.length === 0 ? (
        <div className="ss-card p-6 text-center text-sm text-muted">No times are available right now. Please check back soon.</div>
      ) : (
        <>
          <section className="space-y-2">
            <Step n={1}>Pick a day</Step>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 pt-1 [scrollbar-width:none]! [mask-image:linear-gradient(to_right,black_88%,transparent)]" role="tablist" aria-label="Pick a day">
              {days.map((k) => {
                const d = parseDayKey(k);
                const on = k === activeDay;
                const count = byDay.get(k)!.length;
                return (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={on}
                    onClick={() => {
                      setDay(k);
                      setSlot(null);
                    }}
                    className={`flex w-[68px] shrink-0 flex-col items-center rounded-[12px] border px-2 py-2.5 transition duration-200 ${
                      on
                        ? "-translate-y-0.5 border-transparent bg-gradient-to-b from-accent to-accent/70 text-on-accent shadow-[0_8px_24px_-8px_var(--accent)]"
                        : "border-line bg-raised/60 hover:-translate-y-0.5 hover:border-accent"
                    }`}
                  >
                    <span className={`text-[11px] font-bold uppercase ${on ? "opacity-80" : "text-muted"}`}>{fmtDate(d, { weekday: "short" })}</span>
                    <span className="text-2xl font-black leading-tight">{d.getDate()}</span>
                    <span className={`text-[10px] font-bold ${on ? "opacity-80" : "text-muted"}`}>{count} {count === 1 ? "time" : "times"}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-3">
            <Step n={2}>
              Pick a time
              {activeDay && <span className="font-semibold normal-case tracking-normal text-muted"> · {fmtDate(parseDayKey(activeDay), { weekday: "long", month: "long", day: "numeric" })}</span>}
            </Step>
            <div key={activeDay} className="space-y-3" role="group" aria-label="Pick a time">
              {parts.map(([label, list]) => (
                <div key={label}>
                  <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">{label}</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {list.map((s) => {
                      const on = pickedStillFree && slot!.start.getTime() === s.start.getTime();
                      return (
                        <button
                          key={s.start.getTime()}
                          aria-pressed={!!on}
                          onClick={() => setSlot(s)}
                          style={{ animationDelay: `${n++ * 18}ms` }}
                          className={`ss-fade-in rounded-[10px] border px-2 py-2 text-sm font-bold transition duration-200 ${
                            on
                              ? "border-transparent bg-accent text-on-accent shadow-[0_6px_20px_-6px_var(--accent)]"
                              : "border-line bg-raised/60 hover:-translate-y-0.5 hover:border-accent hover:text-accent"
                          }`}
                        >
                          {fmtTime(s.start)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {pickedStillFree && slot && (
            <section className="ss-fade-in space-y-2">
              <Step n={3}>Your details</Step>
              <form onSubmit={submit} className="space-y-3 rounded-[16px] border border-line bg-raised/70 p-4 backdrop-blur">
                <p className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-sm font-bold text-accent">
                  <Icon name="calendar" size={14} />
                  {fmtDate(slot.start, { weekday: "short", month: "short", day: "numeric" })} · {fmtTime(slot.start)} – {fmtTime(slot.end)}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Your name">
                    <input className={phoneInput} required maxLength={100} autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </Field>
                  <Field label="Email">
                    <input className={phoneInput} type="email" required maxLength={200} autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                  </Field>
                </div>
                <Field label="What would you like to talk about?">
                  <textarea className={`${phoneInput} min-h-[88px] resize-y`} maxLength={1000} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
                </Field>
                <Button type="submit" className="w-full" loading={state === "sending"}>
                  Request this time
                </Button>
              </form>
            </section>
          )}
        </>
      )}
      {error && <p className="rounded-[8px] bg-danger/15 p-3 text-sm font-bold text-danger">{error}</p>}
    </>,
  );
}

// iPhone Safari zooms into any field under 16px when it's tapped, which throws the embedded
// pop-up off screen; phones get 16px text in the form.
const phoneInput = "ss-input max-sm:text-[16px]!";

/** Numbered step heading: 1 · Pick a day, 2 · Pick a time, 3 · Your details. */
function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/20 text-[11px] text-accent">{n}</span>
      <span>{children}</span>
    </h2>
  );
}
