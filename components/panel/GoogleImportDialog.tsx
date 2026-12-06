"use client";
import { useEffect, useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { getGoogleCalendarToken, importGoogleCalendars, listGoogleCalendars, suggestedTypeName, type GoogleCalendar } from "@/lib/google";
import { Button } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";

type Step = "connect" | "pick" | "importing" | "done";

export function GoogleImportDialog({ onClose }: { onClose: () => void }) {
  const { user } = useMe();
  const toast = useToast();
  const [step, setStep] = useState<Step>("connect");
  const [token, setToken] = useState<string | null>(null);
  const [cals, setCals] = useState<GoogleCalendar[]>([]);
  const [picked, setPicked] = useState<Record<string, { on: boolean; name: string }>>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<{ events: number; removed: number } | null>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && step !== "importing" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose, step]);

  const connect = async () => {
    setBusy(true);
    try {
      const t = await getGoogleCalendarToken(user);
      const list = await listGoogleCalendars(t);
      setToken(t);
      setCals(list);
      setPicked(Object.fromEntries(list.map((c) => [c.id, { on: c.primary || c.selected, name: suggestedTypeName(c) }])));
      setStep("pick");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") toast("Couldn't connect to Google", { body: errorMessage(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!token) return;
    const selections = cals.filter((c) => picked[c.id]?.on).map((c) => ({ calendar: c, typeName: picked[c.id].name.trim() || "Personal" }));
    if (!selections.length) return;
    setStep("importing");
    try {
      const r = await importGoogleCalendars(user.uid, token, selections, setProgress);
      setResult(r);
      setStep("done");
    } catch (e) {
      toast("Import failed", { body: errorMessage(e), tone: "error" });
      setStep("pick");
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 p-4" onMouseDown={() => step !== "importing" && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Import from Google Calendar" className="ss-fade-in flex max-h-[85vh] w-full max-w-md flex-col rounded-[8px] border border-line bg-raised shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-5 py-4">
          <Icon name="google" />
          <h2 className="flex-1 text-base font-extrabold">Import from Google Calendar</h2>
          {step !== "importing" && (
            <button aria-label="Close" onClick={onClose} className="text-muted hover:text-text">
              <Icon name="close" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm">
          {step === "connect" && (
            <div className="space-y-3">
              <p>Bring your Google events into SyncSpace so friends and groups see when you&apos;re busy.</p>
              <ul className="list-disc space-y-1 pl-5 text-muted">
                <li>One-way: SyncSpace never changes your Google Calendar.</li>
                <li>Imported events are read-only here. Edit them in Google.</li>
                <li>Imports the past 12 months and the next 12 months. Run it again any time to refresh.</li>
              </ul>
            </div>
          )}
          {step === "pick" && (
            <div className="space-y-2">
              <p className="text-muted">Pick calendars and name the event type each one becomes.</p>
              {cals.map((c) => (
                <div key={c.id} className="flex items-center gap-2 rounded-[8px] bg-bg p-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--accent)]"
                    checked={!!picked[c.id]?.on}
                    onChange={(e) => setPicked((p) => ({ ...p, [c.id]: { ...p[c.id], on: e.target.checked } }))}
                    aria-label={`Import ${c.summary}`}
                  />
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: c.backgroundColor ?? "#90A4AE" }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs text-muted" title={c.summary}>
                      {c.summary}
                      {c.primary ? " (primary)" : ""}
                    </div>
                    <input
                      className="ss-input !py-1 !text-sm"
                      value={picked[c.id]?.name ?? ""}
                      onChange={(e) => setPicked((p) => ({ ...p, [c.id]: { ...p[c.id], name: e.target.value } }))}
                      disabled={!picked[c.id]?.on}
                      aria-label="Event type name"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
          {step === "importing" && (
            <div className="flex items-center gap-3 py-6">
              <span className="ss-spinner" />
              <span>{progress || "Importing…"}</span>
            </div>
          )}
          {step === "done" && result && (
            <div className="py-4 text-center">
              <div className="text-3xl">🎉</div>
              <p className="mt-2 font-bold">Imported {result.events} events.</p>
              {result.removed > 0 && <p className="text-muted">Removed {result.removed} that were deleted in Google.</p>}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          {step === "connect" && (
            <Button onClick={connect} loading={busy}>
              Connect Google
            </Button>
          )}
          {step === "pick" && (
            <Button onClick={run} disabled={!cals.some((c) => picked[c.id]?.on)}>
              Import
            </Button>
          )}
          {step === "done" && <Button onClick={onClose}>Done</Button>}
        </div>
      </div>
    </div>
  );
}
