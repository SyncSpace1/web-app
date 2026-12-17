"use client";
import { forwardRef, useEffect, useState } from "react";
import { getPublicUser, type PublicUser } from "@/lib/firestore/users";

type BtnVariant = "primary" | "ghost" | "outline" | "danger";
export const Button = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; loading?: boolean; size?: "sm" | "md" }
>(function Button({ variant = "primary", loading, size = "md", className = "", children, disabled, ...rest }, ref) {
  const base = "inline-flex items-center justify-center gap-2 rounded-[8px] font-bold transition disabled:opacity-50 disabled:cursor-not-allowed";
  const sizes = size === "sm" ? "px-2.5 py-1 text-xs" : "px-4 py-2 text-sm";
  const variants: Record<BtnVariant, string> = {
    primary: "bg-accent text-on-accent hover:brightness-110 active:brightness-95",
    ghost: "text-text hover:bg-container/60",
    outline: "border border-line text-text hover:border-accent hover:text-accent",
    danger: "bg-danger/15 text-danger hover:bg-danger/25",
  };
  return (
    <button ref={ref} disabled={disabled || loading} className={`${base} ${sizes} ${variants[variant]} ${className}`} {...rest}>
      {loading && <span className="ss-spinner" />}
      {children}
    </button>
  );
});

export function IconButton({ label, className = "", children, active, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-[8px] transition hover:bg-container/70 ${active ? "bg-container text-accent" : "text-text"} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="ss-label">{label}</span>
      {children}
    </label>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition disabled:opacity-40 ${checked ? "bg-accent" : "bg-container"}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "md", fill = false }: { value: T; options: { value: T; label: string; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "md"; /** Stretch across the row, tabs sharing the width. */ fill?: boolean }) {
  return (
    <div role="tablist" className={`${fill ? "flex w-full" : "inline-flex"} rounded-[8px] bg-bg p-0.5 ring-1 ring-line`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`rounded-[6px] font-bold transition ${fill ? "flex-1" : ""} ${size === "sm" ? "px-2 py-0.5 text-xs" : "px-3 py-1 text-sm"} ${
            value === o.value ? "bg-accent text-on-accent" : "text-muted hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function initials(name: string): string {
  const parts = (name || "?").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "")).toUpperCase();
}

export function Avatar({ name, photoURL, size = 28 }: { name: string; photoURL?: string; size?: number; uid?: string }) {
  const [broken, setBroken] = useState(false);
  if (photoURL && !broken)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photoURL} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  // Initials on an accent tint, the same as the phone's avatars.
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-accent/20 font-extrabold leading-none text-accent"
      // Trim the font's uneven space above and below the letters so centring the box centres the
      // capitals themselves (Nunito otherwise sits them a little low at small sizes).
      style={{ width: size, height: size, fontSize: size * 0.36, textBox: "trim-both cap alphabetic" } as React.CSSProperties}
    >
      {initials(name)}
    </span>
  );
}

/** Loads and caches public profile info for a list of uids. */
export function useUsers(uids: string[]): Record<string, PublicUser> {
  const [map, setMap] = useState<Record<string, PublicUser>>({});
  const key = [...uids].sort().join(",");
  useEffect(() => {
    let alive = true;
    const ids = key ? key.split(",") : [];
    Promise.all(ids.map(getPublicUser)).then((list) => {
      if (alive) setMap(Object.fromEntries(list.map((u) => [u.uid, u])));
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return map;
}

/**
 * The other people on a shared event, as a small overlapping stack of profile pictures (initials
 * when they have none). Used on calendar tiles in place of a generic "shared" icon.
 */
export function SharedFaces({ uids, size = 14, max = 3 }: { uids: string[]; size?: number; max?: number }) {
  const users = useUsers(uids);
  if (!uids.length) return null;
  const names = uids.map((u) => users[u]?.displayName ?? "…").join(", ");
  return (
    <span className="flex shrink-0 items-center -space-x-1" title={`Shared with ${names}`} aria-label={`Shared with ${names}`}>
      {uids.slice(0, max).map((u) => (
        <span key={u} className="flex rounded-full ring-1 ring-black/25">
          <Avatar name={users[u]?.displayName ?? "?"} photoURL={users[u]?.photoURL} size={size} />
        </span>
      ))}
      {uids.length > max && <span className="!ml-0.5 text-[9px] font-extrabold opacity-80">+{uids.length - max}</span>}
    </span>
  );
}

export function PanelHeader({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose?: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-b border-line px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-extrabold">{title}</h2>
        {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
      </div>
      {children}
      {onClose && (
        <IconButton label="Close panel" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </IconButton>
      )}
    </div>
  );
}

export function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="ss-card px-3 py-5 text-center text-sm text-muted">
      {children}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}
