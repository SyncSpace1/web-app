import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import { db } from "../firebase";
import { DEFAULT_NOTIFICATION_PREFS, type AgentCalendarSettings, type UserProfile } from "../types";
import { asCheckbox } from "../completion";
import { asVisibility, toDate } from "./convert";

export function profileFromDoc(uid: string, d: Record<string, unknown> | undefined): UserProfile {
  const data = d ?? {};
  const name = (data.displayName as string) || (data.email as string)?.split("@")[0] || "Someone";
  return {
    uid,
    displayName: name,
    displayNameLower: (data.displayNameLower as string) ?? name.toLowerCase(),
    email: (data.email as string) ?? "",
    photoURL: (data.photoURL as string) || undefined,
    customPhoto: data.customPhoto === true,
    createdAt: toDate(data.createdAt) ?? undefined,
    defaultVisibility: asVisibility(data.defaultVisibility, "busy"),
    defaultReminderMin: typeof data.defaultReminderMin === "number" ? data.defaultReminderMin : 10,
    notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS, ...((data.notificationPrefs as object) ?? {}) },
    timeFormat: data.timeFormat === "12" || data.timeFormat === "24" ? data.timeFormat : undefined,
    defaultCheckbox: asCheckbox(data.defaultCheckbox),
    calendarDays: typeof data.calendarDays === "number" ? data.calendarDays : undefined,
    friendColors: data.friendColors && typeof data.friendColors === "object" ? (data.friendColors as Record<string, string>) : undefined,
    agentCalendar: agentSettingsFrom(data.agentCalendar),
  };
}

/** users/{uid}.agentCalendar, read leniently; unset or malformed = off. */
export function agentSettingsFrom(v: unknown): AgentCalendarSettings | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  return {
    enabled: o.enabled === true,
    defaultType: typeof o.defaultType === "string" && o.defaultType ? o.defaultType : undefined,
  };
}

/** Saves users/{uid}.agentCalendar whole (Firestore takes no undefined inside a map). */
export async function setAgentSettings(uid: string, settings: AgentCalendarSettings): Promise<void> {
  const data: Record<string, unknown> = { enabled: settings.enabled };
  if (settings.defaultType) data.defaultType = settings.defaultType;
  await updateDoc(doc(db(), "users", uid), { agentCalendar: data });
}

/** The assistant calendar is switched on. */
export const agentOn = (p: Pick<UserProfile, "agentCalendar">): boolean => p.agentCalendar?.enabled === true;

/**
 * Creates the user doc on first sign-in, and back-fills the fields the new model
 * needs (displayNameLower for search, visibility and notification defaults) on
 * older docs without touching anything else.
 */
export async function ensureUserDoc(user: User): Promise<void> {
  const ref = doc(db(), "users", user.uid);
  const snap = await getDoc(ref);
  const displayName = user.displayName || user.email?.split("@")[0] || "New friend";
  if (!snap.exists()) {
    await setDoc(ref, {
      userId: user.uid,
      friends: [],
      displayName,
      displayNameLower: displayName.toLowerCase(),
      email: user.email ?? "",
      photoURL: user.photoURL ?? null,
      createdAt: serverTimestamp(),
      defaultVisibility: "busy",
      defaultReminderMin: 10,
      notificationPrefs: DEFAULT_NOTIFICATION_PREFS,
    });
    return;
  }
  const d = snap.data();
  const patch: Record<string, unknown> = {};
  const name = (d.displayName as string) || displayName;
  if (!d.displayName) patch.displayName = name;
  if (d.displayNameLower !== name.toLowerCase()) patch.displayNameLower = name.toLowerCase();
  if (!d.email && user.email) patch.email = user.email;
  // Keep the sign-in (Google) photo current, so friends see it and a retired old link is
  // replaced. A picture picked in Settings (customPhoto) is never overwritten.
  if (user.photoURL && d.customPhoto !== true && d.photoURL !== user.photoURL) patch.photoURL = user.photoURL;
  if (!d.defaultVisibility) patch.defaultVisibility = "busy";
  if (typeof d.defaultReminderMin !== "number") patch.defaultReminderMin = 10;
  if (!d.notificationPrefs) patch.notificationPrefs = DEFAULT_NOTIFICATION_PREFS;
  if (Object.keys(patch).length) await setDoc(ref, patch, { merge: true });
}

export function subscribeProfile(uid: string, cb: (p: UserProfile) => void): Unsubscribe {
  return onSnapshot(doc(db(), "users", uid), (s) => cb(profileFromDoc(uid, s.data())));
}

export async function updateProfile(uid: string, patch: Partial<UserProfile>): Promise<void> {
  const data: Record<string, unknown> = { ...patch };
  delete data.uid;
  for (const k in data) if (data[k] === undefined) data[k] = deleteField(); // back to the default
  if (patch.displayName) data.displayNameLower = patch.displayName.toLowerCase();
  await updateDoc(doc(db(), "users", uid), data);
}

/** Sets my profile picture (a data URL or link), or removes it with null. Either way it sticks. */
export async function setProfilePhoto(uid: string, photoURL: string | null): Promise<void> {
  await updateDoc(doc(db(), "users", uid), { photoURL, customPhoto: true });
}

/** The picture to show for me: my own choice if I made one, else the sign-in provider's. */
export function myPhotoURL(profile: UserProfile, user: User): string | undefined {
  return profile.customPhoto ? profile.photoURL : (profile.photoURL ?? user.photoURL ?? undefined);
}

export interface PublicUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
}

const cache = new Map<string, Promise<PublicUser>>();

export function getPublicUser(uid: string): Promise<PublicUser> {
  let p = cache.get(uid);
  if (!p) {
    p = getDoc(doc(db(), "users", uid))
      .then((s) => {
        const prof = profileFromDoc(uid, s.data());
        return { uid, displayName: s.exists() ? prof.displayName : "Unknown user", email: prof.email, photoURL: prof.photoURL };
      })
      .catch(() => ({ uid, displayName: "Unknown user", email: "" }));
    cache.set(uid, p);
  }
  return p;
}

/** Looks like a whole email address: something@something.something, no spaces. */
export const isEmail = (t: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.trim());

/**
 * The one person whose email is exactly [email] (letter case aside), or null. Friends are added
 * only this way: there is no search by name or by part of an email.
 */
export async function findUserByEmail(email: string): Promise<PublicUser | null> {
  const t = email.trim();
  if (!isEmail(t)) return null;
  const col = collection(db(), "users");
  let docs = (await getDocs(query(col, where("email", "==", t.toLowerCase()), limit(1)))).docs;
  // Emails may have been stored with original casing.
  if (docs.length === 0 && t !== t.toLowerCase()) docs = (await getDocs(query(col, where("email", "==", t), limit(1)))).docs;
  const d = docs[0];
  if (!d) return null;
  const p = profileFromDoc(d.id, d.data());
  return { uid: d.id, displayName: p.displayName, email: p.email, photoURL: p.photoURL };
}
