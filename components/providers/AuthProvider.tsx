"use client";
// Typed auth context (replaces the untyped UserProvider).
import { setTimeFormat } from "@/lib/dates";
import { createContext, useContext, useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { ensureUserDoc, subscribeProfile } from "@/lib/firestore/users";
import type { UserProfile } from "@/lib/types";

interface AuthState {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
}

const Ctx = createContext<AuthState>({ user: null, profile: null, loading: true });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ user: null, profile: null, loading: true });

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    const unsub = onAuthStateChanged(auth(), async (user) => {
      unsubProfile?.();
      unsubProfile = null;
      if (!user) {
        setState({ user: null, profile: null, loading: false });
        return;
      }
      setState((s) => ({ ...s, user, loading: true }));
      try {
        await ensureUserDoc(user);
      } catch (e) {
        console.warn("[SyncSpace] could not create user doc", e);
      }
      unsubProfile = subscribeProfile(user.uid, (profile) => {
        setTimeFormat(profile.timeFormat);
        setState({ user, profile, loading: false });
      });
    });
    return () => {
      unsub();
      unsubProfile?.();
    };
  }, []);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

/** For components that only render when signed in. */
export function useMe(): { user: User; profile: UserProfile } {
  const { user, profile } = useContext(Ctx);
  if (!user || !profile) throw new Error("useMe() used while signed out");
  return { user, profile };
}
