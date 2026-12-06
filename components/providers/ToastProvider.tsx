"use client";
import { createContext, useCallback, useContext, useRef, useState } from "react";

type Tone = "info" | "success" | "error";
interface Toast {
  id: number;
  title: string;
  body?: string;
  tone: Tone;
  action?: { label: string; run: () => void };
}
interface ToastCtx {
  toast: (title: string, opts?: { body?: string; tone?: Tone; action?: Toast["action"]; ms?: number }) => void;
}
const Ctx = createContext<ToastCtx>({ toast: () => {} });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback<ToastCtx["toast"]>(
    (title, opts = {}) => {
      const id = next.current++;
      setToasts((t) => [...t.slice(-3), { id, title, body: opts.body, tone: opts.tone ?? "info", action: opts.action }]);
      setTimeout(() => dismiss(id), opts.ms ?? (opts.tone === "error" ? 7000 : 4500));
    },
    [dismiss],
  );
  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className="ss-fade-in pointer-events-auto flex max-w-md items-start gap-3 rounded-[8px] border border-line bg-raised px-4 py-3 text-sm shadow-2xl shadow-black/40"
          >
            <span
              className="mt-1 h-2 w-2 shrink-0 rounded-full"
              style={{ background: t.tone === "error" ? "var(--danger)" : t.tone === "success" ? "#7BD389" : "var(--accent)" }}
            />
            <div className="min-w-0 flex-1">
              <div className="font-bold">{t.title}</div>
              {t.body && <div className="mt-0.5 text-muted">{t.body}</div>}
            </div>
            {t.action && (
              <button
                className="shrink-0 rounded-[8px] px-2 py-1 font-bold text-accent hover:bg-container"
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button aria-label="Dismiss" className="shrink-0 text-muted hover:text-text" onClick={() => dismiss(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx).toast;

/** Turns Firestore/permission errors into something friendly. */
export function errorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? "";
  if (code === "permission-denied") return "You don't have permission to do that.";
  if (code === "unavailable") return "You're offline. Changes will sync when you're back.";
  if (code === "failed-precondition") return "This needs a Firestore index that isn't deployed yet.";
  return (e as Error)?.message || "Something went wrong.";
}
