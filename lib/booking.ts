// Public booking page: strangers book a slot on my calendar without an account.
//
//   bookingPages/{slug}                 settings + my busy blocks (public read, owner write)
//   bookingPages/{slug}/slots/{startMs} one doc per held slot (public create-once, public read)
//   bookingPages/{slug}/requests/{startMs}  the guest's name/email/message (public create, owner read)
//
// A slot doc and its request doc share an id, and a slot can only be created once, so two people
// can't take the same time. The owner confirms a request, which puts it on the calendar.
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "./firebase";
import { addDays, localTimeZone, startOfDay, wallInZone, zonedToDate } from "./dates";
import { toDate } from "./firestore/convert";
import { fetchRange } from "./firestore/items";
import { expandItems } from "./expand";
import { setRebuildHook } from "./firestore/shared";

export interface DayHours {
  on: boolean;
  start: string; // "09:00"
  end: string; // "17:00"
}

export interface BookingPage {
  slug: string;
  ownerUid: string;
  ownerName: string;
  enabled: boolean;
  title: string;
  intro: string;
  durationMin: number;
  bufferMin: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  timeZone: string;
  /** Index 0 = Sunday … 6 = Saturday (same as Date.getDay()). */
  weekly: DayHours[];
  /** My busy time, published so the page never offers a taken slot. */
  busy: { s: Date; e: Date }[];
  busyUpdatedAt?: Date | null;
}

export interface BookingRequest {
  id: string;
  slug: string;
  name: string;
  email: string;
  message: string;
  start: Date;
  end: Date;
  status: "pending" | "confirmed" | "declined";
  createdAt?: Date | null;
}

export const DAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function defaultPage(ownerUid: string, ownerName: string, slug: string): BookingPage {
  return {
    slug,
    ownerUid,
    ownerName,
    enabled: true,
    title: "Book a time with me",
    intro: "Pick a time that suits you and tell me what it's about.",
    durationMin: 30,
    bufferMin: 0,
    minNoticeHours: 12,
    maxDaysAhead: 30,
    timeZone: localTimeZone(),
    weekly: Array.from({ length: 7 }, (_, d) => ({ on: d >= 1 && d <= 5, start: "09:00", end: "17:00" })),
    busy: [],
  };
}

export const cleanSlug = (raw: string) =>
  raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const pageRef = (slug: string) => doc(db(), "bookingPages", slug);

function pageFromDoc(slug: string, d: Record<string, unknown>): BookingPage {
  const base = defaultPage(String(d.ownerUid ?? ""), String(d.ownerName ?? ""), slug);
  const weekly = Array.isArray(d.weekly) && d.weekly.length === 7 ? (d.weekly as DayHours[]) : base.weekly;
  return {
    ...base,
    enabled: d.enabled !== false,
    title: typeof d.title === "string" ? d.title : base.title,
    intro: typeof d.intro === "string" ? d.intro : base.intro,
    durationMin: typeof d.durationMin === "number" ? d.durationMin : base.durationMin,
    bufferMin: typeof d.bufferMin === "number" ? d.bufferMin : 0,
    minNoticeHours: typeof d.minNoticeHours === "number" ? d.minNoticeHours : base.minNoticeHours,
    maxDaysAhead: typeof d.maxDaysAhead === "number" ? d.maxDaysAhead : base.maxDaysAhead,
    timeZone: typeof d.timeZone === "string" && d.timeZone ? d.timeZone : base.timeZone,
    weekly,
    busy: Array.isArray(d.busy)
      ? (d.busy as { s: unknown; e: unknown }[]).flatMap((b) => {
          const s = toDate(b.s);
          const e = toDate(b.e);
          return s && e ? [{ s, e }] : [];
        })
      : [],
    busyUpdatedAt: toDate(d.busyUpdatedAt),
  };
}

export async function getBookingPage(slug: string): Promise<BookingPage | null> {
  const s = await getDoc(pageRef(slug));
  return s.exists() ? pageFromDoc(slug, s.data()) : null;
}

