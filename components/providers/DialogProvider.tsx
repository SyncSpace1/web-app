"use client";
// Promise-based modal dialogs (confirm, choose recurring-edit scope, …).
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

interface Choice<T extends string> {
  value: T;
  label: string;
  danger?: boolean;
}
interface DialogReq {
  title: string;
  body?: string;
  choices: Choice<string>[];
  resolve: (v: string | null) => void;
}
interface DialogCtx {
  choose: <T extends string>(title: string, choices: Choice<T>[], body?: string) => Promise<T | null>;
  confirm: (title: string, opts?: { body?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
}
const Ctx = createContext<DialogCtx>({ choose: async () => null, confirm: async () => false });

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [req, setReq] = useState<DialogReq | null>(null);
  const firstBtn = useRef<HTMLButtonElement>(null);

  const choose = useCallback(<T extends string>(title: string, choices: Choice<T>[], body?: string) => {
    return new Promise<T | null>((resolve) => setReq({ title, body, choices, resolve: resolve as (v: string | null) => void }));
  }, []);
  const confirm = useCallback<DialogCtx["confirm"]>(
    async (title, opts = {}) =>
      (await choose(title, [{ value: "ok", label: opts.confirmLabel ?? "OK", danger: opts.danger }], opts.body)) === "ok",
    [choose],
  );

  const close = useCallback(
    (v: string | null) => {
      req?.resolve(v);
      setReq(null);
    },
    [req],
  );

  useEffect(() => {
    if (!req) return;
    firstBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [req, close]);

  return (
    <Ctx.Provider value={{ choose, confirm }}>
      {children}
      {req && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" onMouseDown={() => close(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={req.title}
            className="ss-fade-in w-full max-w-sm rounded-[8px] border border-line bg-raised p-5 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-extrabold">{req.title}</h2>
            {req.body && <p className="mt-2 text-sm text-muted">{req.body}</p>}
            <div className="mt-5 flex flex-col gap-2">
              {req.choices.map((c, i) => (
                <button
                  key={c.value}
                  ref={i === 0 ? firstBtn : undefined}
                  onClick={() => close(c.value)}
                  className={`rounded-[8px] px-4 py-2 text-sm font-bold transition ${
                    c.danger ? "bg-danger text-white hover:brightness-110" : "bg-accent text-on-accent hover:brightness-110"
                  }`}
                >
                  {c.label}
                </button>
              ))}
              <button onClick={() => close(null)} className="rounded-[8px] px-4 py-2 text-sm font-bold text-muted hover:bg-container hover:text-text">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}

export const useDialog = () => useContext(Ctx);
