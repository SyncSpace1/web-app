"use client";
// My public booking page and the requests people have sent through it.
import { fmtDate, fmtTime } from "@/lib/dates";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useMe } from "./AuthProvider";
import { useToast } from "./ToastProvider";
import { findMyPage, publishBookingBusy, setMyBookingPage, subscribeRequests, type BookingPage, type BookingRequest } from "@/lib/booking";

interface BookingState {
  page: BookingPage | null;
  loaded: boolean;
  setPage: (p: BookingPage | null) => void;
  requests: BookingRequest[];
  pending: number;
}

const Ctx = createContext<BookingState>({ page: null, loaded: false, setPage: () => {}, requests: [], pending: 0 });

export function BookingProvider({ children }: { children: React.ReactNode }) {
  const { user } = useMe();
  const toast = useToast();
  const [page, setPage] = useState<BookingPage | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [requests, setRequests] = useState<BookingRequest[]>([]);
  const slug = page?.slug ?? null;

  useEffect(() => {
    let alive = true;
    findMyPage(user.uid)
      .then((p) => {
        if (!alive) return;
        setPage(p);
        setLoaded(true);
        // Refresh my published busy time whenever the app opens.
        if (p?.enabled) publishBookingBusy(p).catch(() => {});
      })
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, [user.uid]);

  useEffect(() => {
    setMyBookingPage(page);
  }, [page]);

  useEffect(() => {
    if (!slug) return;
    let first = true;
    let known = new Set<string>();
    return subscribeRequests(slug, (list) => {
      setRequests(list);
      const fresh = list.filter((r) => r.status === "pending" && !known.has(r.id));
      if (!first) for (const r of fresh) toast("New booking request", { body: `${r.name} · ${fmtDate(r.start, { dateStyle: "medium" })} ${fmtTime(r.start)}` });
      known = new Set(list.map((r) => r.id));
      first = false;
    });
  }, [slug, toast]);

  const value = useMemo(
    () => ({ page, loaded, setPage, requests, pending: requests.filter((r) => r.status === "pending").length }),
    [page, loaded, requests],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useBooking = () => useContext(Ctx);
