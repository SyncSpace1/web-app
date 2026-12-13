"use client";
// The consent screen: sign in to SyncSpace (Google / Apple, as on the login page), then Allow or
// Deny. Allow sends the Firebase refresh token to /oauth/approve, which returns the redirect back
// to the AI app with an authorization code.
import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { friendlyAuthError, signInWith, signOut, type ProviderId } from "@/lib/auth";
import { Logo } from "@/components/brand/Logo";
import { AppleLogo, GoogleG } from "@/components/login/LoginPage";

interface Props {
  clientName: string;
  redirectHost: string;
  params: { client_id: string; redirect_uri: string; code_challenge: string; state: string };
}

const CAN = [
  "See your events, to-dos, groups' events and events shared with you",
  "Create, change and delete your events and to-dos",
  "See your friends and what they share with you, to find time together",
];

export function AuthorizeClient({ clientName, redirectHost, params }: Props) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => onAuthStateChanged(auth(), setUser), []);

  const signIn = async (id: ProviderId) => {
    setBusy(id);
    setError(null);
    try {
      await signInWith(id);
    } catch (e) {
      setError(friendlyAuthError(e));
    } finally {
      setBusy(null);
    }
  };

  const decide = async (decision: "allow" | "deny") => {
    setBusy(decision);
    setError(null);
    try {
      const res = await fetch("/oauth/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...params,
          decision,
          refresh_token: decision === "allow" ? user?.refreshToken : undefined,
          time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      const body = (await res.json()) as { redirect?: string; error?: string };
      if (!res.ok || !body.redirect) throw new Error(body.error ?? "Something went wrong.");
      setDone(true);
      window.location.assign(body.redirect);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setBusy(null);
    }
  };

  return (
    <main className="flex h-full items-center justify-center overflow-auto bg-bg px-6 py-10">
      <div className="w-full max-w-md rounded-[16px] bg-raised p-8 shadow-2xl ring-1 ring-white/10">
        <div className="flex items-center gap-3">
          <Logo size={44} />
          <div>
            <p className="text-sm font-bold text-muted">SyncSpace</p>
            <h1 className="text-xl font-black leading-tight">Connect {clientName}</h1>
          </div>
        </div>

        {done ? (
          <p className="mt-6 text-muted">Taking you back to {clientName}… You can close this tab if nothing happens.</p>
        ) : user === undefined ? (
          <div className="mt-8 flex justify-center">
            <span className="ss-spinner" />
          </div>
        ) : !user ? (
          <>
            <p className="mt-6 text-muted">
              Sign in to SyncSpace to let <b className="text-text">{clientName}</b> use your calendar.
            </p>
            <div className="mt-6 flex flex-col gap-3">
              <button
                onClick={() => signIn("google")}
                disabled={!!busy}
                className="flex h-12 items-center justify-center gap-3 rounded-[8px] bg-white text-[15px] font-extrabold text-[#1f1f1f] shadow-lg transition hover:-translate-y-0.5 disabled:opacity-70"
              >
                {busy === "google" ? <span className="ss-spinner" /> : <GoogleG />}
                Continue with Google
              </button>
              <button
                onClick={() => signIn("apple")}
                disabled={!!busy}
                className="flex h-12 items-center justify-center gap-3 rounded-[8px] bg-black text-[15px] font-extrabold text-white shadow-lg ring-1 ring-white/15 transition hover:-translate-y-0.5 disabled:opacity-70"
              >
                {busy === "apple" ? <span className="ss-spinner" /> : <AppleLogo />}
                Continue with Apple
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-6">
              <b>{clientName}</b> wants to use your SyncSpace account. It will be able to:
            </p>
            <ul className="mt-3 space-y-2 text-sm text-muted">
              {CAN.map((c) => (
                <li key={c} className="flex gap-2">
                  <span className="text-accent">•</span>
                  {c}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">
              It can only do what you can do in SyncSpace, and friends&apos; calendars stay limited to what they share with you. Only allow apps you trust: the name above is
              what the app calls itself. You&apos;ll go back to <span className="font-mono">{redirectHost}</span>.
            </p>

            <div className="mt-5 flex items-center justify-between rounded-[8px] bg-container/50 px-3 py-2 text-sm">
              <span className="truncate">
                Signed in as <b>{user.displayName || user.email}</b>
              </span>
              <button onClick={() => signOut()} disabled={!!busy} className="ml-3 shrink-0 font-bold text-accent hover:underline">
                Switch
              </button>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={() => decide("deny")}
                disabled={!!busy}
                className="h-11 flex-1 rounded-[8px] border border-line font-bold transition hover:border-accent disabled:opacity-50"
              >
                {busy === "deny" ? <span className="ss-spinner" /> : "Deny"}
              </button>
              <button
                onClick={() => decide("allow")}
                disabled={!!busy}
                className="h-11 flex-1 rounded-[8px] bg-accent font-extrabold text-on-accent transition hover:brightness-110 disabled:opacity-50"
              >
                {busy === "allow" ? <span className="ss-spinner" /> : "Allow"}
              </button>
            </div>
          </>
        )}

        <div className="mt-4 min-h-[24px]" aria-live="polite">
          {error && (
            <p className="rounded-[8px] bg-danger/15 px-3 py-2 text-sm font-semibold text-danger" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