export async function slugTaken(slug: string, myUid: string): Promise<boolean> {
  const s = await getDoc(pageRef(slug));
  return s.exists() && s.data().ownerUid !== myUid;
}

export async function findMyPage(uid: string): Promise<BookingPage | null> {
  const snap = await getDocs(query(collection(db(), "bookingPages"), where("ownerUid", "==", uid)));
  const d = snap.docs[0];
  return d ? pageFromDoc(d.id, d.data()) : null;
}

/** Saves the settings (not the busy blocks, which are published separately). */
export async function saveBookingPage(p: BookingPage): Promise<void> {
  await setDoc(
    pageRef(p.slug),
    {
      ownerUid: p.ownerUid,
      ownerName: p.ownerName,
      enabled: p.enabled,
      title: p.title,
      intro: p.intro,
      durationMin: p.durationMin,
      bufferMin: p.bufferMin,
      minNoticeHours: p.minNoticeHours,
      maxDaysAhead: p.maxDaysAhead,
      timeZone: p.timeZone,
      weekly: p.weekly,
    },
    { merge: true },
  );
  await publishBookingBusy(p);
}

// ---------- my busy time ----------

/** Merges overlapping blocks so the page doc stays small. */
function mergeBlocks(blocks: { s: Date; e: Date }[]): { s: Date; e: Date }[] {
  const sorted = [...blocks].sort((a, b) => a.s.getTime() - b.s.getTime());
  const out: { s: Date; e: Date }[] = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    if (last && b.s <= last.e) {
      if (b.e > last.e) last.e = b.e;
    } else out.push({ s: b.s, e: b.e });
  }
  return out;
}

/** Writes my current busy blocks (events that count as busy) onto my booking page. */
export async function publishBookingBusy(p: Pick<BookingPage, "slug" | "ownerUid" | "maxDaysAhead">): Promise<void> {
  const from = new Date();
  const to = addDays(startOfDay(from), p.maxDaysAhead + 2);
  const data = await fetchRange({ type: "user", uid: p.ownerUid }, from, to);
  const blocks = expandItems(data.items, data.exceptions, from, to)
    .filter((i) => i.item.kind === "event" && i.item.showAs !== "free" && !i.item.completed)
    .map((i) => ({ s: i.start, e: i.end }));
  const merged = mergeBlocks(blocks).slice(0, 700);
  await setDoc(
    pageRef(p.slug),
    { busy: merged.map((b) => ({ s: Timestamp.fromDate(b.s), e: Timestamp.fromDate(b.e) })), busyUpdatedAt: Timestamp.now() },
    { merge: true },
  );
}

let mySlug: { slug: string; uid: string; maxDaysAhead: number } | null = null;
/** Called by the app shell so changes to my calendar refresh the published busy time. */
export function setMyBookingPage(p: Pick<BookingPage, "slug" | "ownerUid" | "maxDaysAhead" | "enabled"> | null) {
  mySlug = p && p.enabled ? { slug: p.slug, uid: p.ownerUid, maxDaysAhead: p.maxDaysAhead } : null;
}
setRebuildHook((uid) => {
  if (mySlug && mySlug.uid === uid) {
    publishBookingBusy({ slug: mySlug.slug, ownerUid: mySlug.uid, maxDaysAhead: mySlug.maxDaysAhead }).catch((e) => console.warn("[SyncSpace] booking busy publish failed", e));
  }
});

// ---------- open slots ----------

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

export interface Slot {
  start: Date;
  end: Date;
}

