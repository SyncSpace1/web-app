"use client";
import { Icon, type IconName } from "./Icon";
import { forwardRef, useEffect, useState } from "react";
import { getPublicUser, type PublicUser } from "@/lib/firestore/users";

type BtnVariant = "primary" | "ghost" | "outline" | "danger";
export const Button = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; loading?: boolean; size?: "sm" | "md" }
>(function Button({ variant = "primary", loading, size = "md", className = "", children, disabled, ...rest }, ref) {
  const base = "inline-flex items-center justify-center gap-2 rounded-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed";
  const sizes = size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm";
  const variants: Record<BtnVariant, string> = {
    primary: "bg-accent text-on-accent hover:brightness-110 active:brightness-95",
    ghost: "text-text hover:bg-text/10",
    outline: "bg-text/10 text-text hover:bg-text/15",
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
      className={`inline-flex h-8 w-8 items-center justify-center rounded-sm transition hover:bg-text/10 ${active ? "bg-text/10" : ""} ${className}`}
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
      className={`relative h-5 w-9 shrink-0 rounded-full transition disabled:opacity-40 ${checked ? "bg-accent" : "bg-text/20"}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "md", fill = false }: { value: T; options: { value: T; label: string; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "md"; /** Stretch across the row, tabs sharing the width. */ fill?: boolean }) {
  return (
    <div role="tablist" className={`${fill ? "flex w-full" : "inline-flex"} rounded-sm bg-text/[0.07] p-0.5`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`whitespace-nowrap rounded-tile font-semibold transition ${fill ? "flex-1" : ""} ${size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"} ${
            value === o.value ? "bg-text text-bg" : "text-muted hover:text-text"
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
  // Initials on a quiet tint, the same as the phone's avatars.
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold leading-none text-text"
      // Trim the font's uneven space above and below the letters so centring the box centres the
      // capitals themselves (Nunito otherwise sits them a little low at small sizes).
      style={{ background: "color-mix(in srgb, var(--text) 18%, var(--raised))", width: size, height: size, fontSize: size * 0.36, textBox: "trim-both cap alphabetic" } as React.CSSProperties}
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
      {uids.length > max && <span className="!ml-0.5 text-2xs font-semibold opacity-80">+{uids.length - max}</span>}
    </span>
  );
}

export function PanelHeader({ title, subtitle, onClose, onBack, children }: { title: string; subtitle?: string; onClose?: () => void; /** Opened from another page: an arrow back to it. */ onBack?: () => void; children?: React.ReactNode }) {
  return (
    <div className={`flex items-start gap-2 pb-3 pr-3 pt-4 ${onBack ? "pl-3" : "pl-5"}`}>
      {onBack && (
        <IconButton label="Back" className="-mt-0.5" onClick={onBack}>
          <Icon name="left" />
        </IconButton>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-xl font-bold leading-tight">{title}</h2>
        {subtitle && <p className="mt-0.5 truncate text-sm text-muted">{subtitle}</p>}
      </div>
      {children}
      {onClose && (
        <IconButton label="Close" className="-mt-0.5" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </IconButton>
      )}
    </div>
  );
}

export function Section({ title, children, action }: { title?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="px-5 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** An empty list: icon, headline, hint and what to do about it, laid out as the phone's EmptyState. */
export function Empty({ icon, title, children, action }: { icon: IconName; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-6 text-center">
      <span aria-hidden className="mb-3 flex h-14 w-14 items-center justify-center rounded-md bg-text/[0.08] text-muted">
        <Icon name={icon} size={26} />
      </span>
      <h4 className="text-base font-semibold">{title}</h4>
      {children && <p className="mt-1 text-sm text-muted">{children}</p>}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}
