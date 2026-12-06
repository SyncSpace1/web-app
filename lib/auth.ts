// Google + Sign in with Apple via Firebase Auth popups. If the same verified email
// already exists under the other provider, we sign in with that one and link (SPEC §5).
import {
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  linkWithCredential,
  signOut as fbSignOut,
  type AuthCredential,
  type AuthError,
} from "firebase/auth";
import { auth } from "./firebase";

export type ProviderId = "google" | "apple";

function provider(id: ProviderId) {
  if (id === "google") {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({ prompt: "select_account" });
    return p;
  }
  const p = new OAuthProvider("apple.com");
  p.addScope("email");
  p.addScope("name");
  return p;
}

let pendingLink: { credential: AuthCredential; email?: string; from: ProviderId } | null = null;

export class LinkRequiredError extends Error {
  constructor(public other: ProviderId, public email?: string) {
    super(`This email already uses ${other === "google" ? "Google" : "Apple"}. Continue with ${other === "google" ? "Google" : "Apple"} to link both.`);
  }
}

export async function signInWith(id: ProviderId): Promise<void> {
  try {
    const res = await signInWithPopup(auth(), provider(id));
    if (pendingLink && pendingLink.from !== id) {
      await linkWithCredential(res.user, pendingLink.credential).catch(() => {});
    }
    pendingLink = null;
  } catch (e) {
    const err = e as AuthError;
    if (err.code === "auth/account-exists-with-different-credential") {
      const cred = id === "google" ? GoogleAuthProvider.credentialFromError(err) : OAuthProvider.credentialFromError(err);
      const email = (err.customData?.email as string) ?? undefined;
      if (cred) pendingLink = { credential: cred, email, from: id };
      throw new LinkRequiredError(id === "google" ? "apple" : "google", email);
    }
    throw e;
  }
}

export function friendlyAuthError(e: unknown): string | null {
  if (e instanceof LinkRequiredError) return e.message;
  const code = (e as AuthError)?.code ?? "";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return null;
  if (code === "auth/popup-blocked") return "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.";
  if (code === "auth/operation-not-allowed") return "That sign-in method isn't switched on yet.";
  if (code === "auth/unauthorized-domain") return "This domain isn't authorized for sign-in yet (Firebase Console → Authentication → Authorized domains).";
  if (code === "auth/network-request-failed") return "Looks like you're offline. Check your connection and try again.";
  return "Something went wrong signing in. Please try again.";
}

export async function signOut(): Promise<void> {
  await fbSignOut(auth());
}