/** Every slot a visitor may pick right now. `taken` are start times already held. */
export function openSlots(page: BookingPage, taken: { s: Date; e: Date }[], now = new Date()): Slot[] {
  const tz = page.timeZone;
  const earliest = now.getTime() + page.minNoticeHours * 3600_000;
  const latest = now.getTime() + page.maxDaysAhead * 86_400_000;
  const buf = page.bufferMin * 60_000;
  const blocked = [...page.busy, ...taken].map((b) => ({ s: b.s.getTime() - buf, e: b.e.getTime() + buf }));
  const today = wallInZone(now, tz); // the owner's calendar date today
  const out: Slot[] = [];
  for (let i = 0; i <= page.maxDaysAhead + 1; i++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const hours = page.weekly[day.getDay()];
    if (!hours?.on) continue;
    const winStart = toMin(hours.start);
    const winEnd = toMin(hours.end);
    for (let m = winStart; m + page.durationMin <= winEnd; m += page.durationMin) {
      const start = zonedToDate(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(m / 60), m % 60, 0, tz);
      const end = new Date(start.getTime() + page.durationMin * 60_000);
      if (start.getTime() < earliest || end.getTime() > latest) continue;
      if (blocked.some((b) => start.getTime() < b.e && end.getTime() > b.s)) continue;
      out.push({ start, end });
    }
  }
  return out;
}

/** Live list of held slots (so a slot someone just took disappears). */
export function subscribeTakenSlots(slug: string, cb: (slots: { s: Date; e: Date }[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db(), "bookingPages", slug, "slots"),
    (snap) =>
      cb(
        snap.docs.flatMap((d) => {
          const s = toDate(d.data().s);
          const e = toDate(d.data().e);
          return s && e ? [{ s, e }] : [];
        }),
      ),
    () => cb([]),
  );
}

export class SlotTakenError extends Error {
  constructor() {
    super("Someone just booked that time. Please pick another.");
  }
}

/** Public: holds the slot and leaves a request for the owner, atomically. */
export async function requestSlot(page: BookingPage, slot: Slot, guest: { name: string; email: string; message: string }): Promise<void> {
  const id = String(slot.start.getTime());
  const b = writeBatch(db());
  b.set(doc(db(), "bookingPages", page.slug, "slots", id), { s: Timestamp.fromDate(slot.start), e: Timestamp.fromDate(slot.end) });
  b.set(doc(db(), "bookingPages", page.slug, "requests", id), {
    name: guest.name.trim().slice(0, 100),
    email: guest.email.trim().slice(0, 200),
    message: guest.message.trim().slice(0, 1000),
    s: Timestamp.fromDate(slot.start),
    e: Timestamp.fromDate(slot.end),
    status: "pending",
    createdAt: Timestamp.now(),
  });
  try {
    await b.commit();
  } catch (e) {
    // A slot can only be created once, so a failed create means someone else got there first.
    if ((e as { code?: string }).code === "permission-denied") throw new SlotTakenError();
    throw e;
  }
}

// ---------- owner: requests ----------

export function subscribeRequests(slug: string, cb: (r: BookingRequest[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db(), "bookingPages", slug, "requests"),
    (snap) => {
      const list = snap.docs.flatMap((d): BookingRequest[] => {
        const x = d.data();
        const s = toDate(x.s);
        const e = toDate(x.e);
        if (!s || !e) return [];
        return [
          {
            id: d.id,
            slug,
            name: String(x.name ?? ""),
            email: String(x.email ?? ""),
            message: String(x.message ?? ""),
            start: s,
            end: e,
            status: x.status === "confirmed" || x.status === "declined" ? x.status : "pending",
            createdAt: toDate(x.createdAt),
          },
        ];
      });
      cb(list.sort((a, b) => a.start.getTime() - b.start.getTime()));
    },
    () => cb([]),
  );
}

export async function setRequestStatus(r: BookingRequest, status: "confirmed" | "declined"): Promise<void> {
  const b = writeBatch(db());
  b.update(doc(db(), "bookingPages", r.slug, "requests", r.id), { status });
  // Declining frees the time again.
  if (status === "declined") b.delete(doc(db(), "bookingPages", r.slug, "slots", r.id));
  await b.commit();
}

export async function removeRequest(r: BookingRequest): Promise<void> {
  await deleteDoc(doc(db(), "bookingPages", r.slug, "requests", r.id));
}

// ---------- links ----------

export function bookingUrl(slug: string, origin: string): string {
  return `${origin}/book/${slug}`;
}

export function embedSnippet(slug: string, origin: string): string {
  return `<button data-syncspace-book="${slug}">Book a time</button>\n<script src="${origin}/booking-widget.js" async></script>`;
}
